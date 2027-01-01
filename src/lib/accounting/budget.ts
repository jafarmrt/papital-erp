import { fin, type FinancialDecimal } from '../financialDecimal.js';
import { periodLabel } from '../reports/reportPeriods.js';
import type { UncountedDrafts } from './uncountedDrafts.js';

/**
 * v12: the monthly budget of a Jalali year beside the actual figures («گزارش‌های مدیریتی»، «بودجه»), shared by the server and
 * the browser. A budget is compared and coloured only: going over it never stops a payment or a voucher.
 *
 * Rows: the sales (one row), every kind of expense of the chart of accounts, and the goods bought for the stock, which is no
 * expense yet and stands below the total of the expenses. Every amount is in rials, as decimal text.
 */

export const BUDGET_FIRST_YEAR = 1405;
/** the first year a budget is meant for (owner decision); a year before it opens too, to look at its actual figures */
export const BUDGET_START_YEAR = 1406;
export const BUDGET_MONTHS = 12;
/** how many past months the averages read at most */
export const BUDGET_PAST_MONTHS = 12;
export const BUDGET_TITLE = 'بودجه';

export type BudgetKind = 'sales' | 'expense' | 'purchase';

export interface BudgetRow {
  kind: BudgetKind;
  /** the subsidiary account of an expense row */
  accountId: number | null;
  code: string;
  name: string;
  /** the account takes new vouchers */
  active: boolean;
  /** twelve months; null = no budget was written */
  budget: Array<string | null>;
  /** twelve months */
  actual: string[];
}

export interface BudgetReport {
  year: number;
  /** of the whole budget of the year; 0 while nothing is saved for it */
  version: number;
  updatedAt: string | null;
  updatedByName: string;
  /** the month today is in, 1 to 12; 0 before the year begins and 13 after its end */
  currentMonth: number;
  includeDrafts: boolean;
  /** the draft vouchers of the year, counted or left out */
  drafts: UncountedDrafts;
  /** foreign purchases without a rate, which no rial figure can hold */
  unconvertedPurchases: number;
  rows: BudgetRow[];
}

/** the past months «پر کردن از میانگین ماه‌های گذشته» can read, with their drafts */
export interface BudgetPast {
  /** whole past months with a sale, an expense or a purchase («1405/03»), oldest first */
  months: string[];
  /** one amount for each of `months` */
  rows: Array<Pick<BudgetRow, 'kind' | 'accountId' | 'actual'>>;
}

/** one changed month of a row, as it is saved */
export interface BudgetCell {
  kind: BudgetKind;
  accountId: number | null;
  month: number;
  amount: string | null;
}

export const budgetRowKey = (row: Pick<BudgetRow, 'kind' | 'accountId'>): string => `${row.kind}:${row.accountId ?? ''}`;

export const budgetMonthLabel = (year: number, month: number): string => periodLabel(`${year}/${String(month).padStart(2, '0')}`);

/** the years of the picker: from the first one to the next, and never without the year the budget starts */
export function budgetYears(currentYear: number): number[] {
  const last = Math.max(currentYear + 1, BUDGET_START_YEAR);
  return Array.from({ length: last - BUDGET_FIRST_YEAR + 1 }, (_, index) => BUDGET_FIRST_YEAR + index);
}

/** an amount with its first three digits kept, so an average reads as a figure a person would write */
export function readableAmount(value: string): string {
  const whole = fin(value).round(0);
  const digits = whole.abs().toString().length;
  if (digits <= 3) return whole.toString();
  const step = fin(`1${'0'.repeat(digits - 3)}`);
  return whole.divide(step, 0).multiply(step).toString();
}

/** «یک ماه»، «از ابتدای سال» up to a month, or the twelve months side by side */
export type BudgetView = 'month' | 'to_month' | 'year';
export const BUDGET_VIEWS: readonly BudgetView[] = ['month', 'to_month', 'year'];
export const BUDGET_VIEW_LABELS: Record<BudgetView, string> = { month: 'یک ماه', to_month: 'از ابتدای سال', year: 'دوازده ماه' };

/** the months (1 to 12) a view adds up */
export function budgetViewMonths(view: BudgetView, month: number): number[] {
  if (view === 'month') return [month];
  return Array.from({ length: view === 'year' ? BUDGET_MONTHS : month }, (_, index) => index + 1);
}

