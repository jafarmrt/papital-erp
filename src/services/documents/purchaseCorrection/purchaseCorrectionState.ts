import { and, asc, desc, eq, getTableColumns, inArray, isNull } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { documentItems, documents, items, journalVouchers, purchaseCorrectionLines, purchaseCorrections, transactions } from '../../../db/schema.js';
import { AppError, NotFoundError } from '../../../errors/customErrors.js';
import { COUNT_DOCUMENT_TYPE, PRICE_CORRECTION_TYPES, PURCHASE_CORRECTION_TYPES, type PurchaseCorrectionRecord } from '../../../lib/documents/purchaseCorrection.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { normalizeCurrency } from '../../../lib/transactions/stockUnitPrice.js';
import { countLineOfRow } from '../../inventory/countLines.js';
import { correctedShares } from '../../inventory/priceCorrectionShares.js';

/** v12: a purchase document with its lines as they were issued, as the corrections so far left them, and the Kardex row of each */
export interface CorrectionLineState {
  id: number;
  itemId: number;
  itemName: string;
  itemCode: string;
  itemType: string | null;
  unit: string;
  /** the warehouse the document names */
  location: string | null;
  quantity: FinancialDecimal;
  /** v12 (request 7): the second unit the line was written in, whose price the user corrects */
  entered: { quantity: FinancialDecimal; unit: string } | null;
  issued: { unitPrice: FinancialDecimal; discount: FinancialDecimal };
  now: { unitPrice: FinancialDecimal; discount: FinancialDecimal };
  donated: boolean;
  /** goods a stock count found without a cost: they entered at zero and are owed to nobody */
  found: boolean;
  /** opening stock: `id` is its Kardex row, and its value stands against the opening capital */
  opening: boolean;
  /** rials: the line's part of the costs beside its price (`kind` 'cost') that stand now */
  costs: FinancialDecimal;
  /** the Kardex row the goods entered with, and its cost with the shares of other corrections; null when the Kardex does not show the line as the document has it */
  received: { id: number; total: FinancialDecimal } | null;
}

export type CorrectionDocument = typeof documents.$inferSelect;

/** What a plan needs to know of the goods whose prices or costs change */
export interface CorrectedGoods {
  currency: string;
  exchangeRate: FinancialDecimal;
  lines: CorrectionLineState[];
}

export interface CorrectionState extends CorrectedGoods {
  doc: CorrectionDocument;
  /** a stock count: its lines are the goods it found without a cost */
  count: boolean;
}

/** The document whose prices are corrected, or whose costs are recorded (`types`: a purchase alone, not a stock count) */
export async function correctionDocument(tx: DbExecutor, documentId: number, { lock = false, types = PRICE_CORRECTION_TYPES } = {}): Promise<CorrectionDocument> {
  const query = tx.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
  const [doc] = lock ? await query.for('update') : await query;
  if (!doc) throw new NotFoundError('سند یافت نشد یا ابطال شده است.');
  if (!types.includes(doc.type)) {
    const what = types === PURCHASE_CORRECTION_TYPES ? 'هزینهٔ خرید فقط برای رسید و فاکتور خرید ثبت می‌شود.' : 'اصلاح بهای خرید فقط برای رسید، فاکتور خرید و سند شمارش انبار است.';
    throw new AppError(what, 422, 'PURCHASE_CORRECTION_NOT_PURCHASE');
  }
  if (doc.status !== 'final') {
    throw new AppError(`سند «${doc.refNumber}» هنوز قطعی نشده است. قیمت آن را در ویرایش خود سند عوض کنید.`, 422, 'PURCHASE_CORRECTION_NOT_FINAL');
  }
  return doc;
}

