import { inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { purchaseCorrectionShares } from '../../db/schema.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { PriceShareUse } from '../../lib/accounting/priceShare.js';

/**
 * v12: what the corrections of purchase prices added to the cost of one unit of a Kardex row that was recorded before them
 * (`purchase_correction_shares`). The row keeps the cost it was recorded with; goods of it that come back later (a return, a
 * void, a released allocation) come back at the corrected cost, or the stock and the cost of sales would each keep a part of
 * the old price.
 */
export interface CorrectedShare { perUnit: FinancialDecimal; use: PriceShareUse }

export async function correctedSharesPerUnit(tx: DbExecutor, transactionIds: readonly number[]): Promise<Map<number, CorrectedShare>> {
  const shares = new Map<number, CorrectedShare>();
  if (transactionIds.length === 0) return shares;
  // one row may carry several parts of one correction; each correction found the goods of the row that were left on its day
  const rows = await tx.select({
    transactionId: purchaseCorrectionShares.transactionId,
    use: sql<string>`min(${purchaseCorrectionShares.use})`,
    quantity: sql<string>`sum(${purchaseCorrectionShares.quantity})`,
    amount: sql<string>`sum(${purchaseCorrectionShares.amount})`,
  }).from(purchaseCorrectionShares)
    .where(inArray(purchaseCorrectionShares.transactionId, [...new Set(transactionIds)]))
    .groupBy(purchaseCorrectionShares.lineId, purchaseCorrectionShares.transactionId);
  for (const row of rows) {
    const before = shares.get(row.transactionId)?.perUnit ?? fin(0);
    shares.set(row.transactionId, { perUnit: before.add(fin(row.amount).divide(row.quantity, 12)), use: row.use as PriceShareUse });
  }
  return shares;
}

/** What the goods of a Kardex row bring back above (or below) the cost they were recorded with, for that quantity */
export const correctedShareOf = (quantity: DecimalValue, share: CorrectedShare | undefined): FinancialDecimal =>
  (share ? share.perUnit.multiply(quantity).round(4) : fin(0));

/** The unit cost of a Kardex row with what the corrections after it added */
export const withCorrectedShare = (unitPrice: DecimalValue | null | undefined, share: CorrectedShare | undefined): FinancialDecimal =>
  (share ? fin(unitPrice ?? 0).add(share.perUnit).round(4) : fin(unitPrice ?? 0));
