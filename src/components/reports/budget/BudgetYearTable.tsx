import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import {
  budgetFigures, budgetMonthLabel, budgetResult, budgetRowKey, budgetTotal, budgetViewMonths, monthsNotBegun, type BudgetFigures, type BudgetKind, type BudgetReport, type BudgetRow,
} from '../../../lib/accounting/budget';
import { BUDGET_TONE_CLASS } from './budgetTone';

/** v12: the twelve months side by side, each with its actual amount, coloured against the budget below it */
const TH = 'px-2 py-2 text-[11px] font-black text-slate-600 dark:text-slate-300 whitespace-nowrap';
const NAME = 'sticky right-0 z-10 px-3 py-2 text-xs font-bold text-right min-w-[8rem] max-w-[12rem] whitespace-normal';
const TD = 'px-2 py-2 text-[11px] font-mono whitespace-nowrap align-top print:px-1 print:text-[9px]';

function MonthCell({ kind, figures, money, notBegun }: { kind: BudgetKind; figures: BudgetFigures; money: ReportMoney; notBegun: boolean }) {
  const { tone, text, difference } = budgetResult(kind, figures, notBegun);
  return (
    <td className={TD} title={tone === 'none' || tone === 'even' ? text : `${money.format(difference)} ${money.label} ${text}`}>
      <span className={`block font-bold ${BUDGET_TONE_CLASS[tone]}`}>{money.format(figures.actual)}</span>
      <span className="block text-slate-500 dark:text-slate-400">{money.format(figures.budget)}</span>
      {(tone === 'over' || tone === 'under') && <span className={`block font-sans text-[10px] font-bold ${BUDGET_TONE_CLASS[tone]}`}>{text}</span>}
    </td>
  );
}

export function BudgetYearTable({ report, rows, money }: { report: BudgetReport; rows: BudgetRow[]; money: ReportMoney }) {
  const months = budgetViewMonths('year', 12);
  const columns = [...months.map(month => [month]), months];
  const line = (key: string, name: string, kind: BudgetKind, figuresOf: (of: number[]) => BudgetFigures, strong = false) => (
    <tr key={key} className={strong ? 'bg-indigo-50 dark:bg-slate-900' : 'bg-white dark:bg-slate-800'}>
      <th scope="row" className={`${NAME} ${strong ? 'bg-indigo-50 dark:bg-slate-900' : 'bg-white dark:bg-slate-800'} text-slate-800 dark:text-slate-100`}>{name}</th>
      {columns.map(of => <MonthCell key={of.join()} kind={kind} figures={figuresOf(of)} money={money} notBegun={monthsNotBegun(report, of)} />)}
    </tr>
  );
  const part = (kind: BudgetKind) => rows.filter(row => row.kind === kind).map(row => line(budgetRowKey(row), row.name, kind, of => budgetFigures(row, of)));
  return (
    <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden">
      <p className="px-3 pt-3 text-[11px] text-slate-500 dark:text-slate-400">در هر خانه عدد بالا واقعی و عدد پایین بودجه است، به {money.label}.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-right" aria-label="بودجه و واقعی دوازده ماه">
          <thead className="border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className={`${NAME} bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300`}>ردیف</th>
              {months.map(month => <th key={month} scope="col" className={TH}>{budgetMonthLabel(report.year, month).split(' ')[0]}</th>)}
              <th scope="col" className={TH}>جمع سال</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {part('sales')}
            {part('expense')}
            {line('total', 'جمع هزینه‌ها', 'expense', of => budgetTotal(report.rows, of), true)}
            {part('purchase')}
          </tbody>
        </table>
      </div>
      <p className="px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">خرید کالا و مواد به انبار می‌رود و هنوز هزینه نیست، برای همین در جمع هزینه‌ها نیامده است.</p>
    </div>
  );
}
