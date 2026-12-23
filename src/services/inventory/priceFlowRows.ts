import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, projectBomAllocations, purchaseCorrectionLines, transactions } from '../../db/schema.js';
import type { PriceShareUse } from '../../lib/accounting/priceShare.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { normalizeCurrency } from '../../lib/transactions/stockUnitPrice.js';
import type { PriceFlowRow } from './priceDifferenceFlow.js';

/**
 * v12: the Kardex of one item with where each row's cost went, for `splitPriceDifference`. The use of an outgoing row is the
 * account its own voucher debits: an invoice the cost of sales, a remittance its project's work in progress (or consumption
 * without a project), a material allocation its project, waste its expense, and a stock count (or anything else) the stock
 * difference. An incoming row whose cost follows other goods names them, or `average` when it came in at the average cost of
 * its day: a return without an invoice, goods found at a count, and a receipt line that has no price until today. The caller
 * holds the lock of the item.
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
      // a final proforma is a sale too, as in `VoucherSync`
      case 'invoice': case 'proforma': return { use: 'sale' };
      case 'return': return { use: 'sale', bringsBack: row.returnOf === null ? 'average' : invoiceRows.get(row.returnOf) ?? 'average' };
      case 'remittance': return { use: projectUse(row.projectId) };
      case 'waste': return { use: 'waste' };
      case 'receipt': case 'purchase': return row.cost === null ? { use: 'donated', bringsBack: 'average' } : { use: 'count' };
      case 'audit': return { use: 'count', bringsBack: 'average' };
      default: return { use: 'count' };
    }
  };
  return rows.map(row => ({
    id: row.id, type: row.type, quantity: row.quantity, unitPrice: row.unitPrice, totalPrice: row.totalPrice, documentType: row.documentType,
    documentRef: row.documentRef, reversalOfId: row.reversalOfId, isDeleted: row.isDeleted, cost: row.cost, ...useOf(row),
  }));
}

/** The cost of a receipt line in rials, as its voucher takes it; `null` for a line without a price */
export function lineCostInRials(net: FinancialDecimal, currency: string | null, exchangeRate: DecimalValue | null): FinancialDecimal | null {
  if (!net.isPositive()) return null;
  return normalizeCurrency(currency) === 'IRR' ? net : net.multiply(exchangeRate ?? 0).round(0);
}

/**
 * The cost of each receipt line of the item that was corrected or has no price, by its Kardex row; the lines of one item
 * entered in the order of the document. A void deletes the lines with the document and an edit of a draft replaces them, so
 * the newest lines are read, deleted or not.
 */
async function receiptCosts(tx: DbExecutor, itemId: number, rows: ReadonlyArray<{ id: number; type: string; quantity: number; documentId: number | null; ownType: string | null; reversalOfId: number | null }>): Promise<Map<number, FinancialDecimal | null>> {
  const entered = new Map<number, Array<{ id: number; quantity: number }>>();
  for (const row of rows) {
    if (row.type !== 'in' || row.documentId === null || row.reversalOfId !== null || !['receipt', 'purchase'].includes(row.ownType ?? '')) continue;
    entered.set(row.documentId, [...(entered.get(row.documentId) ?? []), row]);
  }
  if (entered.size === 0) return new Map();
  const lines = await tx.select({
    id: documentItems.id, documentId: documentItems.documentId, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount,
    currency: documents.currency, exchangeRate: documents.exchangeRate,
  }).from(documentItems)
    .innerJoin(documents, eq(documents.id, documentItems.documentId))
    .where(and(eq(documentItems.itemId, itemId), inArray(documentItems.documentId, [...entered.keys()])))
    .orderBy(asc(documentItems.id));
  const corrections = await tx.select({ documentItemId: purchaseCorrectionLines.documentItemId, unitPrice: purchaseCorrectionLines.newUnitPrice, discount: purchaseCorrectionLines.newDiscount })
    .from(purchaseCorrectionLines).where(eq(purchaseCorrectionLines.itemId, itemId)).orderBy(asc(purchaseCorrectionLines.id));
  const lastPrice = new Map(corrections.map(c => [c.documentItemId, c]));
  const costs = new Map<number, FinancialDecimal | null>();
  for (const [documentId, ownRows] of entered) {
    const own = lines.filter(l => l.documentId === documentId).slice(-ownRows.length);
    if (own.length !== ownRows.length || own.some((line, place) => !fin(line.quantity).equals(ownRows[place].quantity))) continue;
    own.forEach((line, place) => {
      const { unitPrice, discount } = lastPrice.get(line.id) ?? line;
      const cost = lineCostInRials(fin(line.quantity).multiply(unitPrice).subtract(discount ?? 0).round(4), line.currency, line.exchangeRate);
      // an uncorrected line keeps the cost of its own Kardex row
      if (cost === null || lastPrice.has(line.id)) costs.set(ownRows[place].id, cost);
    });
  }
  return costs;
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
  const costs = await receiptCosts(tx, itemId, rows);
  return withPriceUses(rows.map(row => ({ ...row, cost: costs.get(row.id) })), allocations);
}
