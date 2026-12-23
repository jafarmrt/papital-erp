import { eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { purchaseCorrectionShares, transactions } from '../../db/schema.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { PriceShareUse } from '../../lib/accounting/priceShare.js';

/**
 * v12: what the corrections of purchase prices added to the cost of a Kardex row that was recorded before them
 * (`purchase_correction_shares`), for its whole quantity. The row keeps the cost it was recorded with; goods of it that come
 * back later (a return, a void, a released allocation) come back at the corrected cost, or the stock and the cost of sales
 * would each keep a part of the old price.
 */
export interface CorrectedShare {
  use: PriceShareUse;
  /** the quantity of the row */
  quantity: FinancialDecimal;
  amount: FinancialDecimal;
  /** the part of `amount` that a project's production variance took, not its work in progress */
  variance: FinancialDecimal;
}

export async function correctedShares(tx: DbExecutor, transactionIds: readonly number[]): Promise<Map<number, CorrectedShare>> {
  if (transactionIds.length === 0) return new Map();
  const rows = await tx.select({
    transactionId: purchaseCorrectionShares.transactionId,
    quantity: transactions.quantity,
    use: sql<string>`min(${purchaseCorrectionShares.use})`,
    amount: sql<string>`sum(${purchaseCorrectionShares.amount})::text`,
    variance: sql<string>`sum(${purchaseCorrectionShares.variance})::text`,
  }).from(purchaseCorrectionShares)
    .innerJoin(transactions, eq(transactions.id, purchaseCorrectionShares.transactionId))
    .where(inArray(purchaseCorrectionShares.transactionId, [...new Set(transactionIds)]))
    .groupBy(purchaseCorrectionShares.transactionId, transactions.quantity);
  return new Map(rows.map(row => [row.transactionId, { use: row.use as PriceShareUse, quantity: fin(row.quantity), amount: fin(row.amount), variance: fin(row.variance) }]));
}

/** The unit cost of a Kardex row with what the corrections after it added */
export const withCorrectedShare = (unitPrice: DecimalValue | null | undefined, share: CorrectedShare | undefined): FinancialDecimal =>
  (share ? fin(unitPrice ?? 0).add(share.amount.divide(share.quantity, 12)).round(4) : fin(unitPrice ?? 0));