export interface BudgetFigures {
  /** null = no budget in any of the months */
  budget: string | null;
  actual: string;
  /** how many of the months have no budget while another one has */
  missing: number;
}

/** what the chosen months of a row add up to */
export function budgetFigures(row: Pick<BudgetRow, 'budget' | 'actual'>, months: readonly number[]): BudgetFigures {
  let budget: FinancialDecimal | null = null;
  let actual = fin(0);
  let missing = 0;
  for (const month of months) {
    const planned = row.budget[month - 1];
    if (planned === null || planned === undefined) missing += 1;
    else budget = (budget ?? fin(0)).add(planned);
    actual = actual.add(row.actual[month - 1] ?? 0);
  }
  return { budget: budget ? budget.toString() : null, actual: actual.toString(), missing: budget ? missing : 0 };
}

export interface BudgetTotal extends BudgetFigures {
  /** the actual amount of the rows with no budget, which `actual` holds too */
  unbudgeted: string;
}

/** «جمع هزینه‌ها» of the chosen months */
export function budgetTotal(rows: readonly BudgetRow[], months: readonly number[]): BudgetTotal {
  let budget: FinancialDecimal | null = null;
  let actual = fin(0);
  let unbudgeted = fin(0);
  for (const row of rows) {
    if (row.kind !== 'expense') continue;
    for (const month of months) {
      const spent = row.actual[month - 1] ?? 0;
      const planned = row.budget[month - 1];
      actual = actual.add(spent);
      if (planned === null || planned === undefined) unbudgeted = unbudgeted.add(spent);
      else budget = (budget ?? fin(0)).add(planned);
    }
  }
  return { budget: budget ? budget.toString() : null, actual: actual.toString(), missing: 0, unbudgeted: budget ? unbudgeted.toString() : '0' };
}

export type BudgetTone = 'good' | 'over' | 'under' | 'even' | 'none';

export interface BudgetResult {
  tone: BudgetTone;
  /** the distance between the two, never negative */
  difference: string;
  /** what follows the amount («بیشتر»، «مانده»), or the whole text when there is no amount */
  text: string;
}

/**
 * «نتیجه»: an expense above its budget is over, below it something is left; sales below the target are short of it. Only the
 * colour and the words say so. `notBegun`: see `monthsNotBegun`.
 */
export function budgetResult(kind: BudgetKind, { budget, actual }: Pick<BudgetFigures, 'budget' | 'actual'>, notBegun = false): BudgetResult {
  // months that have not begun are neither short of a target nor below a budget
  if (notBegun && fin(actual).isZero()) return { tone: 'none', difference: '0', text: '' };
  if (budget === null) return { tone: 'none', difference: '0', text: fin(actual).isZero() ? '' : 'بی بودجه' };
  const difference = fin(actual).subtract(budget);
  if (difference.isZero()) return { tone: 'even', difference: '0', text: 'برابر' };
  const distance = difference.abs().toString();
  if (kind === 'sales') {
    return difference.isPositive()
      ? { tone: 'good', difference: distance, text: 'بیشتر از هدف' }
      : { tone: 'under', difference: distance, text: 'کمتر از هدف' };
  }
  return difference.isPositive()
    ? { tone: 'over', difference: distance, text: 'بیشتر' }
    : { tone: 'good', difference: distance, text: 'مانده' };
}

/** none of the months has begun */
export const monthsNotBegun = (report: Pick<BudgetReport, 'currentMonth'>, months: readonly number[]): boolean =>
  months.every(month => month > report.currentMonth);

/** a row with neither a budget nor an actual amount in the year says nothing in the comparison */
export const isSilentBudgetRow = (row: BudgetRow): boolean =>
  row.budget.every(amount => amount === null) && row.actual.every(amount => fin(amount).isZero());

/** the average month of a row over the chosen past months, as a readable figure; null when it is not above zero */
export function averageAmount(actual: readonly string[], chosen: readonly number[]): string | null {
  if (chosen.length === 0) return null;
  const sum = chosen.reduce((total, index) => total.add(actual[index] ?? 0), fin(0));
  if (!sum.isPositive()) return null;
  const average = readableAmount(sum.divide(chosen.length).toString());
  return average === '0' ? null : average;
}