export async function readCorrectionState(tx: DbExecutor, doc: CorrectionDocument): Promise<CorrectionState> {
  const rows = await tx.select({
    id: documentItems.id, itemId: documentItems.itemId, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice,
    discount: documentItems.discount, donated: documentItems.donated, location: documentItems.location, itemName: items.name, itemCode: items.code, itemType: items.type, unit: items.unit,
    enteredQuantity: documentItems.enteredQuantity, enteredUnit: documentItems.enteredUnit,
  }).from(documentItems)
    .innerJoin(items, eq(items.id, documentItems.itemId))
    .where(and(eq(documentItems.documentId, doc.id), eq(documentItems.isDeleted, 0)))
    .orderBy(asc(documentItems.id));
  const recorded = rows.length === 0 ? [] : await tx.select({ kind: purchaseCorrections.kind, ...getTableColumns(purchaseCorrectionLines) }).from(purchaseCorrectionLines)
    .innerJoin(purchaseCorrections, eq(purchaseCorrections.id, purchaseCorrectionLines.correctionId))
    .where(inArray(purchaseCorrectionLines.documentItemId, rows.map(r => r.id))).orderBy(asc(purchaseCorrectionLines.id));
  const corrected = recorded.filter(r => r.kind === 'price');
  const received = await tx.select({
    id: transactions.id, itemId: transactions.itemId, quantity: transactions.quantity, unitPrice: transactions.unitPrice, total: transactions.totalPrice, location: transactions.location,
  }).from(transactions)
    .where(and(eq(transactions.documentId, doc.id), eq(transactions.type, 'in'), eq(transactions.isDeleted, 0), isNull(transactions.reversalOfId)))
    .orderBy(asc(transactions.id));
  const shares = await correctedShares(tx, received.map(r => r.id));

  const count = doc.type === COUNT_DOCUMENT_TYPE;
  const costOf = (row: typeof received[number]) => fin(row.total ?? 0).add(shares.get(row.id)?.amount ?? 0);
  const lineOf = (row: typeof rows[number], quantity: FinancialDecimal, inRow: typeof received[number] | undefined): CorrectionLineState => {
    const last = corrected.filter(c => c.documentItemId === row.id).at(-1);
    const issued = { unitPrice: fin(row.unitPrice), discount: fin(row.discount ?? 0) };
    return {
      id: row.id, itemId: row.itemId, itemName: row.itemName, itemCode: row.itemCode, itemType: row.itemType, unit: row.unit ?? '', location: row.location,
      quantity, issued, entered: !count && row.enteredUnit && fin(row.enteredQuantity ?? 0).isPositive() ? { quantity: fin(row.enteredQuantity ?? 0), unit: row.enteredUnit } : null,
      now: last ? { unitPrice: fin(last.newUnitPrice), discount: fin(last.newDiscount) } : issued,
      donated: last ? last.donated === 1 : row.donated === 1,
      found: count, opening: false, costs: recorded.filter(r => r.kind === 'cost' && r.documentItemId === row.id).reduce((sum, r) => sum.add(r.goodsRial), fin(0)),
      received: inRow && fin(inRow.quantity).equals(quantity) ? { id: inRow.id, total: costOf(inRow) } : null,
    };
  };
  // of a count only the goods it found without a cost have a price to give; the others came in at the average of their day
  const lines = count
    ? received.filter(r => !fin(r.unitPrice ?? 0).isPositive()).flatMap(r => {
      const line = countLineOfRow(r, rows);
      return line ? [lineOf(line, fin(r.quantity), r)] : [];
    })
    : rows.map(row => {
      // the lines of one item entered the stock in the order of the document
      const [sameItem, inRows] = [rows.filter(r => r.itemId === row.itemId), received.filter(t => t.itemId === row.itemId)];
      return lineOf(row, fin(row.quantity), inRows.length === sameItem.length ? inRows[sameItem.indexOf(row)] : undefined);
    });
  const currency = normalizeCurrency(doc.currency);
  return { doc, currency, exchangeRate: currency === 'IRR' ? fin(1) : fin(doc.exchangeRate ?? 0), count, lines };
}

/** The price corrections of a document, the newest first */
export async function listCorrections(tx: DbExecutor, documentId: number): Promise<PurchaseCorrectionRecord[]> {
  const rows = await tx.select({
    id: purchaseCorrections.id, date: purchaseCorrections.date, reason: purchaseCorrections.reason, amount: purchaseCorrections.amount,
    goodsRial: purchaseCorrections.goodsRial, stockRial: purchaseCorrections.stockRial, voucherId: purchaseCorrections.voucherId,
    voucherNumber: journalVouchers.voucherNumber, voucherStatus: journalVouchers.status,
    createdByName: purchaseCorrections.createdByName, createdAt: purchaseCorrections.createdAt,
  }).from(purchaseCorrections)
    .leftJoin(journalVouchers, eq(journalVouchers.id, purchaseCorrections.voucherId))
    .where(and(eq(purchaseCorrections.documentId, documentId), eq(purchaseCorrections.kind, 'price')))
    .orderBy(desc(purchaseCorrections.id));
  if (rows.length === 0) return [];
  const lines = await tx.select({
    correctionId: purchaseCorrectionLines.correctionId, documentItemId: purchaseCorrectionLines.documentItemId, itemName: items.name,
    oldUnitPrice: purchaseCorrectionLines.oldUnitPrice, oldDiscount: purchaseCorrectionLines.oldDiscount,
    newUnitPrice: purchaseCorrectionLines.newUnitPrice, newDiscount: purchaseCorrectionLines.newDiscount, donated: purchaseCorrectionLines.donated,
  }).from(purchaseCorrectionLines)
    .innerJoin(items, eq(items.id, purchaseCorrectionLines.itemId))
    .where(inArray(purchaseCorrectionLines.correctionId, rows.map(r => r.id)))
    .orderBy(asc(purchaseCorrectionLines.id));
  return rows.map(row => ({
    ...row, amount: fin(row.amount).toNumber(), goodsRial: fin(row.goodsRial).toNumber(), stockRial: fin(row.stockRial).toNumber(),
    voucherNumber: row.voucherNumber === null ? null : Number(row.voucherNumber),
    lines: lines.filter(l => l.correctionId === row.id).map(l => ({
      documentItemId: Number(l.documentItemId), itemName: l.itemName, oldUnitPrice: fin(l.oldUnitPrice).toNumber(), oldDiscount: fin(l.oldDiscount).toNumber(),
      newUnitPrice: fin(l.newUnitPrice).toNumber(), newDiscount: fin(l.newDiscount).toNumber(), donated: l.donated === 1,
    })),
  }));
}
