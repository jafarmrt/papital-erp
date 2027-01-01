import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import {
  budgetFigures, budgetResult, budgetRowKey, budgetTotal, monthsNotBegun, type BudgetFigures, type BudgetKind, type BudgetReport, type BudgetRow,
} from '../../../lib/accounting/budget';
import { fin } from '../../../lib/financialDecimal';
import { formatPersianNumber } from '../../../utils';
import { ListStateRow } from '../../common/ListState';
import { BUDGET_TONE_CLASS } from './budgetTone';

/**
 * v12: the chosen months added up: «بودجه»، «واقعی» and «نتیجه» of the sales, every kind of expense and their sum. The goods
 * bought for the stock are no expense yet, so they stand in a part of their own below the sum.
 */
const TH = 'px-3 py-2 text-[11px] font-black text-slate-600 dark:text-slate-300 whitespace-nowrap print:px-1.5';
const TD = 'px-3 py-2 text-xs whitespace-nowrap align-top print:px-1.5 print:text-[11px]';
/** «نتیجه» has a column of its own, and on a phone its place is below the name, so the row is read without moving it sideways */
const WIDE = 'hidden sm:table-cell print:table-cell';
const SMALL = 'block text-[11px] font-normal font-sans text-slate-500 dark:text-slate-400';
const COLUMNS = 4;

function Result({ kind, figures, money, notBegun, className }: { kind: BudgetKind; figures: BudgetFigures; money: ReportMoney; notBegun: boolean; className: string }) {
  const result = budgetResult(kind, figures, notBegun);
  return (
    <span className={`font-bold ${BUDGET_TONE_CLASS[result.tone]} ${className}`}>
      {result.tone !== 'none' && result.tone !== 'even' && <span className="font-mono">{money.format(result.difference)} </span>}
      {result.text}
    </span>
  );
}

function FigureCells({ kind, figures, money, notBegun, strong = false }: {
  kind: BudgetKind; figures: BudgetFigures; money: ReportMoney; notBegun: boolean; strong?: boolean;
}) {
  const weight = strong ? 'font-black' : '';
  return (
    <>
      <td className={`${TD} font-mono ${weight}`}>
        {money.format(figures.budget)}
        {figures.missing > 0 && <span className={SMALL}>{formatPersianNumber(figures.missing)} ماه بی بودجه</span>}
      </td>
      <td className={`${TD} font-mono ${weight}`}>{money.format(figures.actual)}</td>
      <td className={`${TD} ${WIDE}`}><Result kind={kind} figures={figures} money={money} notBegun={notBegun} className="" /></td>
    </>
  );
}

interface BudgetCompareTableProps {
  report: BudgetReport;
  rows: BudgetRow[];
  months: number[];
  money: ReportMoney;
}

export function BudgetCompareTable({ report, rows, months, money }: BudgetCompareTableProps) {
  const total = budgetTotal(report.rows, months);
  const notBegun = monthsNotBegun(report, months);
  const sales = rows.filter(row => row.kind === 'sales');
  const expenses = rows.filter(row => row.kind === 'expense');
  const purchases = rows.filter(row => row.kind === 'purchase');
  const under = (kind: BudgetKind, figures: BudgetFigures) => (
    <Result kind={kind} figures={figures} money={money} notBegun={notBegun} className="block text-[11px] sm:hidden print:hidden" />
  );
  const line = (row: BudgetRow) => (
    <tr key={budgetRowKey(row)} className="hover:bg-slate-50/70 dark:hover:bg-slate-700/40">
      <td className={`${TD} whitespace-normal min-w-[8rem] font-bold`}>
        {row.name}
        {under(row.kind, budgetFigures(row, months))}
      </td>
      <FigureCells kind={row.kind} figures={budgetFigures(row, months)} money={money} notBegun={notBegun} />
    </tr>
  );
  return (
    <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-right text-slate-800 dark:text-slate-100" aria-label="بودجه و واقعی">
          <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className={TH}>ردیف</th>
              <th className={TH}>بودجه ({money.label})</th>
              <th className={TH}>واقعی ({money.label})</th>
              <th className={`${TH} ${WIDE}`}>نتیجه ({money.label})</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {sales.map(line)}
            {expenses.length === 0
              ? <ListStateRow colSpan={COLUMNS} read="local" empty="در این سال هنوز هیچ هزینه‌ای ثبت نشده و بودجه‌ای هم نوشته نشده است." />
              : expenses.map(line)}
            <tr className="bg-indigo-50/60 dark:bg-indigo-900/20 border-t-2 border-indigo-200 dark:border-indigo-800">
              <td className={`${TD} whitespace-normal font-black`}>
                جمع هزینه‌ها
                {under('expense', total)}
                {!fin(total.unbudgeted).isZero() && <span className={SMALL}>{money.format(total.unbudgeted)} آن بودجه ندارد</span>}
              </td>
              <FigureCells kind="expense" figures={total} money={money} notBegun={notBegun} strong />
            </tr>
          </tbody>
          {purchases.length > 0 && (
            <tbody className="border-t-8 border-slate-100 dark:border-slate-900">
              {purchases.map(line)}
              <tr>
                <td colSpan={COLUMNS} className="px-3 pb-3 text-[11px] text-slate-500 dark:text-slate-400 whitespace-normal">
                  خرید کالا و مواد به انبار می‌رود و هنوز هزینه نیست، برای همین در جمع بالا نیامده است.
                  {report.unconvertedPurchases > 0 && ` ${formatPersianNumber(report.unconvertedPurchases)} سند خرید ارزی نرخ تبدیل ندارد و در این عدد نیست.`}
                </td>
              </tr>
            </tbody>
          )}
        </table>
      </div>
    </div>
  );
}
