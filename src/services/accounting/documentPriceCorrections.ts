import { inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { purchaseCorrections } from '../../db/schema.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';

/**
 * v12: what the corrections of its prices added to (or took from) the amount of each purchase document, in the currency of
 * the document. The lines keep the price they were issued with, so every reader of what the supplier is owed adds this.
 */
export async function fetchPriceCorrections(documentIds: number[], db: DbExecutor): Promise<Map<number, FinancialDecimal>> {
  if (documentIds.length === 0) return new Map();
  const rows = await db.select({ documentId: purchaseCorrections.documentId, amount: sql<string>`SUM(${purchaseCorrections.amount})::text` })
    .from(purchaseCorrections)
    .where(inArray(purchaseCorrections.documentId, documentIds))
    .groupBy(purchaseCorrections.documentId);
  return new Map(rows.map(row => [row.documentId, fin(row.amount)]));
}
