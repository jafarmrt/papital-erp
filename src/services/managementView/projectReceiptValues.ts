import { fin, FinancialMath, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { ItemMovement, ProjectIssue, VoidedReceipt } from './projectProfitFacts.js';

/**
 * v12: what the production receipts of a project brought into stock, at the purchase prices of today.
 *
 * Products share the cost of their project by the value of their receipts. When a purchase price of the materials was
 * corrected between two receipts, the one before it stands in the Kardex at the old price and the one after it at the new
 * price (or it took the whole difference with the rest of the work in progress), so their values cannot be compared. Then the
 * receipts are followed in the order they were recorded, each with the part it took of the materials that were there:
 *
 * - its value over what those materials cost as known then,
 * - all that was left, when it completed the plan,
 * - all that was left, and its own value stays, when it was typed at more than there was: a cost the user knew better.
 *
 * That part of today's cost of the same materials is its value. A voided receipt gives back what it took.
 */

const SCALE = 12;
const sum = (values: FinancialDecimal[]): FinancialDecimal => FinancialMath.sum(values);

/** an issue of materials to the project, without the part that was its own goods */
export type MaterialIssue = Pick<ProjectIssue, 'movementId' | 'cost' | 'corrections'>;

type ReceiptRow = Pick<ItemMovement, 'id' | 'value' | 'documentId' | 'receiptPricing'>;

/** the value of each receipt row, by its id: the Kardex value itself while the corrections changed the materials of all receipts alike */
export function receiptValues(receipts: readonly ReceiptRow[], voided: readonly VoidedReceipt[], issues: readonly MaterialIssue[]): Map<number, FinancialDecimal> {
  const values = new Map(receipts.map(row => [row.id, row.value]));
  if (!issues.some(issue => issue.corrections.length > 0)) return values;

  /** what the receipts so far left of each issue, as a part of one */
  const left = new Map(issues.map(issue => [issue, fin(1)]));
  const documentsOf = <T extends ReceiptRow>(rows: readonly T[]) => {
    const byDocument = new Map<number | null, T[]>();
    for (const row of rows) byDocument.set(row.documentId, [...(byDocument.get(row.documentId) ?? []), row]);
    return [...byDocument.values()];
  };
  /** the materials issued before a receipt, and what `partOf` of each costs today and cost as known when the receipt was recorded */
  const materialsBefore = (rows: readonly ReceiptRow[], partOf: (issue: MaterialIssue) => FinancialDecimal) => {
    // a receipt from before its pricing was recorded is from before the first correction too
    const at = rows[0].receiptPricing?.at ?? 0;
    const there = issues.filter(issue => issue.movementId === null || issue.movementId < rows[0].id);
    return {
      there,
      now: sum(there.map(issue => issue.cost.multiply(partOf(issue)))),
      then: sum(there.map(issue => issue.cost.subtract(sum(issue.corrections.filter(one => one.at > at).map(one => one.amount))).multiply(partOf(issue)))),
    };
  };

  const [live, takenBack] = [documentsOf(receipts), documentsOf(voided)];
  const changes = [...live, ...takenBack].map(rows => materialsBefore(rows, () => fin(1))).filter(({ then }) => then.isPositive()).map(({ now, then }) => now.divide(then, SCALE).round(SCALE / 2));
  if (changes.every(change => change.equals(changes[0]))) return values;

  const take = (rows: readonly ReceiptRow[]): Map<MaterialIssue, FinancialDecimal> => {
    const { there, now, then } = materialsBefore(rows, issue => left.get(issue) ?? fin(0));
    const received = sum(rows.map(row => row.value));
    if (!now.isPositive() || !then.isPositive() || !received.isPositive()) return new Map();
    const tookAll = rows[0].receiptPricing?.tookAll === true;
    const typedAbove = !tookAll && received.subtract(then).round(0).isPositive();
    if (!typedAbove) for (const row of rows) values.set(row.id, row.value.multiply(now).divide(tookAll ? received : then, SCALE));
    const kept = tookAll || !received.lessThan(then) ? fin(0) : fin(1).subtract(received.divide(then, SCALE));
    return new Map(there.map(issue => {
      const before = left.get(issue) ?? fin(0);
      left.set(issue, before.multiply(kept));
      return [issue, before.subtract(before.multiply(kept))];
    }));
  };
  const events = [
    ...live.map(rows => ({ at: rows[0].id, happen: () => { take(rows); } })),
    ...takenBack.flatMap(rows => {
      let taken = new Map<MaterialIssue, FinancialDecimal>();
      return [
        { at: rows[0].id, happen: () => { taken = take(rows); } },
        { at: rows[0].voidedById, happen: () => { for (const [issue, part] of taken) left.set(issue, (left.get(issue) ?? fin(0)).add(part)); } },
      ];
    }),
  ].sort((a, b) => a.at - b.at);
  for (const event of events) event.happen();
  return values;
}
