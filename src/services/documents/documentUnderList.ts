import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { customers, documents, storefrontOrders, woocommerceOrderLogs } from '../../db/schema.js';
import { underListLine, type UnderListNotice } from '../../lib/invoices/underListPrice.js';
import { takesDiscountPercent } from '../../lib/transactions/discountPercent.js';
import { normalizeCurrency } from '../../lib/transactions/stockUnitPrice.js';
import { normalizeDateToDbTimestamp } from '../../utils.js';
import { lowestListPrices } from '../items/lowestListPrice.js';
import { readSalesInvoice } from './salesCorrection/salesCorrectionState.js';

/**
 * v12 evaluation: the lines of a recorded sales invoice or proforma that are under the list price of its own day, at their price
 * now (after «اصلاح قیمت فروش»). Nothing for another document, and nothing for an order of the site, whose price nobody here wrote.
 */
export async function documentUnderList(db: DbExecutor, documentId: number): Promise<UnderListNotice> {
  const [doc] = await db.select({
    type: documents.type, date: documents.date, currency: documents.currency, customerPercent: customers.discountPercent,
    wooOrder: woocommerceOrderLogs.id, siteOrder: storefrontOrders.id,
  }).from(documents)
    .leftJoin(customers, eq(customers.id, documents.partyId))
    .leftJoin(woocommerceOrderLogs, eq(woocommerceOrderLogs.erpDocumentId, documents.id))
    .leftJoin(storefrontOrders, eq(storefrontOrders.documentId, documents.id))
    .where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0))).limit(1);
  const customerPercent = doc?.customerPercent ?? null;
  if (!doc || !takesDiscountPercent(doc.type) || doc.wooOrder || doc.siteOrder) return { lines: [], customerPercent };
  const currency = normalizeCurrency(doc.currency);
  const { lines } = await readSalesInvoice(db, documentId);
  const lowest = await lowestListPrices(db, [...new Set(lines.map(l => l.itemId))], (normalizeDateToDbTimestamp(doc.date) || doc.date).slice(0, 10), currency);
  return {
    customerPercent,
    lines: lines.flatMap(l => underListLine({ itemName: l.itemName, quantity: l.quantity, ...l.now }, lowest.get(l.itemId), customerPercent, currency) ?? []),
  };
}
