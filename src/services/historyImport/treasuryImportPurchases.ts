import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents, historyImportPurchaseRefs } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { purchaseRefKeys } from '../../lib/treasury/purchaseRef.js';
import type { SettlementTarget } from '../../lib/treasury/settlementAllocation.js';
import { awaitedReceiptKey, type TreasuryImportRow, type TreasuryImportRowOutcome } from '../../lib/historyImport/treasuryHistoryImport.js';
import { toPersianDigits } from '../../utils.js';
import { creditPurchasesOf } from '../accounting/treasury/creditPurchaseSettlement.js';
import { freePaymentsOfNumbers, liveNumberedReceipt } from '../accounting/treasury/purchaseAdvances.js';
import { readDocumentPayableAndSettled } from '../documents/documentRemainingAmount.js';

/**
 * v11 history import, tool 6, and v12 request 18: the purchases a supplier payment of the «هزینه‌ها» sheet names by the
 * supplier's invoice number («شماره مرجع-فاکتور»), and the payment made before its goods came in.
 */

/** The live purchase receipts the stock import recorded for a supplier and one supplier invoice number, oldest first, whatever their day */
export async function purchaseReceiptsOfRef(tx: DbExecutor, supplierId: number, key: string): Promise<number[]> {
  const found = await tx.select({ id: documents.id }).from(historyImportPurchaseRefs)
    .innerJoin(documents, eq(documents.id, historyImportPurchaseRefs.documentId))
    .where(and(
      eq(historyImportPurchaseRefs.supplierId, supplierId),
      eq(historyImportPurchaseRefs.excelRef, key),
      eq(documents.partyId, supplierId),
      liveNumberedReceipt,
    ))
    .orderBy(asc(documents.date), asc(documents.id));
  return found.map(f => Number(f.id));
}

const refsText = (keys: readonly string[]) => toPersianDigits(keys.join('، '));

const UNKNOWN_REF = (keys: readonly string[]) =>
  `رسید خرید باز و ثبت‌شده‌ای با «شماره فاکتور مرجع» ${refsText(keys)} از این تأمین‌کننده در برنامه نیست (رسیدی با این شماره وارد نشده، یا باطل یا پیش‌نویس شده، یا تأمین‌کننده‌اش عوض شده است).`;

/** A supplier payment names a supplier invoice number no live purchase receipt of the supplier carries (tool 6) */
function unknownPurchaseRef(keys: readonly string[]): ValidationError {
  return new ValidationError(`${UNKNOWN_REF(keys)} هر خرید مواد باید در اکسل انبار یک ردیف «خرید جدید» داشته باشد که در «شماره فاکتور مرجع» همین عدد ستون «شماره مرجع-فاکتور» این ردیف را دارد (نه شمارهٔ سطر برگه)، و آن ماه انبار پیش از این وارد شده باشد؛ اگر این خرید به انبار نمی‌آید، شمارهٔ ستون «شماره مرجع-فاکتور» این ردیف را پاک کنید تا از قدیمی‌ترین بدهی این تأمین‌کننده کم شود.`, undefined, 'HISTORY_IMPORT_PURCHASE_REF_UNKNOWN');
}

/** Whether any of these documents still has something left to pay. */
async function anyLeftToPay(tx: DbExecutor, ids: number[]): Promise<boolean> {
  for (const id of ids) {
    const doc = await readDocumentPayableAndSettled(tx, id);
    if (doc && doc.payable.subtract(doc.settled.isNegative() ? 0 : doc.settled).subtract(doc.returned).round(4).greaterThan(0)) return true;
  }
  return false;
}

/** A supplier payment names a purchase whose receipts are already paid in full (tool 6). */
function paidPurchaseRef(key: string, hint = ''): ValidationError {
  return new ValidationError(`خرید با «شماره فاکتور مرجع» ${toPersianDigits(key)} از این تأمین‌کننده پیش‌تر کامل پرداخت شده است؛ اگر این ردیف پرداخت دوباره یا پرداخت خرید دیگری است، عدد ستون «شماره مرجع-فاکتور» آن را درست کنید یا پاک کنید تا از قدیمی‌ترین بدهی این تأمین‌کننده کم شود.${hint}`, undefined, 'HISTORY_IMPORT_PURCHASE_REF_PAID');
}

/** Of these documents, the purchase receipts that carry a supplier invoice number of the stock import (tool 6). */
export async function receiptsWithPurchaseRef(tx: DbExecutor, ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  const found = await tx.selectDistinct({ id: historyImportPurchaseRefs.documentId }).from(historyImportPurchaseRefs)
    .where(inArray(historyImportPurchaseRefs.documentId, ids));
  return new Set(found.map(f => Number(f.id)));
}

