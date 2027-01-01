import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, treasuryTransactions } from '../../db/schema.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { documentEventAmounts } from './documentEventAmount.js';
import { groupRowsBy } from '../../lib/groupRows.js';
import { fetchSettlementRows, settledAmount } from './documentSettlement.js';
import { allocatedAmountOf, allocatedAmounts, fetchLiveAllocations } from './documentAllocations.js';
import { fetchReturnCredits } from './documentReturnCredit.js';
import { fetchPriceCorrections } from '../accounting/documentPriceCorrections.js';

/** Purchase documents are settled by payments, every other linked document by receipts (`PAYMENT_DOCUMENT_TYPES` of treasury links). */
const PURCHASE_SETTLED_TYPES: readonly string[] = ['purchase', 'receipt'];

/**
 * v10.0.59 (TD-938): the payable amount of a document (`documentEventAmounts`, in its own currency) and the sum of its
 * settlements (`settledAmount`, the sum the document page shows), read in the caller's transaction. Treasury reads it through
 * `registerDocumentRemainingReader`, wired by the composition root, so the treasury core imports no document package.
 * v11 phase 6.1t (M11 / U1): the settlements include the live parts of receipts and cheques put on several documents, and
 * its final returns come apart, so the remaining amount is the one the document page and list show.
 * v12: a purchase price corrected after the receipt changes the payable amount (`fetchPriceCorrections`).
 */
export async function readDocumentPayableAndSettled(
  tx: DbExecutor,
  documentId: number,
): Promise<{ type: string; refNumber: string | null; payable: FinancialDecimal; settled: FinancialDecimal; returned: FinancialDecimal } | null> {
  const [doc] = await tx.select({ type: documents.type, refNumber: documents.refNumber })
    .from(documents).where(eq(documents.id, documentId));
  if (!doc) return null;
  const corrected = (await fetchPriceCorrections([documentId], tx)).get(documentId) ?? 0;
  const payable = fin((await documentEventAmounts(tx, documentId)).totalAmount).add(corrected);
  const rows = await tx.select({
    id: treasuryTransactions.id, documentId: treasuryTransactions.documentId, amount: treasuryTransactions.amount,
    type: treasuryTransactions.type, status: treasuryTransactions.status, reversalOfId: treasuryTransactions.reversalOfId,
  }).from(treasuryTransactions)
    .where(and(
      eq(treasuryTransactions.documentId, documentId),
      eq(treasuryTransactions.isDeleted, 0),
      inArray(treasuryTransactions.status, ['completed', 'voided']),
    ));
  const settled = settledAmount(rows, PURCHASE_SETTLED_TYPES.includes(doc.type)).add(await allocatedAmountOf(tx, documentId));
  const returned = (await fetchReturnCredits([documentId], tx)).get(documentId) ?? fin(0);
  return { type: doc.type, refNumber: doc.refNumber, payable, settled, returned };
}

/** The payable of each of these documents in its own currency: lines, VAT, service charge and later corrections of its prices */
export async function payableOfDocuments(db: DbExecutor, documentIds: number[]): Promise<Map<number, FinancialDecimal>> {
  if (documentIds.length === 0) return new Map();
  const docs = await db.select({ id: documents.id, vatAmount: documents.vatAmount, serviceChargeAmount: documents.serviceChargeAmount })
    .from(documents).where(inArray(documents.id, documentIds));
  const nets = await db.select({
    documentId: documentItems.documentId,
    net: sql<string>`ROUND(COALESCE(SUM(${documentItems.quantity} * COALESCE(${documentItems.unitPrice}, 0) - COALESCE(${documentItems.discount}, 0)), 0), 4)::text`,
  }).from(documentItems)
    .where(and(inArray(documentItems.documentId, documentIds), eq(documentItems.isDeleted, 0)))
    .groupBy(documentItems.documentId);
  const netOf = new Map(nets.map(n => [n.documentId, n.net]));
  const corrected = await fetchPriceCorrections(documentIds, db);
  return new Map(docs.map(doc => [
    doc.id, fin(netOf.get(doc.id) ?? 0).add(doc.vatAmount ?? 0).add(doc.serviceChargeAmount ?? 0).add(corrected.get(doc.id) ?? 0),
  ]));
}

/**
 * v12: what is still unpaid of each of these documents, in its own currency, by the rule of the document list (`documentAmounts`):
 * its payable, less the money put on it and its final returns.
 */
export async function remainingOfDocuments(db: DbExecutor, documentIds: number[]): Promise<Map<number, FinancialDecimal>> {
  const remaining = new Map<number, FinancialDecimal>();
  if (documentIds.length === 0) return remaining;
  const docs = await db.select({ id: documents.id, type: documents.type }).from(documents).where(inArray(documents.id, documentIds));
  const payable = await payableOfDocuments(db, documentIds);
  const settlements = groupRowsBy(await fetchSettlementRows(documentIds), t => t.documentId);
  const allocated = allocatedAmounts(await fetchLiveAllocations(db, documentIds));
  const returned = await fetchReturnCredits(documentIds, db);
  for (const doc of docs) {
    const paid = settledAmount(settlements.get(doc.id) ?? [], PURCHASE_SETTLED_TYPES.includes(doc.type)).add(allocated.get(doc.id) ?? 0);
    remaining.set(doc.id, fin(payable.get(doc.id) ?? 0).subtract(paid.isNegative() ? 0 : paid).subtract(returned.get(doc.id) ?? 0));
  }
  return remaining;
}
