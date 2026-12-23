import { fin, FinancialMath, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { ItemMovement, ProjectIssue } from './projectProfitFacts.js';

/**
 * v12: what the production receipts of a project brought into stock, at the purchase prices of today.
 *
 * Products share the cost of their project by the value of their receipts. When a purchase price of the materials was
 * corrected between two receipts, the one before it stands in the Kardex at the old price and the one after it at the new
 * price (or it took the whole difference with the rest of the work in progress), so their values cannot be compared. Here each
 * receipt takes a part of the materials that were there when it was recorded: its value over what they cost as known then. The
 * receipt that completed the plan takes whatever is left. That part of today's cost of the same materials is its value.
 */

const SCALE = 12;
const sum = (values: FinancialDecimal[]): FinancialDecimal => FinancialMath.sum(values);

/** an issue of materials to the project, without the part that was its own goods */
export type MaterialIssue = Pick<ProjectIssue, 'movementId' | 'cost' | 'corrections'>;

/** the value of each receipt row, by its id; the Kardex value itself when no price of the materials was corrected */
export function receiptValues(receipts: readonly ItemMovement[], issues: readonly MaterialIssue[]): Map<number, FinancialDecimal> {
  const values = new Map(receipts.map(row => [row.id, row.value]));
  if (!issues.some(issue => issue.corrections.length > 0)) return values;

  const byDocument = new Map<number | null, ItemMovement[]>();
  for (const row of [...receipts].sort((a, b) => a.id - b.id)) byDocument.set(row.documentId, [...(byDocument.get(row.documentId) ?? []), row]);
  const inOrder = [...byDocument.values()];
  const lastToTakeAll = inOrder.filter(rows => rows[0].receiptPricing?.tookAll).at(-1);
  /** what the receipts so far left of each issue, as a part of one */
  const left = new Map(issues.map(issue => [issue, fin(1)]));
  for (const rows of inOrder) {
    // a receipt from before its pricing was recorded is from before the first correction too
    const at = rows[0].receiptPricing?.at ?? 0;
    const there = issues.filter(issue => issue.movementId === null || issue.movementId < rows[0].id);
    const leftOf = (costOf: (issue: MaterialIssue) => FinancialDecimal) => sum(there.map(issue => costOf(issue).multiply(left.get(issue) ?? fin(0))));
    const now = leftOf(issue => issue.cost);
    const then = leftOf(issue => issue.cost.subtract(sum(issue.corrections.filter(one => one.at > at).map(one => one.amount))));
    const received = sum(rows.map(row => row.value));
    if (!now.isPositive() || !then.isPositive() || !received.isPositive()) continue;
    const takesAll = rows === lastToTakeAll || received.greaterThanOrEqual(then);
    for (const row of rows) values.set(row.id, row.value.multiply(now).divide(rows === lastToTakeAll ? received : then, SCALE));
    for (const issue of there) left.set(issue, takesAll ? fin(0) : (left.get(issue) ?? fin(0)).multiply(fin(1).subtract(received.divide(then, SCALE))));
  }
  return values;
}