/** Goods and a purchase on credit may share one number (the freight of those goods), and a row that pays goods does not name the other */
const OPEN_CREDIT_HINT = ' خرید نسیه‌ای با همین شماره از این تأمین‌کننده باز است؛ اگر این ردیف پرداخت آن است، آن را در «دریافت و پرداخت» بنویسید.';

async function openCreditHint(tx: DbExecutor, supplierId: number, refs: readonly string[]): Promise<string> {
  return (await creditPurchasesOf(tx, supplierId, { referenceKeys: refs })).some(c => c.remaining.greaterThan(0)) ? OPEN_CREDIT_HINT : '';
}

/**
 * The purchases a payment row names: every number of its cell, what they name in the cell's order, the numbers no receipt has,
 * and what the message about those adds. `reserved`: what stays on account for a purchase on credit later in the same file, after
 * the first `credit` targets took theirs.
 */
export interface NamedPurchases { refs: string[]; targets: SettlementTarget[]; missing: string[]; hint: string; reserved?: { credit: number; amount: FinancialDecimal } }

/** The live warehouse receipts these numbers name for a supplier; a number whose receipts are all paid in full is refused */
export async function receiptsOfRefs(tx: DbExecutor, supplierId: number, refs: readonly string[]): Promise<NamedPurchases> {
  const ids: number[] = [];
  const missing: string[] = [];
  for (const key of refs) {
    const receipts = await purchaseReceiptsOfRef(tx, supplierId, key);
    if (receipts.length === 0) missing.push(key);
    // a named purchase already paid in full would push this payment onto other documents unnoticed
    else if (!(await anyLeftToPay(tx, receipts))) throw paidPurchaseRef(key, await openCreditHint(tx, supplierId, [key]));
    for (const id of receipts) if (!ids.includes(id)) ids.push(id);
  }
  return { refs: [...refs], targets: ids.map(documentId => ({ documentId })), missing, hint: await openCreditHint(tx, supplierId, missing) };
}

/** The purchases on credit of a file its rows have not come to yet, in the order they will be recorded */
export class LaterCredit {
  private readonly rows: Array<{ row: TreasuryImportRow; supplierId: number; keys: string[]; amount: string }>;

  constructor(prepared: ReadonlyArray<{ row: TreasuryImportRow; amount: string }>) {
    this.rows = prepared.filter(p => p.row.kind === 'credit_purchase').map(p => ({ row: p.row, supplierId: Number(p.row.partyId), keys: purchaseRefKeys(p.row.invoiceRef), amount: p.amount }));
  }

  /** the import has come to this row */
  reach(row: TreasuryImportRow): void {
    const at = this.rows.findIndex(r => r.row === row);
    if (at >= 0) this.rows.splice(at, 1);
  }

  has(supplierId: number, key: string): boolean {
    return this.rows.some(r => r.supplierId === supplierId && r.keys.includes(key));
  }

  /**
   * What the later purchases will take from a payment of `money` on `day` with these numbers, when each is recorded: each takes the
   * free money of its number's payments by their day (`settleCreditPurchaseFromPayments`); of one day, this one is the newest.
   */
  async neededFrom(tx: DbExecutor, supplierId: number, keys: readonly string[], money: FinancialDecimal, day: string): Promise<FinancialDecimal> {
    const own = this.rows.filter(r => r.supplierId === supplierId);
    const payment = { day, keys: [...keys], free: money };
    const recorded = await freePaymentsOfNumbers(tx, supplierId, own.flatMap(r => r.keys));
    const payments = [...recorded.filter(p => p.day <= day), payment, ...recorded.filter(p => p.day > day)];
    for (const purchase of own) {
      let owed = fin(purchase.amount);
      for (const paid of payments.filter(p => p.keys.some(key => purchase.keys.includes(key)))) {
        const part = paid.free.lessThan(owed) ? paid.free : owed;
        paid.free = paid.free.subtract(part);
        owed = owed.subtract(part);
      }
    }
    return money.subtract(payment.free);
  }
}

/** The money of a payment row and its day */
interface DatedMoney { amount: string; isoDate: string }

/**
 * One payment may pay several receipts («71+72»): they are settled in the cell's order, the oldest of a number first, also a
 * receipt dated after the payment. Null for a row that names no purchase. A number without a receipt may be a purchase that
 * has not come in: a rial payment then waits for the user's word on it (`receiptWait`); a payment of a foreign account
 * settles no purchase receipt, so it is refused.
 */
