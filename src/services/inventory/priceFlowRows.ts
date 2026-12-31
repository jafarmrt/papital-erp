import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, projectBomAllocations, purchaseCorrectionLines, purchaseCorrections, transactions } from '../../db/schema.js';
import type { PriceShareUse } from '../../lib/accounting/priceShare.js';
import { CONVERSION_TYPE } from '../../lib/documents/documentDirection.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { COUNT_DOCUMENT_TYPE, PRICE_CORRECTION_TYPES, PURCHASE_RETURN_TYPE } from '../../lib/transactions/correctedRowTypes.js';
import { normalizeCurrency } from '../../lib/transactions/stockUnitPrice.js';
import { countLineOfRow } from './countLines.js';
import { isOpeningKardexRow } from './itemOpeningValue.js';
import { receiptGoodsHeldNow, type PriceFlowRow } from './priceDifferenceFlow.js';

/**
 * v12: the Kardex of one item with where each row's cost went, for `splitPriceDifference`. The use of an outgoing row is the
 * account its own voucher debits: an invoice the cost of sales, a remittance its project's work in progress (or consumption
 * without a project), a material allocation its project, waste its expense, and a stock count (or anything else) the stock
 * difference. An incoming row whose cost follows other goods names them, or `average` when it came in at the average cost of
 * its day: a return without an invoice, goods found at a count, and a receipt line that has no price until today. Goods that
 * went back to their supplier took the cost of their receipt with them; what the supplier gives back for them is their price,
 * so a cost beside it (freight) is lost with them, on the stock difference. Opening stock has a cost of its own, the one it was
 * entered with or was given since, and follows no other goods. The caller holds the lock of the item.
 */

/** `documentType` of the two rows a material allocation writes; they have no document of their own */
const ALLOCATED = 'تخصیص مواد BOM';
const RELEASED = 'آزادسازی تخصیص BOM';
/** The release names its allocation at the end of its note */
const RELEASED_ALLOCATION = /\(تخصیص شماره (\d+)\)\s*$/;

interface FlowSource extends Omit<PriceFlowRow, 'use' | 'bringsBack' | 'takesBack' | 'forGood'> {
  notes: string | null;
  documentId: number | null;
  /** the type of the row's own document; a row that has none keeps its `documentType` */
  ownType: string | null;
  projectId: number | null;
  returnOf: number | null;
}

/** A row that goods entered the stock with */
type EnteredRow = Pick<FlowSource, 'id' | 'type' | 'quantity' | 'documentId' | 'ownType' | 'reversalOfId'> & { itemId: number; location: string | null };

interface AllocationRow { id: number; projectId: number; sourceTransactionId: number | null }

const projectUse = (projectId: number | null | undefined): PriceShareUse => (projectId ? `project:${projectId}` : 'consumption');

/** The rows of each document that goods came in with at a price, or left by; donated goods do not go back to their supplier */
function rowsByDocument(rows: readonly FlowSource[], type: 'in' | 'out'): Map<number, number[]> {
  const found = new Map<number, number[]>();
  for (const row of rows) {
    if (row.type !== type || row.documentId === null || row.reversalOfId !== null || (type === 'in' && row.cost === null)) continue;
    found.set(row.documentId, [...(found.get(row.documentId) ?? []), row.id]);
  }
  return found;
}

