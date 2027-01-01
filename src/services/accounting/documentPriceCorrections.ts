import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { purchaseCorrections, salesCorrections } from '../../db/schema.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';

/**
 * v12: what the corrections of its prices added to (or took from) the amount of each document, in the currency of the
 * document. The lines keep the price they were issued with, so every reader of what a document is owed adds this. Of a
 * purchase, a cost beside the price (`kind` 'cost') is owed to its own party, not on the document. Of a sales invoice (request
 * 9), the amount has the VAT of the difference in it.
 */
export async function fetchPriceCorrections(documentIds: number[], db: DbExecutor): Promise<Map<number, FinancialDecimal>> {
  if (documentIds.length === 0) return new Map();
  const purchases = await db.select({ documentId: purchaseCorrections.documentId, amount: sql<string>`SUM(${purchaseCorrections.amount})::text` })
    .from(purchaseCorrections)
    .where(and(inArray(purchaseCorrections.documentId, documentIds), eq(purchaseCorrections.kind, 'price')))
    .groupBy(purchaseCorrections.documentId);
  const sales = await db.select({ documentId: salesCorrections.documentId, amount: sql<string>`SUM(${salesCorrections.amount})::text` })
    .from(salesCorrections)
    .where(inArray(salesCorrections.documentId, documentIds))
    .groupBy(salesCorrections.documentId);
  // a document is of one side, so no id is in both
  return new Map([...purchases, ...sales].map(row => [Number(row.documentId), fin(row.amount)]));
}
