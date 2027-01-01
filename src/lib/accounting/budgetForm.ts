import { fin } from '../financialDecimal.js';
import { BUDGET_MONTHS, averageAmount, budgetRowKey, type BudgetCell, type BudgetPast, type BudgetReport, type BudgetRow } from './budget.js';

/** v12: what «نوشتن بودجه» holds while it is filled: twelve texts for each row, an empty one is «بی بودجه» */
export type BudgetDraft = Record<string, string[]>;

/** the rows a budget can be written for: an account out of use stays only while it has a budget */
export const writableBudgetRows = (report: Pick<BudgetReport, 'rows'>): BudgetRow[] =>
  report.rows.filter(row => row.active || row.budget.some(amount => amount !== null));

export const budgetDraftOf = (rows: readonly BudgetRow[]): BudgetDraft =>
  Object.fromEntries(rows.map(row => [budgetRowKey(row), row.budget.map(amount => amount ?? '')]));

/** the months whose amount is not the saved one any more */
export function changedBudgetCells(rows: readonly BudgetRow[], draft: BudgetDraft): BudgetCell[] {
  return rows.flatMap(row => Array.from({ length: BUDGET_MONTHS }, (_, index): BudgetCell | null => {
    const saved = row.budget[index];
    const text = draft[budgetRowKey(row)]?.[index] ?? '';
    const amount = text === '' ? null : text;
    const same = saved === null || amount === null ? saved === amount : fin(saved).equals(amount);
    return same ? null : { kind: row.kind, accountId: row.accountId, month: index + 1, amount };
  }).filter(cell => cell !== null));
}

/** the average of the chosen past months in every empty month of the draft; a written amount stays. `filled` counts the amounts. */
export function fillBudgetFromPast(rows: readonly BudgetRow[], draft: BudgetDraft, past: BudgetPast, chosen: readonly number[]): { draft: BudgetDraft; filled: number } {
  const averages = new Map(past.rows.map(row => [budgetRowKey(row), averageAmount(row.actual, chosen)]));
  let filled = 0;
  const next = { ...draft };
  for (const row of rows) {
    const key = budgetRowKey(row);
    const average = averages.get(key);
    if (!average) continue;
    next[key] = draft[key].map(text => {
      if (text !== '') return text;
      filled += 1;
      return average;
    });
  }
  return { draft: next, filled };
}
