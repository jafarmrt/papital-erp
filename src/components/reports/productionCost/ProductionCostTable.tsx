import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import {
  PRODUCTION_COST_KINDS, PRODUCTION_COST_KIND_LABELS, gapPercentText, isNoAmount, type ProductionCostFigures, type ProductionCostReport,
} from '../../../lib/reports/productionCostReport';
import { gapTone } from './ProductionCostSummary';

/** v12: one row for each month of «هزینهٔ تولید» and the total of them */

const TH = 'px-2 py-2 text-[11px] font-black text-slate-600 dark:text-slate-300 whitespace-nowrap print:whitespace-normal print:px-1';
const TD = 'px-2 py-2 text-xs text-slate-800 dark:text-slate-100 whitespace-nowrap print:px-1 print:text-[10px]';

function Figures({ row, money, bold }: { row: ProductionCostFigures; money: ReportMoney; bold?: boolean }) {
  const cell = `${TD} font-mono ${bold ? 'font-black' : ''}`;
  const amount = (value: string) => (isNoAmount(value) ? '—' : money.format(value));
  return (
    <>
      {PRODUCTION_COST_KINDS.map(kind => <td key={kind} className={cell}>{amount(row[kind])}</td>)}
      <td className={`${cell} font-black bg-slate-50/70 dark:bg-slate-900/40`}>{amount(row.spent)}</td>
      <td className={`${cell} font-black bg-slate-50/70 dark:bg-slate-900/40`}>{amount(row.products)}</td>
      <td className={cell}>{amount(row.wipChange)}</td>
      <td className={`${cell} font-black`}><span className={gapTone(row.gap)}>{amount(row.gap)}</span></td>
      <td className={cell}>{gapPercentText(row.gapPercent)}</td>
    </>
  );
}

export function ProductionCostTable({ report, money }: { report: ProductionCostReport; money: ReportMoney }) {
  return (
    <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden">
      <p className="px-4 pt-3 text-[11px] text-slate-500 dark:text-slate-400">مبلغ‌ها به {money.label} است.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-right" aria-label="هزینهٔ تولید ماه به ماه">
          <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className={TH}>ماه</th>
              {PRODUCTION_COST_KINDS.map(kind => <th key={kind} className={TH}>{PRODUCTION_COST_KIND_LABELS[kind]}</th>)}
              <th className={TH}>جمع هزینه</th>
              <th className={TH}>بهای محصول</th>
              <th className={TH}>تغییر ماندهٔ پروژه‌ها</th>
              <th className={TH}>فاصله</th>
              <th className={TH} title="فاصله به بهای محصول">فاصله (٪)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {report.months.map(month => (
              <tr key={month.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-700/40">
                <td className={`${TD} font-bold`}>{month.label}</td>
                <Figures row={month} money={money} />
              </tr>
            ))}
          </tbody>
          <tfoot className="print:table-row-group bg-indigo-50/60 dark:bg-indigo-900/20 border-t-2 border-indigo-200 dark:border-indigo-800">
            <tr>
              <td className={`${TD} font-black`}>جمع</td>
              <Figures row={report.totals} money={money} bold />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
