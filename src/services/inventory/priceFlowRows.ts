import { asc, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents, projectBomAllocations, transactions } from '../../db/schema.js';
import type { PriceShareUse } from '../../lib/accounting/priceShare.js';
import type { PriceFlowRow } from './priceDifferenceFlow.js';

/**
 * v12: the Kardex of one item with where each row's cost went, for `splitPriceDifference`. The use of an outgoing row is the
 * account its own voucher debits: an invoice the cost of sales, a remittance its project's work in progress (or consumption
 * without a project), a material allocation its project, waste its expense, and a stock count (or anything else) the stock
 * difference. The caller holds the lock of the item.
 */

/** `documentType` of the two rows a material allocation writes; they have no document of their own */
const ALLOCATED = 'تخصیص مواد BOM';
const RELEASED = 'آزادسازی تخصیص BOM';
/** The release names its allocation at the end of its note */
const RELEASED_ALLOCATION = /\(تخصیص شماره (\d+)\)\s*$/;

interface FlowSource extends Omit<PriceFlowRow, 'use' | 'bringsBack'> {
  notes: string | null;
  documentId: number | null;
  /** the type of the row's own document; a row that has none keeps its `documentType` */
  ownType: string | null;
  projectId: number | null;
  returnOf: number | null;
}

interface AllocationRow { id: number; projectId: number; sourceTransactionId: number | null }

const projectUse = (projectId: number | null | undefined): PriceShareUse => (projectId ? `project:${projectId}` : 'consumption');

/** Pure part: names the use of each row and, for goods that came back, the rows they had left by */
export function withPriceUses(rows: readonly FlowSource[], allocations: readonly AllocationRow[]): PriceFlowRow[] {
  const allocationOf = new Map(allocations.filter(a => a.sourceTransactionId !== null).map(a => [a.sourceTransactionId, a]));
  const allocationById = new Map(allocations.map(a => [a.id, a]));
  const invoiceRows = new Map<number, number[]>();
  for (const row of rows) {
    if (row.type === 'out' && row.documentId !== null && row.reversalOfId === null) {
      invoiceRows.set(row.documentId, [...(invoiceRows.get(row.documentId) ?? []), row.id]);
    }
  }

  const useOf = (row: FlowSource): Pick<PriceFlowRow, 'use' | 'bringsBack'> => {
    if (row.documentType === ALLOCATED) return { use: projectUse(allocationOf.get(row.id)?.projectId) };
    if (row.documentType === RELEASED) {
      const allocation = allocationById.get(Number(RELEASED_ALLOCATION.exec(row.notes ?? '')?.[1]));
      const source = allocation?.sourceTransactionId;
      return { use: projectUse(allocation?.projectId), bringsBack: source ? [source] : 'average' };
    }
    switch (row.ownType ?? row.documentType) {
      case 'invoice': return { use: 'sale' };
      case 'return': return { use: 'sale', bringsBack: row.returnOf === null ? 'average' : invoiceRows.get(row.returnOf) ?? 'average' };
      case 'remittance': return { use: projectUse(row.projectId) };
      case 'waste': return { use: 'waste' };
      default: return { use: 'count' };
    }
  };
  return rows.map(row => ({
    id: row.id, type: row.type, quantity: row.quantity, unitPrice: row.unitPrice, totalPrice: row.totalPrice, documentType: row.documentType,
    documentRef: row.documentRef, reversalOfId: row.reversalOfId, isDeleted: row.isDeleted, ...useOf(row),
  }));
}

export async function loadPriceFlowRows(tx: DbExecutor, itemId: number): Promise<PriceFlowRow[]> {
  const rows = await tx.select({
    id: transactions.id, type: transactions.type, quantity: transactions.quantity, unitPrice: transactions.unitPrice, totalPrice: transactions.totalPrice,
    documentType: transactions.documentType, documentRef: transactions.documentRef, reversalOfId: transactions.reversalOfId, isDeleted: transactions.isDeleted,
    notes: transactions.notes, documentId: transactions.documentId, ownType: documents.type, projectId: documents.projectId, returnOf: documents.returnOfDocumentId,
  }).from(transactions)
    .leftJoin(documents, eq(documents.id, transactions.documentId))
    .where(eq(transactions.itemId, itemId))
    .orderBy(asc(transactions.id));
  const allocations = await tx.select({ id: projectBomAllocations.id, projectId: projectBomAllocations.projectId, sourceTransactionId: projectBomAllocations.sourceTransactionId })
    .from(projectBomAllocations).where(eq(projectBomAllocations.itemId, itemId));
  return withPriceUses(rows, allocations);
}
