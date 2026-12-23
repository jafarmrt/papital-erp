import type { DbExecutor } from '../../../db/drizzle.js';
import { projectOfUse, type PriceShareUse } from '../../../lib/accounting/priceShare.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { projectShareVariance, type UseShare } from '../../accounting/priceShareVoucher.js';
import type { PriceFlowShare } from '../../inventory/priceDifferenceFlow.js';
import type { CorrectionPlan } from './purchaseCorrectionPlan.js';

/** What the row adds to its use: an incoming row takes its share back out of it */
const signed = (row: PriceFlowShare) => (row.incoming ? row.share.negate() : row.share);

/**
 * v12: a project's share stands on its work in progress or on the production variance, by the state of the project today. Each
 * Kardex row keeps its part on the variance, so that goods that come back later take their share out of the account it is on,
 * whatever became of the project since.
 */
export function varianceByRow(rows: readonly PriceFlowShare[], total: UseShare): Map<PriceFlowShare, FinancialDecimal> {
  const parts = new Map<PriceFlowShare, FinancialDecimal>();
  if (total.variance.isZero()) return parts;
  if (total.variance.equals(total.amount)) return new Map(rows.map(row => [row, row.share]));
  let left = total.variance;
  for (const row of rows) {
    const share = signed(row);
    if (left.isZero() || share.isNegative() !== left.isNegative()) continue;
    const part = share.abs().lessThan(left.abs()) ? share : left;
    parts.set(row, row.incoming ? part.negate() : part);
    left = left.subtract(part);
  }
  return parts;
}

export async function usesOfPlan(tx: DbExecutor, plan: CorrectionPlan): Promise<{ uses: Map<PriceShareUse, UseShare>; variance: Map<PriceFlowShare, FinancialDecimal> }> {
  const uses = new Map<PriceShareUse, UseShare>();
  const variance = new Map<PriceFlowShare, FinancialDecimal>();
  for (const [use, amount] of plan.uses) {
    const projectId = projectOfUse(use);
    const total = { amount, variance: projectId === null ? fin(0) : await projectShareVariance(tx, projectId, amount) };
    uses.set(use, total);
    if (projectId === null) continue;
    for (const [row, part] of varianceByRow(plan.lines.flatMap(l => l.shares).filter(s => s.use === use), total)) variance.set(row, part);
  }
  return { uses, variance };
}
