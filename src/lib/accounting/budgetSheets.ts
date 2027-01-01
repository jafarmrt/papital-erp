import type { ReportCell, ReportSheet } from '../reports/reportExport.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import {
  BUDGET_TITLE, budgetFigures, budgetMonthLabel, budgetTotal, budgetViewMonths, isSilentBudgetRow, type BudgetFigures, type BudgetReport,
} from './budget.js';

/** v12: the Excel file of the budget, in rials: one sheet with the year's budget, actual and difference, one for each side by month */
const MONTHS = budgetViewMonths('year', 12);
const TOTAL_NAME = 'جمع هزینه‌ها';
const amount = (value: string | null): ReportCell => (value === null ? null : Number(value));

export function budgetMeta(report: BudgetReport): Array<[string, string]> {
  return [
    ['سال', toPersianDigits(String(report.year))],
    ['سندهای پیش‌نویس', report.includeDrafts ? 'شمرده شده (پیش‌نمایش)' : 'شمرده نشده'],
  ];
}

/** every row of the comparison with the sum of the expenses before the goods bought */
function linesOf(report: BudgetReport): Array<{ name: string; figuresOf: (months: readonly number[]) => BudgetFigures }> {
  const rows = report.rows.filter(row => row.kind !== 'expense' || !isSilentBudgetRow(row)).map(row => ({
    kind: row.kind, name: row.name, figuresOf: (months: readonly number[]) => budgetFigures(row, months),
  }));
  const total = { kind: 'expense', name: TOTAL_NAME, figuresOf: (months: readonly number[]) => budgetTotal(report.rows, months) };
  return [...rows.filter(row => row.kind !== 'purchase'), total, ...rows.filter(row => row.kind === 'purchase')];
}

export function budgetSheets(report: BudgetReport): ReportSheet[] {
  const meta: Array<[string, string]> = [...budgetMeta(report), ['واحد مبلغ‌ها', 'ریال']];
  const lines = linesOf(report);
  const monthNames = MONTHS.map(month => budgetMonthLabel(report.year, month));
  const byMonth = (title: string, side: 'budget' | 'actual'): ReportSheet => ({
    name: title, title: `${title} ${toPersianDigits(String(report.year))}`, meta,
    columns: ['ردیف', ...monthNames, 'جمع سال'],
    rows: lines.map(line => [line.name, ...MONTHS.map(month => amount(line.figuresOf([month])[side])), amount(line.figuresOf(MONTHS)[side])]),
  });
  return [
    {
      name: 'بودجه و واقعی', title: `${BUDGET_TITLE} ${toPersianDigits(String(report.year))}`, meta,
      columns: ['ماه', 'ردیف', 'بودجه', 'واقعی', 'واقعی منهای بودجه'],
      rows: MONTHS.flatMap((month, index) => lines.map((line): ReportCell[] => {
        const { budget, actual } = line.figuresOf([month]);
        return [monthNames[index], line.name, amount(budget), amount(actual), budget === null ? null : Number(actual) - Number(budget)];
      })),
    },
    byMonth(BUDGET_TITLE, 'budget'),
    byMonth('واقعی', 'actual'),
  ];
}
