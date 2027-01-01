import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'react-hot-toast';
import { CalendarRange, Loader2, Save, X } from 'lucide-react';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { useSaveBudget } from '../../../hooks/reports/useBudget';
import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { budgetMonthLabel, budgetRowKey, budgetViewMonths, type BudgetPast, type BudgetReport, type BudgetRow } from '../../../lib/accounting/budget';
import { budgetDraftOf, changedBudgetCells, fillBudgetFromPast, writableBudgetRows } from '../../../lib/accounting/budgetForm';
import { errorMessageOf, formatPersianNumber, toPersianDigits } from '../../../utils';
import { DecimalInput } from '../../common/DecimalInput';
import { RIAL_INPUT_UNIT, RialEquivalent } from '../../common/RialEquivalent';
import { BudgetAverageDialog } from './BudgetAverageDialog';

/** v12: «نوشتن بودجه»: every row by the twelve months. Only the changed months are sent, and an empty one is «بی بودجه». */
interface BudgetEditorProps {
  report: BudgetReport;
  money: ReportMoney;
  onClose: () => void;
}

const MONTHS = budgetViewMonths('year', 12);
const NAME = 'sticky right-0 z-10 px-3 py-2 text-xs text-right min-w-[8rem] max-w-[11rem] whitespace-normal align-top';
const BUTTON = 'flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

export function BudgetEditor({ report, money, onClose }: BudgetEditorProps) {
  const rows = useMemo(() => writableBudgetRows(report), [report]);
  const [draft, setDraft] = useState(() => budgetDraftOf(rows));
  const [averaging, setAveraging] = useState(false);
  const save = useSaveBudget(report.year);
  const close = useAskBeforeClose(onClose, draft);
  const changed = useMemo(() => changedBudgetCells(rows, draft), [rows, draft]);

  const write = (row: BudgetRow, month: number, text: string) => setDraft(prev => {
    const key = budgetRowKey(row);
    return { ...prev, [key]: prev[key].map((old, index) => (index === month - 1 ? text : old)) };
  });
  const repeatFirst = (row: BudgetRow) => setDraft(prev => {
    const key = budgetRowKey(row);
    return { ...prev, [key]: prev[key].map(() => prev[key][0]) };
  });
  const fill = (past: BudgetPast, chosen: number[]) => {
    const result = fillBudgetFromPast(rows, draft, past, chosen);
    setDraft(result.draft);
    setAveraging(false);
    if (result.filled > 0) toast.success(`${formatPersianNumber(result.filled)} خانه پر شد. ببینید و درستشان کنید، بعد ذخیره کنید.`);
    else toast('خانهٔ خالی‌ای نبود که میانگینی برایش باشد.');
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await save.mutateAsync({ version: report.version, cells: changed });
      toast.success(`بودجهٔ ${toPersianDigits(String(report.year))} ذخیره شد.`);
      onClose();
    } catch (err) {
      toast.error(errorMessageOf(err) || 'بودجه ذخیره نشد.');
    }
  };

  const line = (row: BudgetRow) => {
    const texts = draft[budgetRowKey(row)];
    return (
      <tr key={budgetRowKey(row)}>
        <th scope="row" className={`${NAME} bg-white dark:bg-slate-800 font-bold text-slate-800 dark:text-slate-100`}>
          {row.name}
          {texts[0] !== '' && texts.some(text => text !== texts[0]) && (
            <button type="button" onClick={() => repeatFirst(row)} className="block mt-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer">
              همهٔ ماه‌ها مثل فروردین
            </button>
          )}
        </th>
        {MONTHS.map(month => (
          <td key={month} className="px-1 py-2 align-top">
            <DecimalInput
              value={texts[month - 1]}
              onValueChange={text => write(row, month, text)}
              min={0}
              step={1}
              disabled={save.isPending}
              aria-label={`${row.name}، ${budgetMonthLabel(report.year, month)} (${RIAL_INPUT_UNIT})`}
              className="w-32 px-2 py-1.5 text-xs font-mono text-left bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <RialEquivalent value={texts[month - 1]} className="text-[10px]" />
          </td>
        ))}
      </tr>
    );
  };

  return (
    <form onSubmit={event => void submit(event)} className="bg-white dark:bg-slate-800 rounded-2xl border border-indigo-200 dark:border-indigo-800 shadow-sm no-print">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h3 className="text-sm font-black text-slate-900 dark:text-white">نوشتن بودجهٔ {toPersianDigits(String(report.year))}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">مبلغ‌ها به ریال است. خانهٔ خالی یعنی برای آن ماه بودجه‌ای ندارید.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={save.isPending} onClick={() => setAveraging(true)} className={`${BUTTON} border border-indigo-200 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300`}>
            <CalendarRange className="w-4 h-4" aria-hidden="true" />
            پر کردن از میانگین ماه‌های گذشته
          </button>
          <button type="button" disabled={save.isPending} onClick={close} className={`${BUTTON} border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200`}>
            <X className="w-4 h-4" aria-hidden="true" />
            انصراف
          </button>
          <button type="submit" disabled={save.isPending || changed.length === 0} className={`${BUTTON} bg-indigo-600 text-white hover:bg-indigo-700`}>
            {save.isPending ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Save className="w-4 h-4" aria-hidden="true" />}
            ذخیره{changed.length > 0 && ` (${formatPersianNumber(changed.length)} تغییر)`}
          </button>
        </div>
      </div>
      <div className="overflow-x-auto border-t border-slate-200 dark:border-slate-700">
        <table className="text-right" aria-label="نوشتن بودجه">
          <thead>
            <tr>
              <th className={`${NAME} bg-slate-50 dark:bg-slate-900 font-black text-slate-600 dark:text-slate-300`}>ردیف</th>
              {MONTHS.map(month => (
                <th key={month} scope="col" className="px-2 py-2 text-[11px] font-black text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 whitespace-nowrap">
                  {budgetMonthLabel(report.year, month).split(' ')[0]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">{rows.map(line)}</tbody>
        </table>
      </div>
      {averaging && <BudgetAverageDialog money={money} onClose={() => setAveraging(false)} onFill={fill} />}
    </form>
  );
}
