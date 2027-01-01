import { toPersianDigits } from '../../utils/persianNumber.js';
import { fin } from '../financialDecimal.js';
import type { ReportCell, ReportSheet } from '../reports/reportExport.js';
import { budgetMonthLabel, budgetViewMonths } from './budget.js';
import { COST_CENTER_TITLE, type CostCenterReport } from './costCenters.js';

/** v12: the cost of each centre by month and the sum of them all, for the page, the print and the Excel file */
const MONTHS = budgetViewMonths('year', 12);

export const sumOfMonths = (months: readonly string[]): string => months.reduce((sum, amount) => sum.add(amount), fin(0)).toString();

export const costCenterMonthTotals = (report: CostCenterReport): string[] =>
  MONTHS.map((_, index) => report.centers.reduce((sum, center) => sum.add(center.months[index]), fin(0)).toString());

export function costCenterMeta(report: CostCenterReport): Array<[string, string]> {
  return [
    ['سال', toPersianDigits(String(report.year))],
    ['سندهای پیش‌نویس', report.includeDrafts ? 'شمرده شده (پیش‌نمایش)' : 'شمرده نشده'],
  ];
}

/** in rials: one sheet with the centres, one with the kinds of expense of each */
export function costCenterSheets(report: CostCenterReport): ReportSheet[] {
  const meta: Array<[string, string]> = [...costCenterMeta(report), ['واحد مبلغ‌ها', 'ریال']];
  const monthNames = MONTHS.map(month => budgetMonthLabel(report.year, month));
  const cells = (months: readonly string[]): ReportCell[] => [...months.map(Number), Number(sumOfMonths(months))];
  const title = `هزینهٔ هر مرکز در سال ${toPersianDigits(String(report.year))}`;
  return [
    {
      name: COST_CENTER_TITLE, title, meta, columns: [COST_CENTER_TITLE, ...monthNames, 'جمع سال'],
      rows: [...report.centers.map((center): ReportCell[] => [center.name, ...cells(center.months)]), ['جمع هزینه‌ها', ...cells(costCenterMonthTotals(report))]],
    },
    {
      name: 'ریز هزینه‌ها', title: `${title}، به تفکیک نوع هزینه`, meta, columns: [COST_CENTER_TITLE, 'نوع هزینه', ...monthNames, 'جمع سال'],
      rows: report.centers.flatMap(center => center.kinds.map((kind): ReportCell[] => [center.name, kind.name, ...cells(kind.months)])),
    },
  ];
}