/** Pure part: names the use of each row and, for goods that came back, the rows they had left by */
export function withPriceUses(rows: readonly FlowSource[], allocations: readonly AllocationRow[]): PriceFlowRow[] {
  const allocationOf = new Map(allocations.filter(a => a.sourceTransactionId !== null).map(a => [a.sourceTransactionId, a]));
  const allocationById = new Map(allocations.map(a => [a.id, a]));
  const [invoiceRows, receiptRows] = [rowsByDocument(rows, 'out'), rowsByDocument(rows, 'in')];

  const useOf = (row: FlowSource): Pick<PriceFlowRow, 'use' | 'bringsBack' | 'takesBack' | 'forGood'> => {
    if (row.documentType === ALLOCATED) return { use: projectUse(allocationOf.get(row.id)?.projectId) };
    if (row.documentType === RELEASED) {
      const allocation = allocationById.get(Number(RELEASED_ALLOCATION.exec(row.notes ?? '')?.[1]));
      const source = allocation?.sourceTransactionId;
      return { use: projectUse(allocation?.projectId), bringsBack: source ? [source] : 'average', forGood: true };
    }
    switch (row.ownType ?? row.documentType) {
      // a final proforma is a sale too, as in `VoucherSync`
      case 'invoice': case 'proforma': return { use: 'sale' };
      case 'return': return { use: 'sale', bringsBack: row.returnOf === null ? 'average' : invoiceRows.get(row.returnOf) ?? 'average' };
      case 'remittance': return { use: projectUse(row.projectId) };
      case 'waste': return { use: 'waste' };
      case 'receipt': case 'purchase': return row.cost === null ? { use: 'donated', bringsBack: 'average' } : { use: 'count' };
      case 'audit': return isOpeningKardexRow(row) ? { use: 'count' } : { use: 'count', bringsBack: 'average' };
      // the made goods came in at a cost of their own; the consumed ones went into them
      case CONVERSION_TYPE: return { use: row.type === 'out' ? 'converted' : 'count' };
      case PURCHASE_RETURN_TYPE: return { use: 'count', takesBack: receiptRows.get(row.returnOf ?? 0) ?? [] };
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
 * The cost of each receipt line of the item that was corrected, took a cost beside its price or has no price, by its Kardex
 * row; the lines of one item entered in the order of the document. A void deletes the lines with the document and an edit of a
 * draft replaces them, so the newest lines are read, deleted or not. Goods a stock count found without a cost have the one
 * they were given since; with none, or with a price set back to zero, they follow the average cost of their day.
 */
async function receiptCosts(tx: DbExecutor, itemId: number, rows: readonly EnteredRow[]): Promise<Map<number, FinancialDecimal | null>> {
  const entered = new Map<number, EnteredRow[]>();
  for (const row of rows) {
    if (row.type !== 'in' || row.documentId === null || row.reversalOfId !== null || !PRICE_CORRECTION_TYPES.includes(row.ownType ?? '')) continue;
    entered.set(row.documentId, [...(entered.get(row.documentId) ?? []), row]);
  }
  if (entered.size === 0) return new Map();
  const lines = await tx.select({
    id: documentItems.id, itemId: documentItems.itemId, location: documentItems.location, documentId: documentItems.documentId, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount,
    currency: documents.currency, exchangeRate: documents.exchangeRate,
  }).from(documentItems)
    .innerJoin(documents, eq(documents.id, documentItems.documentId))
    .where(and(eq(documentItems.itemId, itemId), inArray(documentItems.documentId, [...entered.keys()])))
    .orderBy(asc(documentItems.id));
  const corrections = await tx.select({
    kind: purchaseCorrections.kind, documentItemId: purchaseCorrectionLines.documentItemId, goods: purchaseCorrectionLines.goodsRial,
    unitPrice: purchaseCorrectionLines.newUnitPrice, discount: purchaseCorrectionLines.newDiscount,
  }).from(purchaseCorrectionLines)
    .innerJoin(purchaseCorrections, eq(purchaseCorrections.id, purchaseCorrectionLines.correctionId))
    .where(eq(purchaseCorrectionLines.itemId, itemId)).orderBy(asc(purchaseCorrectionLines.id));
  const lastPrice = new Map(corrections.filter(c => c.kind === 'price').map(c => [c.documentItemId, c]));
  const besidePrice = new Map<number, FinancialDecimal>();
  for (const { kind, documentItemId, goods } of corrections) if (kind === 'cost' && documentItemId !== null) besidePrice.set(documentItemId, (besidePrice.get(documentItemId) ?? fin(0)).add(goods));
  const costs = new Map<number, FinancialDecimal | null>();
  for (const [documentId, ownRows] of entered) {
    if (ownRows[0].ownType === COUNT_DOCUMENT_TYPE) {
      for (const row of ownRows) {
        const given = lastPrice.get(countLineOfRow(row, lines.filter(l => l.documentId === documentId))?.id ?? 0);
        const cost = given ? fin(row.quantity).multiply(given.unitPrice).subtract(given.discount).round(4) : fin(0);
        if (cost.isPositive()) costs.set(row.id, cost);
      }
      continue;
    }
    const own = lines.filter(l => l.documentId === documentId).slice(-ownRows.length);
    if (own.length !== ownRows.length || own.some((line, place) => !fin(line.quantity).equals(ownRows[place].quantity))) continue;
    own.forEach((line, place) => {
      const { unitPrice, discount } = lastPrice.get(line.id) ?? line;
      const cost = lineCostInRials(fin(line.quantity).multiply(unitPrice).subtract(discount ?? 0).round(4), line.currency, line.exchangeRate);
      const beside = besidePrice.get(line.id);
      // an uncorrected line keeps the cost of its own Kardex row
      if (cost === null || beside || lastPrice.has(line.id)) costs.set(ownRows[place].id, cost?.add(beside ?? 0) ?? null);
    });
  }
  return costs;
}

/** What the opening rows of the item cost that were given another price since, by row */
async function openingCosts(tx: DbExecutor, itemId: number): Promise<Map<number, FinancialDecimal>> {
  const given = await tx.select({ rowId: transactions.id, quantity: transactions.quantity, unitPrice: purchaseCorrectionLines.newUnitPrice }).from(purchaseCorrectionLines)
    .innerJoin(transactions, eq(transactions.id, purchaseCorrectionLines.openingTransactionId))
    .where(and(eq(purchaseCorrectionLines.itemId, itemId), isNotNull(purchaseCorrectionLines.openingTransactionId))).orderBy(asc(purchaseCorrectionLines.id));
  return new Map(given.map(({ rowId, quantity, unitPrice }) => [rowId, fin(quantity).multiply(unitPrice).round(4)]));
}

async function loadSources(tx: DbExecutor, itemId: number): Promise<{ sources: FlowSource[]; allocations: AllocationRow[] }> {
  const rows = await tx.select({
    id: transactions.id, type: transactions.type, quantity: transactions.quantity, unitPrice: transactions.unitPrice, totalPrice: transactions.totalPrice,
    documentType: transactions.documentType, documentRef: transactions.documentRef, reversalOfId: transactions.reversalOfId, isDeleted: transactions.isDeleted,
    itemId: transactions.itemId, location: transactions.location, notes: transactions.notes, documentId: transactions.documentId, ownType: documents.type, projectId: documents.projectId, returnOf: documents.returnOfDocumentId,
  }).from(transactions)
    .leftJoin(documents, eq(documents.id, transactions.documentId))
    .where(eq(transactions.itemId, itemId))
    .orderBy(asc(transactions.id));
  const allocations = await tx.select({ id: projectBomAllocations.id, projectId: projectBomAllocations.projectId, sourceTransactionId: projectBomAllocations.sourceTransactionId })
    .from(projectBomAllocations).where(eq(projectBomAllocations.itemId, itemId));
  const costs = new Map([...await receiptCosts(tx, itemId, rows), ...(rows.some(isOpeningKardexRow) ? await openingCosts(tx, itemId) : [])]);
  return { sources: rows.map(row => ({ ...row, cost: costs.get(row.id) })), allocations };
}

export async function loadPriceFlowRows(tx: DbExecutor, itemId: number): Promise<PriceFlowRow[]> {
  const { sources, allocations } = await loadSources(tx, itemId);
  return withPriceUses(sources, allocations);
}

/** How much of what this receipt brought in at a price is still among the goods of the item in stock. The caller holds the lock of the item. */
export async function loadReceiptGoodsHeld(tx: DbExecutor, itemId: number, receiptId: number): Promise<FinancialDecimal> {
  const { sources, allocations } = await loadSources(tx, itemId);
  return receiptGoodsHeldNow(withPriceUses(sources, allocations), rowsByDocument(sources, 'in').get(receiptId) ?? []);
}