export async function namedPurchases(tx: DbExecutor, row: TreasuryImportRow, accountCurrency: string, money: DatedMoney, later: LaterCredit): Promise<NamedPurchases | null> {
  if (row.kind !== 'payment' || row.partyType !== 'supplier' || !row.settleOldest || !row.partyId) return null;
  const refs = purchaseRefKeys(row.purchaseRef);
  if (refs.length === 0) return accountCurrency === 'IRR' ? creditPurchasesOfReference(tx, row.partyId, row.invoiceRef, money, later) : null;
  const named = await receiptsOfRefs(tx, row.partyId, refs);
  if (named.missing.length > 0 && accountCurrency !== 'IRR') throw unknownPurchaseRef(named.missing);
  return named;
}

/**
 * Request 20: a supplier payment of «دریافت و پرداخت» whose «شماره مرجع-فاکتور» is the number of a purchase on credit settles that
 * purchase first, then the receipts of the number. The same column also holds bank tracking numbers there, so a number that
 * names no such purchase changes nothing.
 * Money whose purchase comes later in the file stays on account up to what that purchase will still need: that row takes it.
 */
async function creditPurchasesOfReference(tx: DbExecutor, supplierId: number, reference: string | undefined, money: DatedMoney, later: LaterCredit): Promise<NamedPurchases | null> {
  const refs = purchaseRefKeys(reference);
  const recorded = await creditPurchasesOf(tx, supplierId, { referenceKeys: refs });
  const receipts: number[] = [];
  for (const key of refs) {
    const ofKey = recorded.filter(c => c.purchase.referenceKey === key);
    if (ofKey.length === 0 && !later.has(supplierId, key)) continue;
    const goods = await purchaseReceiptsOfRef(tx, supplierId, key);
    if (!later.has(supplierId, key) && !ofKey.some(c => c.remaining.greaterThan(0)) && !(await anyLeftToPay(tx, goods))) throw paidPurchaseRef(key);
    receipts.push(...goods.filter(id => !receipts.includes(id)));
  }
  if (recorded.length === 0 && !refs.some(key => later.has(supplierId, key))) return null;
  const owed = recorded.reduce((sum, c) => sum.add(c.remaining), fin(0));
  const beyond = fin(money.amount).subtract(owed);
  const kept = beyond.greaterThan(0) ? await later.neededFrom(tx, supplierId, refs, beyond, money.isoDate) : fin(0);
  return {
    refs, missing: [], hint: '',
    targets: [...recorded.map(c => ({ creditPurchaseId: c.purchase.id })), ...receipts.map(documentId => ({ documentId }))],
    ...(kept.greaterThan(0) ? { reserved: { credit: recorded.length, amount: kept } } : {}),
  };
}

/** What the preview says of money that waits for a purchase on credit later in the file */
export const LATER_CREDIT_NOTICE = 'خرید نسیهٔ همین شماره در این پرونده تاریخ دیرتری دارد؛ از این پول به اندازه‌ای که همان خرید هنوز کم دارد علی‌الحساب می‌ماند و خرید از آن تسویه می‌شود.';

/** What a payment waits for, and the message of a row that needs the user's word first */
interface ReceiptWait { awaitsReceipt: NonNullable<TreasuryImportRowOutcome['awaitsReceipt']>; waiting?: string }

/** Request 18: the user said the goods had not come in, and every number has its receipt by now: the row waits for a look at where the money goes */
export function receiptCameIn(purchases: NamedPurchases): ReceiptWait {
  return {
    awaitsReceipt: { refs: [], amount: '0' },
    waiting: `رسید خرید ${refsText(purchases.refs)} از پیش‌نمایش قبلی تا الان وارد شده است و این پول دیگر منتظر رسید نمی‌ماند. دوباره پیش‌نمایش بگیرید و ببینید روی چه سندهایی می‌نشیند.`,
  };
}

/**
 * Request 18: a payment with numbers no receipt has yet. It goes to the receipts it does name and the rest stays on account,
 * never on another debt of the supplier; the row waits until the user says that the goods of exactly these numbers have not
 * come in, so a mistyped number is not hidden.
 */
export function receiptWait(row: TreasuryImportRow, purchases: NamedPurchases, left: string): ReceiptWait {
  const awaitsReceipt = { refs: purchases.missing, amount: left };
  if (row.receiptAwaited === awaitedReceiptKey(purchases.missing)) return { awaitsReceipt };
  return {
    awaitsReceipt,
    waiting: `${UNKNOWN_REF(purchases.missing)} اگر کالای این خرید هنوز نرسیده، تیک زیر را بزنید. وگرنه شماره را درست کنید، یا اول انبار آن ماه را وارد کنید (در اکسل انبار، «شماره فاکتور مرجع» ردیف خرید باید عدد ستون «شماره مرجع-فاکتور» این ردیف باشد، نه شمارهٔ سطر برگه). اگر این خرید به انبار نمی‌آید، شماره را پاک کنید تا پول از قدیمی‌ترین بدهی این تأمین‌کننده کم شود.${purchases.hint}`,
  };
}
