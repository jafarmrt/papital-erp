import { formatPersianNumber } from '../../utils/persianNumber.js';
import { isDraftPreview, type UncountedDrafts } from '../accounting/uncountedDrafts.js';
import { fin } from '../financialDecimal.js';
import { rangeMeta, reportFileName, type ReportCell, type ReportSheet } from './reportExport.js';
import type { ReportRange } from './reportPeriods.js';

/**
 * v12: the contract of «هزینهٔ تولید در برابر بهای محصول», shared by the server (`GET /reports/production-cost`) and its tab of
 * «گزارش‌های مدیریتی».
 *
 * A product enters the stock at a cost that is assumed beforehand (the average cost, or a typed one), and nothing showed how
 * far that is from what the workshop spent. For every month the report has, from the general ledger:
 *
 * - `spent`: the materials that left the stock for production, the piecework, the salaries, the waste and the other costs
 *   booked on the production accounts.
 * - `products`: the cost at which the products entered the stock.
 * - `wipChange`: what stayed in, or came out of, the work in progress of the projects.
 * - `gap` = `spent` − `products` − `wipChange`: what was spent and reached the cost of no product. Below zero, the products
 *   were given more cost than was spent.
 */

export const PRODUCTION_COST_TITLE = 'هزینهٔ تولید در برابر بهای محصول';

export interface ProductionCostParams extends ReportRange {
  includeDrafts: boolean;
}

/** what a cost row of the production accounts came from */
export const PRODUCTION_COST_KINDS = ['materials', 'wages', 'salaries', 'waste', 'other'] as const;
export type ProductionCostKind = typeof PRODUCTION_COST_KINDS[number];
export const PRODUCTION_COST_KIND_LABELS: Record<ProductionCostKind, string> = {
  materials: 'مواد مصرفی',
  wages: 'کارمزد',
  salaries: 'حقوق ثابت',
  waste: 'ضایعات',
  other: 'هزینه‌های دیگر کارگاه',
};

/** rial amounts as decimal text */
export type ProductionCostFigures = Record<ProductionCostKind, string> & {
  spent: string;
  products: string;
  wipChange: string;
  gap: string;
  /** `gap` ÷ `products`, one decimal; null when no product entered the stock */
  gapPercent: number | null;
  /** piecework logged on these days that no payslip holds yet, so `wages` lacks it; a total without names */
  unissuedWork: string;
};

export interface ProductionCostMonth extends ProductionCostFigures {
  key: string;
  label: string;
}

export interface ProductionCostAccount {
  code: string;
  name: string;
  amount: string;
}

export interface ProductionCostReport {
  range: ReportRange;
  /** every month of the range, also one without a row */
  months: ProductionCostMonth[];
  totals: ProductionCostFigures;
  /** the accounts behind `totals.other`, largest first */
  otherAccounts: ProductionCostAccount[];
  /** expense accounts outside the production ones, which no figure above holds: rent, electricity, employer insurance, eidi … */
  outsideAccounts: ProductionCostAccount[];
  drafts: UncountedDrafts;
}

export function productionCostSearch(params: ProductionCostParams): string {
  return new URLSearchParams({ from: params.from, to: params.to, ...(params.includeDrafts ? { includeDrafts: 'true' } : {}) }).toString();
}

export const isNoAmount = (value: string): boolean => fin(value).isZero();

/** nothing was spent and nothing was made in the whole range */
export function isEmptyProductionCost({ totals }: ProductionCostReport): boolean {
  return [totals.products, totals.wipChange, totals.unissuedWork, ...PRODUCTION_COST_KINDS.map(kind => totals[kind])].every(isNoAmount);
}

export function gapPercentText(percent: number | null): string {
  return percent === null ? '—' : `${formatPersianNumber(percent, 1)}٪`;
}

export function productionCostMeta(report: ProductionCostReport): Array<[string, string]> {
  return [
    rangeMeta(report.range),
    ['سندها', isDraftPreview(report.drafts) ? 'پیش‌نمایش، با سندهای پیش‌نویس' : 'تأییدشده و دائم'],
  ];
}

const cell = (value: string): number => Number(value);

const figureCells = (row: ProductionCostFigures): ReportCell[] => [
  ...PRODUCTION_COST_KINDS.map(kind => cell(row[kind])),
  cell(row.spent), cell(row.products), cell(row.wipChange), cell(row.gap), row.gapPercent, cell(row.unissuedWork),
];

const accountRows = (title: string, rows: ProductionCostAccount[]): ReportCell[][] => rows.map(row => [title, row.code, row.name, cell(row.amount)]);

/** the Excel sheets: the months, and the accounts behind and outside them */
export function productionCostSheets(report: ProductionCostReport): ReportSheet[] {
  const { drafts } = report;
  const meta: Array<[string, string]> = [
    ...productionCostMeta(report),
    ...(drafts.count > 0 && !drafts.counted ? [['سند پیش‌نویسِ شمرده‌نشده', formatPersianNumber(drafts.count)] as [string, string]] : []),
  ];
  const months: ReportSheet = {
    name: 'ماه به ماه',
    title: PRODUCTION_COST_TITLE,
    meta,
    columns: [
      'ماه', ...PRODUCTION_COST_KINDS.map(kind => `${PRODUCTION_COST_KIND_LABELS[kind]} (ریال)`),
      'جمع هزینه (ریال)', 'بهای محصول واردشده به انبار (ریال)', 'تغییر ماندهٔ پروژه‌ها (ریال)', 'فاصله (ریال)', 'فاصله به بهای محصول (٪)',
      'کارمزد بی فیش (ریال)',
    ],
    rows: report.months.map(month => [month.label, ...figureCells(month)]),
    totals: ['جمع', ...figureCells(report.totals)],
  };
  const accounts = [
    ...accountRows(PRODUCTION_COST_KIND_LABELS.other, report.otherAccounts),
    ...accountRows('بیرون از این حساب', report.outsideAccounts),
  ];
  if (accounts.length === 0) return [months];
  return [months, {
    name: 'سرفصل‌ها',
    title: `${PRODUCTION_COST_TITLE}: سرفصل هزینه‌ها`,
    meta,
    columns: ['بخش', 'کد حساب', 'نام حساب', 'مبلغ (ریال)'],
    rows: accounts,
  }];
}

export function productionCostFileName(report: Pick<ProductionCostReport, 'range'>): string {
  return reportFileName(PRODUCTION_COST_TITLE, report.range);
}
