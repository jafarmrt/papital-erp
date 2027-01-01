import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { documentItems, documents, items, salesCorrectionLines, salesCorrections } from '../../../db/schema.js';
import { invoiceReturnTerms, RETURN_UNIT_PRICE_SCALE, type ReturnItemTerms } from '../../../lib/documents/returnUnitPrice.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { writtenAmounts, type WrittenLine } from '../writtenUnitPrice.js';

/** v12 request 9: the lines of a sales invoice as they were issued, and as its corrections so far left them */
export interface SalesPrice { unitPrice: FinancialDecimal; discount: FinancialDecimal }

export interface SalesLineState {
  id: number;
  itemId: number;
  itemCode: string;
  itemName: string;
  unit: string;
  quantity: FinancialDecimal;
  /** what was written, for a line in the second unit of the item; every price here is of the main one */
  entered: WrittenLine['entered'];
  /** the percent the discount was made from when the invoice was written */
  discountPercent: number | null;
  issued: SalesPrice;
  /** of the last correction */
  now: SalesPrice;
  /** what the line is worth in the books: as issued, and what every correction added */
  gross: FinancialDecimal;
  discount: FinancialDecimal;
}

/** What came back of an item on final returns, and what the customer was credited for it (before VAT) */
export interface ReturnedGoods { quantity: FinancialDecimal; net: FinancialDecimal }

export interface SalesInvoiceState {
  lines: SalesLineState[];
  returned: Map<number, ReturnedGoods>;
  /** what the corrections added to the VAT and to the whole amount */
  vatCorrected: FinancialDecimal;
  corrections: Array<typeof salesCorrections.$inferSelect>;
}

export const lineNet = (line: SalesLineState): FinancialDecimal => line.gross.subtract(line.discount);
export const priceNet = (quantity: FinancialDecimal, price: SalesPrice): FinancialDecimal => quantity.multiply(price.unitPrice).subtract(price.discount);
export const sumOf = (values: readonly FinancialDecimal[]): FinancialDecimal => values.reduce((sum, value) => sum.add(value), fin(0));
/** What four-decimal unit prices of returns can miss the net of these goods by */
export const pricedWithin = (quantity: FinancialDecimal): FinancialDecimal => quantity.add(1).multiply('0.0001');

/** The final returns of an invoice; `exceptReturnId` is the return being checked itself */
export async function returnedGoods(tx: DbExecutor, invoiceId: number, exceptReturnId?: number | null): Promise<Map<number, ReturnedGoods>> {
  const rows = await tx.select({ itemId: documentItems.itemId, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount })
    .from(documentItems)
    .innerJoin(documents, eq(documents.id, documentItems.documentId))
    .where(and(
      eq(documents.returnOfDocumentId, invoiceId), eq(documents.type, 'return'), eq(documents.status, 'final'), eq(documents.isDeleted, 0), eq(documentItems.isDeleted, 0),
      exceptReturnId ? ne(documents.id, exceptReturnId) : undefined,
    ));
  const returned = new Map<number, ReturnedGoods>();
  for (const row of rows) {
    const before = returned.get(row.itemId) ?? { quantity: fin(0), net: fin(0) };
    returned.set(row.itemId, {
      quantity: before.quantity.add(row.quantity),
      net: before.net.add(fin(row.quantity).multiply(row.unitPrice ?? 0).subtract(row.discount ?? 0)),
    });
  }
  return returned;
}

export async function readSalesInvoice(tx: DbExecutor, invoiceId: number): Promise<SalesInvoiceState> {
  const rows = await tx.select({
    id: documentItems.id, itemId: documentItems.itemId, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount,
    itemName: items.name, itemCode: items.code, unit: items.unit,
    enteredQuantity: documentItems.enteredQuantity, enteredUnit: documentItems.enteredUnit, discountPercent: documentItems.discountPercent,
  }).from(documentItems)
    .innerJoin(items, eq(items.id, documentItems.itemId))
    .where(and(eq(documentItems.documentId, invoiceId), eq(documentItems.isDeleted, 0)))
    .orderBy(asc(documentItems.id));
  const corrections = await tx.select().from(salesCorrections).where(eq(salesCorrections.documentId, invoiceId)).orderBy(asc(salesCorrections.id));
  const corrected = corrections.length === 0 ? [] : await tx.select().from(salesCorrectionLines)
    .where(inArray(salesCorrectionLines.correctionId, corrections.map(c => c.id))).orderBy(asc(salesCorrectionLines.id));
  const lines = rows.map((row): SalesLineState => {
    const own = corrected.filter(c => c.documentItemId === row.id);
    const last = own.at(-1);
    const quantity = fin(row.quantity);
    const issued = { unitPrice: fin(row.unitPrice ?? 0), discount: fin(row.discount ?? 0) };
    return {
      id: row.id, itemId: row.itemId, itemCode: row.itemCode, itemName: row.itemName, unit: row.unit ?? '', quantity, issued, entered: writtenAmounts(row), discountPercent: row.discountPercent,
      now: last ? { unitPrice: fin(last.newUnitPrice), discount: fin(last.newDiscount) } : issued,
      // to the four decimals of every stored amount, so that a price put back leaves nothing
      gross: quantity.multiply(issued.unitPrice).round(4).add(sumOf(own.map(c => fin(c.grossAmount)))),
      discount: issued.discount.add(sumOf(own.map(c => fin(c.discountAmount)))),
    };
  });
  return { lines, corrections, returned: await returnedGoods(tx, invoiceId), vatCorrected: sumOf(corrections.map(c => fin(c.vatAmount))) };
}

/**
 * What a return of each item is credited by. Of an invoice without a correction, its own net price (`invoiceReturnTerms`). Of a
 * corrected one, the price of the last correction, and never more than what is left of the item in the books: where a return
 * took another price within its four decimals, the goods still out are worth their average.
 */
export function salesReturnTerms({ lines, returned, corrections }: Pick<SalesInvoiceState, 'lines' | 'returned' | 'corrections'>): Map<number, ReturnItemTerms> {
  const issued = invoiceReturnTerms(lines.map(l => ({ itemId: l.itemId, quantity: l.quantity, unitPrice: l.issued.unitPrice, discount: l.issued.discount })));
  if (corrections.length === 0) return issued;
  const terms = new Map<number, ReturnItemTerms>();
  for (const [itemId, { quantity }] of issued) {
    const own = lines.filter(l => l.itemId === itemId);
    const net = sumOf(own.map(lineNet)).round(RETURN_UNIT_PRICE_SCALE);
    const back = returned.get(itemId) ?? { quantity: fin(0), net: fin(0) };
    const left = { quantity: quantity.subtract(back.quantity), net: net.subtract(back.net) };
    let netUnitPrice = sumOf(own.map(l => priceNet(l.quantity, l.now))).divide(quantity, RETURN_UNIT_PRICE_SCALE);
    if (left.quantity.isPositive() && left.net.subtract(netUnitPrice.multiply(left.quantity)).abs().greaterThan(pricedWithin(quantity))) {
      netUnitPrice = left.net.isNegative() ? fin(0) : left.net.divide(left.quantity, RETURN_UNIT_PRICE_SCALE);
    }
    terms.set(itemId, { quantity, net, netUnitPrice });
  }
  return terms;
}
