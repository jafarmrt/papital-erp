import { Fragment, useState } from 'react';
import { ChevronDown, ChevronLeft } from 'lucide-react';
import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { budgetMonthLabel, budgetViewMonths } from '../../../lib/accounting/budget';
import { costCenterMonthTotals, sumOfMonths } from '../../../lib/accounting/costCenterSheets';
import { COST_CENTER_TITLE, type CostCenterReport } from '../../../lib/accounting/costCenters';
import { fin } from '../../../lib/financialDecimal';
import type { CostCenterFigure } from './CostCenterRowsDialog';

/** v12: the centres in rows and the months in columns; a centre opens to its kinds of expense, a figure to its voucher rows */
const MONTHS = budgetViewMonths('year', 12);
const TH = 'px-2 py-2 text-[11px] font-black text-slate-600 dark:text-slate-300 whitespace-nowrap';
const NAME = 'sticky right-0 z-10 px-3 py-2 text-xs text-right min-w-[8rem] max-w-[13rem] whitespace-normal';
const TD = 'px-2 py-2 text-[11px] font-mono whitespace-nowrap print:px-1 print:text-[9px]';
const LINK = 'hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline cursor-pointer';

interface CostCenterTableProps {
  report: CostCenterReport;
  money: ReportMoney;
  /** opens the voucher rows of a figure, for a reader of the ledger */
  onFigure?: (figure: CostCenterFigure) => void;
}

export function CostCenterTable({ report, money, onFigure }: CostCenterTableProps) {
  const [opened, setOpened] = useState<ReadonlySet<number | null>>(new Set());
  const toggle = (id: number | null) => setOpened(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const cells = (months: readonly string[], of?: Omit<CostCenterFigure, 'month'>) => [...months, sumOfMonths(months)].map((amount, index) => {
    const text = money.format(amount);
    const month = index < MONTHS.length ? MONTHS[index] : null;
    return (
      <td key={index} className={`${TD} ${month === null ? 'font-black' : ''}`}>
        {of && onFigure && !fin(amount).isZero()
          ? <button type="button" aria-label={`ردیف‌های سند ${of.centerName}${of.accountName ? `، ${of.accountName}` : ''}، ${month === null ? 'همهٔ سال' : budgetMonthLabel(report.year, month)}`} onClick={() => onFigure({ ...of, month })} className={LINK}>{text}</button>
          : text}
      </td>
    );
  });
  return (
    <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden">
      <p className="px-3 pt-3 text-[11px] text-slate-500 dark:text-slate-400">مبلغ‌ها به {money.label} است.{onFigure && ' با زدن هر عدد، ردیف‌های سند آن باز می‌شود.'}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-right" aria-label="هزینهٔ هر مرکز در هر ماه">
          <thead className="border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th scope="col" className={`${NAME} font-black bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300`}>{COST_CENTER_TITLE}</th>
              {MONTHS.map(month => <th key={month} scope="col" className={TH}>{budgetMonthLabel(report.year, month).split(' ')[0]}</th>)}
              <th scope="col" className={TH}>جمع سال</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700 text-slate-800 dark:text-slate-100">
            {report.centers.map(center => {
              const isOpen = opened.has(center.id);
              const Arrow = isOpen ? ChevronDown : ChevronLeft;
              return (
                <Fragment key={center.id ?? 'general'}>
                  <tr>
                    <th scope="row" className={`${NAME} font-bold bg-white dark:bg-slate-800`}>
                      {center.kinds.length > 0 ? (
                        <button type="button" aria-expanded={isOpen} onClick={() => toggle(center.id)} className="flex items-center gap-1 text-right cursor-pointer">
                          <Arrow className="w-3.5 h-3.5 shrink-0 text-slate-400 print:hidden" aria-hidden="true" />{center.name}
                        </button>
                      ) : <span className="pr-[1.125rem]">{center.name}</span>}
                      {!center.isActive && <span className="block pr-[1.125rem] text-[10px] font-normal text-slate-500">کنار گذاشته شده</span>}
                    </th>
                    {cells(center.months, { centerId: center.id, centerName: center.name, accountId: null })}
                  </tr>
                  {isOpen && center.kinds.map(kind => (
                    <tr key={kind.accountId} className="bg-slate-50 dark:bg-slate-900/40 text-slate-600 dark:text-slate-300">
                      <th scope="row" className={`${NAME} pr-7 font-normal bg-slate-50 dark:bg-slate-900`}>{kind.name}</th>
                      {cells(kind.months, { centerId: center.id, centerName: center.name, accountId: kind.accountId, accountName: kind.name })}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
            <tr className="bg-indigo-50 dark:bg-slate-900 font-bold">
              <th scope="row" className={`${NAME} font-black bg-indigo-50 dark:bg-slate-900`}>جمع هزینه‌ها</th>
              {cells(costCenterMonthTotals(report))}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
