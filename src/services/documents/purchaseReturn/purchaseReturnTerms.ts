import { and, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { documentItems, documents } from '../../../db/schema.js';
import { AppError, ConflictError, ValidationError } from '../../../errors/customErrors.js';
import { PURCHASE_CORRECTION_TYPES } from '../../../lib/documents/purchaseCorrection.js';
import { PURCHASE_RETURN_TYPE, unpricedGoodsText, type PurchaseReturnRecord, type UnpricedGoods } from '../../../lib/documents/purchaseReturn.js';
import { invoiceReturnTerms, isInvoiceNetUnitPrice, PURCHASE_RETURN_UNIT_PRICE_SCALE, type ReturnItemTerms } from '../../../lib/documents/returnUnitPrice.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { money, type Money } from '../../../lib/money.js';
import { normalizeCurrency } from '../../../lib/transactions/stockUnitPrice.js';
import { isoToJalaliDate } from '../../../utils/calendarDate.js';
import { formatPersianNumber, toPersianDigits } from '../../../utils/persianNumber.js';
import type { CostToSupplier } from '../../inventory/kardexReplay.js';
import { lineCostInRials, loadReceiptGoodsHeld } from '../../inventory/priceFlowRows.js';
import { parseExchangeRateInput, type ExchangeRateInput } from '../documentExchangeRate.js';
import { readCorrectionState, type CorrectionDocument, type CorrectionLineState } from '../purchaseCorrection/purchaseCorrectionState.js';
import { completeReturnLines, type EarlierReturnLine } from '../salesReturnCompletion.js';
import type { DocumentLineItemInput } from '../types.js';

/**
 * v12: goods of a receipt or purchase that go back to the supplier (`purchase_return`), the mirror of a sales return.
 *
 * - The document always names its receipt and takes the supplier, currency, rate and net unit price from it, after the
 *   corrections of the price. So the supplier's account goes back by what these goods were bought for, whatever they are worth now.
 * - No more goes back than the receipt brought in at a price, less what went back before; donated goods never do, and goods
 *   whose price was not written get it first (`accounting.purchase_correction`).
 * - It is final from the start: goods, supplier and ledger change together, and a void takes all three back.
 */

export interface ReturnableGoods {
  itemId: number;
  itemName: string;
  itemCode: string;
  unit: string;
  /** what came in at a price, and its net price */
  terms: ReturnItemTerms;
  returned: FinancialDecimal;
  /** rials: what a unit cost when it came in, with the corrections of its price and the costs beside it */
  unitCost: FinancialDecimal;
  /** the warehouse it came into */
  location: string | null;
}

export interface PurchaseReturnState {
  receipt: CorrectionDocument;
  currency: string;
  exchangeRate: FinancialDecimal;
  goods: Map<number, ReturnableGoods>;
  /** by item: goods of the receipt without a price, `donated` when they were said to be free */
  unpriced: Map<number, UnpricedGoods>;
  earlier: EarlierReturnLine[];
}

const QUANTITY_TOLERANCE = 1e-9;
const amountText = (value: DecimalValue) => formatPersianNumber(fin(value).toNumber(), 4);

/** A return is recorded final and names its receipt */
export function assertPurchaseReturnRecord(docType: string, status: string, receiptId: number | null): void {
  if (docType !== PURCHASE_RETURN_TYPE) return;
  if (receiptId === null) {
    throw new ValidationError('برگشت از خرید بدون رسید یا فاکتور خرید ثبت نمی‌شود؛ آن را از صفحهٔ همان رسید ثبت کنید.', undefined, 'PURCHASE_RETURN_WITHOUT_RECEIPT');
  }
  if (status !== 'final') {
    throw new ValidationError('برگشت از خرید فقط قطعی ثبت می‌شود؛ پیش‌نویس ندارد.', undefined, 'PURCHASE_RETURN_FINAL_ONLY');
  }
}

async function receiptOf(tx: DbExecutor, receiptId: number, lock: boolean): Promise<CorrectionDocument> {
  const query = tx.select().from(documents).where(and(eq(documents.id, receiptId), eq(documents.isDeleted, 0)));
  const [receipt] = lock ? await query.for('update') : await query;
  if (!receipt) throw new AppError('رسید یا فاکتور خریدی که کالا از آن برمی‌گردد یافت نشد یا ابطال شده است.', 422, 'PURCHASE_RETURN_SOURCE');
  if (!PURCHASE_CORRECTION_TYPES.includes(receipt.type) || receipt.status !== 'final') {
    throw new AppError(`سند «${receipt.refNumber}» رسید یا فاکتور خرید قطعی نیست، پس کالایی از آن به تأمین‌کننده برنمی‌گردد.`, 422, 'PURCHASE_RETURN_SOURCE');
  }
  return receipt;
}

/** The lines of the final returns of this receipt that stand */
async function earlierReturnLines(tx: DbExecutor, receiptId: number): Promise<EarlierReturnLine[]> {
  return tx.select({ itemId: documentItems.itemId, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount })
    .from(documentItems)
    .innerJoin(documents, eq(documents.id, documentItems.documentId))
    .where(and(
      eq(documents.returnOfDocumentId, receiptId), eq(documents.type, PURCHASE_RETURN_TYPE), eq(documents.status, 'final'),
      eq(documents.isDeleted, 0), eq(documentItems.isDeleted, 0),
    ));
}

const netOf = (line: CorrectionLineState) => line.quantity.multiply(line.now.unitPrice).subtract(line.now.discount).round(4);

/** What the goods of a line cost in the stock, as the corrections of their price and the costs beside it left it */
function costOfLine(line: CorrectionLineState, currency: string, exchangeRate: FinancialDecimal): FinancialDecimal {
  const uncorrected = line.costs.isZero() && line.now.unitPrice.equals(line.issued.unitPrice) && line.now.discount.equals(line.issued.discount);
  if (uncorrected && line.received) return line.received.total;
  return (lineCostInRials(netOf(line), currency, exchangeRate) ?? fin(0)).add(line.costs);
}

export async function readPurchaseReturnState(tx: DbExecutor, receiptId: number, { lock = false } = {}): Promise<PurchaseReturnState> {
  const receipt = await receiptOf(tx, receiptId, lock);
  const { currency, exchangeRate, lines } = await readCorrectionState(tx, receipt);
  if (currency !== 'IRR' && !exchangeRate.isPositive()) {
    throw new AppError(`سند «${receipt.refNumber}» ارزی است و نرخ ارز ندارد، پس بهای ریالی کالاهایش معلوم نیست.`, 422, 'PURCHASE_RETURN_NO_RATE');
  }
  const earlier = await earlierReturnLines(tx, receiptId);
  const priced = lines.filter(line => netOf(line).isPositive());
  const terms = invoiceReturnTerms(priced.map(({ itemId, quantity, now }) => ({ itemId, quantity, unitPrice: now.unitPrice, discount: now.discount })), PURCHASE_RETURN_UNIT_PRICE_SCALE);
  const goods = new Map<number, ReturnableGoods>();
  for (const [itemId, itemTerms] of terms) {
    const own = priced.filter(line => line.itemId === itemId);
    const cost = own.reduce((sum, line) => sum.add(costOfLine(line, currency, exchangeRate)), fin(0));
    goods.set(itemId, {
      itemId, itemName: own[0].itemName, itemCode: own[0].itemCode, unit: own[0].unit, terms: itemTerms,
      returned: earlier.filter(line => line.itemId === itemId).reduce((sum, line) => sum.add(line.quantity), fin(0)),
      unitCost: cost.divide(itemTerms.quantity).round(4), location: own[0].location,
    });
  }
  const unpriced = new Map<number, UnpricedGoods>();
  for (const { itemId, itemName, donated } of lines.filter(line => !goods.has(line.itemId))) {
    unpriced.set(itemId, { itemId, itemName, donated: donated && unpriced.get(itemId)?.donated !== false });
  }
  return { receipt, currency, exchangeRate, goods, unpriced, earlier };
}

export interface PurchaseReturnTerms<T> {
  receipt: CorrectionDocument;
  currency: string;
  exchangeRate: Money | null;
  lines: T[];
  /** by line: what a unit cost when it came in, and what of the receipt is in stock when the line leaves */
  costs: Map<T, CostToSupplier>;
}

/** The goods go back to who they were bought from: another supplier may not be named */
export function assertSupplierOfReceipt(receipt: { refNumber: string }, supplierId: number | null, requested: number | null | undefined): void {
  if (requested === undefined || requested === supplierId) return;
  throw new ValidationError(`برگشت از خرید به نام تأمین‌کنندهٔ همان سند خرید «${receipt.refNumber}» ثبت می‌شود.`, undefined, 'RETURN_PARTY_MISMATCH');
}

/** The first value sent under any of its names */
const sent = (...values: unknown[]) => values.find(v => v !== undefined && v !== null && v !== '') as DecimalValue | undefined;

/** Refuses another price, currency or rate than the receipt's: the caller may leave them out, never change them */
function assertReceiptTerms(state: PurchaseReturnState, input: { currency?: unknown; rate?: ExchangeRateInput; lines: readonly DocumentLineItemInput[] }, completion: ReadonlyMap<number, FinancialDecimal>): void {
  const { receipt, currency, exchangeRate, goods } = state;
  const refuse = (what: string) => new ValidationError(`برگشت از خرید با ارز، نرخ و قیمت سند خرید «${receipt.refNumber}» ثبت می‌شود: ${what}`, { receiptId: receipt.id }, 'PURCHASE_RETURN_TERMS');
  if (sent(input.currency) !== undefined && normalizeCurrency(input.currency) !== currency) throw refuse(`ارز آن ${currency} است.`);
  const rate = parseExchangeRateInput(input.rate ?? {});
  if (currency !== 'IRR' && rate && !fin(rate).equals(exchangeRate)) throw refuse(`نرخ آن ${amountText(exchangeRate)} ریال است.`);
  for (const line of input.lines) {
    const own = goods.get(Number(line.itemId));
    if (!own) continue;
    const price = sent(line.unit_price, line.unitPrice, line.price);
    const last = completion.get(own.itemId);
    if (price !== undefined && !isInvoiceNetUnitPrice(price, own.terms.netUnitPrice) && !(last && isInvoiceNetUnitPrice(price, last))) {
      throw refuse(`قیمت خالص هر واحد «${own.itemName}» در آن ${amountText(own.terms.netUnitPrice)} است.`);
    }
    if (!fin(sent(line.discount) ?? 0).isZero()) throw refuse(`تخفیف «${own.itemName}» در قیمت خالص آن آمده است.`);
  }
}

/** The goods are of the receipt, and no more of them than what is still to go back */
function assertWithinReceived(state: PurchaseReturnState, lines: readonly DocumentLineItemInput[]): void {
  const { receipt, goods, unpriced } = state;
  const wanted = new Map<number, FinancialDecimal>();
  for (const line of lines) wanted.set(Number(line.itemId), (wanted.get(Number(line.itemId)) ?? fin(0)).add(fin(line.quantity || 0)));
  for (const [itemId, quantity] of wanted) {
    const own = goods.get(itemId);
    if (!own) {
      const free = unpriced.get(itemId);
      const details = { receiptId: receipt.id, itemId };
      if (free) throw new ValidationError(unpricedGoodsText(free), details, free.donated ? 'PURCHASE_RETURN_DONATED' : 'PURCHASE_RETURN_NO_PRICE');
      throw new ValidationError(`کالای شمارهٔ ${toPersianDigits(itemId)} در سند خرید «${receipt.refNumber}» نیست.`, details, 'PURCHASE_RETURN_NOT_ON_RECEIPT');
    }
    const left = own.terms.quantity.subtract(own.returned);
    if (quantity.subtract(left).greaterThan(QUANTITY_TOLERANCE)) {
      throw new ValidationError(
        `برگشت ${amountText(quantity)} از «${own.itemName}» بیش از ماندهٔ سند خرید «${receipt.refNumber}» است: خریده‌شده ${amountText(own.terms.quantity)}، `
          + `برگشت‌شدهٔ قبلی ${amountText(own.returned)}، قابل برگشت ${amountText(left)}.`,
        { receiptId: receipt.id, itemId, left: left.toNumber() }, 'PURCHASE_RETURN_TOO_MUCH',
      );
    }
  }
}

/** The lines of a new return at the terms of its receipt, which is locked: returns recorded together wait for each other. The caller holds the goods. */
export async function purchaseReturnTerms<T extends DocumentLineItemInput>(
  tx: DbExecutor,
  receiptId: number,
  input: { date: string; currency?: unknown; rate?: ExchangeRateInput; location?: string; lines: readonly T[] },
): Promise<PurchaseReturnTerms<T>> {
  const state = await readPurchaseReturnState(tx, receiptId, { lock: true });
  const { receipt, currency, exchangeRate, goods, earlier } = state;
  const bought = receipt.date.slice(0, 10);
  if (input.date.slice(0, 10) < bought) {
    throw new ValidationError(`تاریخ برگشت نمی‌تواند پیش از تاریخ سند خرید «${receipt.refNumber}» (${toPersianDigits(isoToJalaliDate(bought))}) باشد.`, { receiptId }, 'PURCHASE_RETURN_BEFORE_RECEIPT');
  }
  assertWithinReceived(state, input.lines);
  const terms = new Map([...goods].map(([itemId, own]) => [itemId, own.terms]));
  const priced = input.lines.map(line => ({
    ...line, unit_price: terms.get(Number(line.itemId))?.netUnitPrice.toString() ?? '0', unitPrice: undefined, price: undefined, discount: 0,
    location: line.location || input.location || goods.get(Number(line.itemId))?.location || undefined,
  }));
  const { lines, completionPrices } = completeReturnLines(priced, terms, earlier);
  assertReceiptTerms(state, input, completionPrices);
  return {
    receipt, currency, exchangeRate: currency === 'IRR' ? null : money(exchangeRate), lines,
    costs: await costsOfLines(tx, receiptId, goods, lines),
  };
}

/** The lines leave one after the other, so each finds less of the receipt's own goods than the one before it */
async function costsOfLines<T extends DocumentLineItemInput>(tx: DbExecutor, receiptId: number, goods: PurchaseReturnState['goods'], lines: readonly T[]): Promise<Map<T, CostToSupplier>> {
  const held = new Map<number, FinancialDecimal>();
  const costs = new Map<T, CostToSupplier>();
  for (const line of lines) {
    const own = goods.get(Number(line.itemId));
    if (!own) continue;
    const now = held.get(own.itemId) ?? await loadReceiptGoodsHeld(tx, own.itemId, receiptId);
    costs.set(line, { unitCost: own.unitCost, held: now });
    held.set(own.itemId, now.greaterThan(line.quantity || 0) ? now.subtract(line.quantity || 0) : fin(0));
  }
  return costs;
}

/** The returns of a receipt that stand, with what each took off the supplier's account in the currency of the receipt */
export async function purchaseReturnsOf(tx: DbExecutor, receiptId: number): Promise<PurchaseReturnRecord[]> {
  const rows = await tx.select({
    id: documents.id, refNumber: documents.refNumber, date: documents.date,
    amount: sql<string>`ROUND(COALESCE(SUM(${documentItems.quantity} * ${documentItems.unitPrice} - COALESCE(${documentItems.discount}, 0)), 0), 4)::text`,
  }).from(documents)
    .innerJoin(documentItems, and(eq(documentItems.documentId, documents.id), eq(documentItems.isDeleted, 0)))
    .where(and(eq(documents.returnOfDocumentId, receiptId), eq(documents.type, PURCHASE_RETURN_TYPE), eq(documents.isDeleted, 0)))
    .groupBy(documents.id).orderBy(documents.id);
  return rows.map(row => ({ ...row, date: row.date.slice(0, 10), amount: fin(row.amount).round(4).toNumber() }));
}

/**
 * A price is not corrected while goods of the receipt stand returned: the supplier gave them back at the old price, and the
 * correction counts what came in. Costs beside the price are recorded as before, since the supplier has no part in them.
 */
export async function assertNoReturnBeforePriceCorrection(tx: DbExecutor, doc: { id: number; refNumber: string }): Promise<void> {
  const returns = await purchaseReturnsOf(tx, doc.id);
  if (returns.length === 0) return;
  throw new ConflictError(
    `بخشی از کالای سند «${doc.refNumber}» به تأمین‌کننده برگشته است (${returns.map(r => `«${r.refNumber}»`).join('، ')}) و قیمتش اصلاح نمی‌شود. `
      + 'اول این برگشت را باطل کنید، بعد قیمت را اصلاح کنید و برگشت را دوباره ثبت کنید.',
    { returns }, 'DOCUMENT_HAS_ACTIVE_RETURNS',
  );
}
