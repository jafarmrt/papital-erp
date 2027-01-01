import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useBudgetPast } from '../../../hooks/reports/useBudget';
import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import type { BudgetPast } from '../../../lib/accounting/budget';
import { fin } from '../../../lib/financialDecimal';
import { periodLabel } from '../../../lib/reports/reportPeriods';
import { Modal } from '../../common/Modal';
import { ErrorStateView } from '../../common/ErrorStateView';

/**
 * v12: «پر کردن از میانگین ماه‌های گذشته». The past months with their sales and expenses, each with a tick, so a month whose
 * records are not complete yet can be left out of the average.
 */
interface BudgetAverageDialogProps {
  money: ReportMoney;
  onClose: () => void;
  onFill: (past: BudgetPast, chosen: number[]) => void;
}

const sumOf = (past: BudgetPast, kind: 'sales' | 'expense', index: number) =>
  past.rows.filter(row => row.kind === kind).reduce((total, row) => total.add(row.actual[index]), fin(0)).toString();

export function BudgetAverageDialog({ money, onClose, onFill }: BudgetAverageDialogProps) {
  const { data: past, error, refetch } = useBudgetPast();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const chosen = past ? past.months.map((_, index) => index).filter(index => !left.has(past.months[index])) : [];
  const toggle = (month: string) => setLeft(prev => {
    const next = new Set(prev);
    if (!next.delete(month)) next.add(month);
    return next;
  });
  const button = 'px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  return (
    <Modal
      isOpen
      onClose={onClose}
      size="md"
      title="پر کردن از میانگین ماه‌های گذشته"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`${button} border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200`}>انصراف</button>
          <button type="button" disabled={!past || chosen.length === 0} onClick={() => past && onFill(past, chosen)} className={`${button} bg-indigo-600 text-white hover:bg-indigo-700`}>
            پر کردن خانه‌های خالی
          </button>
        </div>
      )}
    >
      {error ? (
        <ErrorStateView compact title="ماه‌های گذشته خوانده نشد" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />
      ) : !past ? (
        <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-indigo-500" /></div>
      ) : past.months.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">در دوازده ماه گذشته فروش، هزینه یا خریدی ثبت نشده است که از آن میانگین گرفته شود.</p>
      ) : (
        <div className="space-y-3 text-sm text-slate-700 dark:text-slate-200">
          <p className="leading-6">
            میانگین ماه‌های تیک‌خورده در خانه‌های خالی هر ردیف نوشته می‌شود و عددی که خودتان نوشته‌اید دست نمی‌خورد. ماهی را که ثبت آن هنوز کامل نیست بردارید.
          </p>
          <ul className="divide-y divide-slate-100 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl">
            {past.months.map((month, index) => (
              <li key={month}>
                <label className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 cursor-pointer">
                  <input type="checkbox" checked={!left.has(month)} onChange={() => toggle(month)} className="w-4 h-4 rounded text-indigo-600" />
                  <span className="font-bold min-w-[6rem]">{periodLabel(month)}</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    فروش {money.format(sumOf(past, 'sales', index))}، هزینه {money.format(sumOf(past, 'expense', index))} {money.label}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-500 dark:text-slate-400">سندهای پیش‌نویس هم شمرده شده‌اند و میانگین‌ها به عددی خوانا گرد می‌شوند.</p>
        </div>
      )}
    </Modal>
  );
}
