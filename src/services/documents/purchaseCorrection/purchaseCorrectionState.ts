import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { documentItems, documents, items, journalVouchers, purchaseCorrectionLines, purchaseCorrections, transactions } from '../../../db/schema.js';
import { AppError, NotFoundError } from '../../../errors/customErrors.js';
import { PURCHASE_CORRECTION_TYPES, type PurchaseCorrectionRecord } from '../../../lib/documents/purchaseCorrection.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { normalizeCurrency } from '../../../lib/transactions/stockUnitPrice.js';
import { correctedShares } from '../../inventory/priceCorrectionShares.js';

/** v12: a purchase document with its lines as they were issued, as the corrections so far left them, and the Kardex row of each */
export interface CorrectionLineState {
  id: number;
  itemId: number;
  itemName: string;
  itemCode: string;
  itemType: string | null;
  unit: string;
  quantity: FinancialDecimal;
  issued: { unitPrice: FinancialDecimal; discount: FinancialDecimal };
  now: { unitPrice: FinancialDecimal; discount: FinancialDecimal };
  donated: boolean;
  /** what the corrections so far added to the cost of the goods, in rials */
  bookedGoods: FinancialDecimal;
  /** the Kardex row the goods entered with, and its cost with the shares of other corrections; null when the Kardex does not show the line as the document has it */
  received: { id: number; total: FinancialDecimal } | null;
}

export type CorrectionDocument = typeof documents.$inferSelect;

export interface CorrectionState {
  doc: CorrectionDocument;
  currency: string;
  exchangeRate: FinancialDecimal;
  lines: CorrectionLineState[];
}

export async function correctionDocument(tx: DbExecutor, documentId: number, lock = false): Promise<CorrectionDocument> {
  const query = tx.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
  const [doc] = lock ? await query.for('update') : await query;
  if (!doc) throw new NotFoundError('سند یافت نشد یا ابطال شده است.');
  if (!PURCHASE_CORRECTION_TYPES.includes(doc.type)) {
    throw new AppError('اصلاح بهای خرید فقط برای رسید و فاکتور خرید است.', 422, 'PURCHASE_CORRECTION_NOT_PURCHASE');
  }
  if (doc.status !== 'final') {
    throw new AppError(`سند «${doc.refNumber}» هنوز قطعی نشده است. قیمت آن را در ویرایش خود سند عوض کنید.`, 422, 'PURCHASE_CORRECTION_NOT_FINAL');
  }
  return doc;
}

export async function readCorrectionState(tx: DbExecutor, doc: CorrectionDocument): Promise<CorrectionState> {
  const rows = await tx.select({
    id: documentItems.id, itemId: documentItems.itemId, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice,
    discount: documentItems.discount, donated: documentItems.donated, itemName: items.name, itemCode: items.code, itemType: items.type, unit: items.unit,
  }).from(documentItems)
    .innerJoin(items, eq(items.id, documentItems.itemId))
    .where(and(eq(documentItems.documentId, doc.id), eq(documentItems.isDeleted, 0)))
    .orderBy(asc(documentItems.id));
  const corrected = rows.length === 0 ? [] : await tx.select().from(purchaseCorrectionLines)
    .where(inArray(purchaseCorrectionLines.documentItemId, rows.map(r => r.id))).orderBy(asc(purchaseCorrectionLines.id));
  const received = await tx.select({ id: transactions.id, itemId: transactions.itemId, quantity: transactions.quantity, total: transactions.totalPrice }).from(transactions)
    .where(and(eq(transactions.documentId, doc.id), eq(transactions.type, 'in'), eq(transactions.isDeleted, 0), isNull(transactions.reversalOfId)))
    .orderBy(asc(transactions.id));
  const shares = await correctedShares(tx, received.map(r => r.id));

  const lines = rows.map((row): CorrectionLineState => {
    const own = corrected.filter(c => c.documentItemId === row.id);
    const last = own.at(-1);
    const issued = { unitPrice: fin(row.unitPrice), discount: fin(row.discount ?? 0) };
    // the lines of one item entered the stock in the order of the document
    const place = rows.filter(r => r.itemId === row.itemId).findIndex(r => r.id === row.id);
    const [sameItem, inRows] = [rows.filter(r => r.itemId === row.itemId), received.filter(t => t.itemId === row.itemId)];
    const inRow = inRows.length === sameItem.length ? inRows[place] : undefined;
    return {
      id: row.id, itemId: row.itemId, itemName: row.itemName, itemCode: row.itemCode, itemType: row.itemType, unit: row.unit ?? '',
      quantity: fin(row.quantity), issued,
      now: last ? { unitPrice: fin(last.newUnitPrice), discount: fin(last.newDiscount) } : issued,
      donated: last ? last.donated === 1 : row.donated === 1,
      bookedGoods: own.reduce((sum, c) => sum.add(c.goodsRial), fin(0)),
      received: inRow && fin(inRow.quantity).equals(fin(row.quantity)) ? { id: inRow.id, total: fin(inRow.total ?? 0).add(shares.get(inRow.id)?.amount ?? 0) } : null,
    };
  });
  const currency = normalizeCurrency(doc.currency);
  return { doc, currency, exchangeRate: currency === 'IRR' ? fin(1) : fin(doc.exchangeRate ?? 0), lines };
}

/** The corrections of a document, the newest first */
export async function listCorrections(tx: DbExecutor, documentId: number): Promise<PurchaseCorrectionRecord[]> {
  const rows = await tx.select({
    id: purchaseCorrections.id, date: purchaseCorrections.date, reason: purchaseCorrections.reason, amount: purchaseCorrections.amount,
    goodsRial: purchaseCorrections.goodsRial, stockRial: purchaseCorrections.stockRial, voucherId: purchaseCorrections.voucherId,
    voucherNumber: journalVouchers.voucherNumber, voucherStatus: journalVouchers.status,
    createdByName: purchaseCorrections.createdByName, createdAt: purchaseCorrections.createdAt,
  }).from(purchaseCorrections)
    .leftJoin(journalVouchers, eq(journalVouchers.id, purchaseCorrections.voucherId))
    .where(eq(purchaseCorrections.documentId, documentId))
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
      documentItemId: l.documentItemId, itemName: l.itemName, oldUnitPrice: fin(l.oldUnitPrice).toNumber(), oldDiscount: fin(l.oldDiscount).toNumber(),
      newUnitPrice: fin(l.newUnitPrice).toNumber(), newDiscount: fin(l.newDiscount).toNumber(), donated: l.donated === 1,
    })),
  }));
}
