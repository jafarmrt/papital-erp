import { useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { CalendarCheck, Info, X } from 'lucide-react';
import { fetchJson } from '../../api';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { canTick, usePayrollMonthIssue } from '../../hooks/usePayrollMonthIssue';
import { idempotentReplayMessage, isIdempotentReplay } from '../../lib/idempotentReplay';
import { toLatinDigits } from '../../lib/numericInput';
import { readStateOf } from '../../lib/readState';
import type { PayrollMonthIssued } from '../../lib/payroll/payrollMonthIssue';
import { errorMessageOf, formatPersianNumber, formatPersianPrice, getTodayJalaliDate } from '../../utils';
import { refuseInvalidDecimalInputs } from '../common/DecimalInput';
import { DialogLayer } from '../common/DialogLayer';
import { JalaliMonthSelect } from '../common/JalaliMonthSelect';
import { ListStateRow, ReadNotice } from '../common/ListState';
import { RialEquivalent } from '../common/RialEquivalent';
import { PayrollMonthIssueRow } from './PayrollMonthIssueRow';

interface PayrollMonthIssueModalProps {
  onClose: () => void;
  onIssued: () => void;
}

const COLUMNS = ['نام همکار', 'کارکرد', 'حقوق ثابت', 'پورسانت فروش', 'پاداش', 'بیمه و مالیات', 'سایر کسورات', 'کسر مساعده', 'کسر از حساب جاری', 'خالص پرداختی'];

/**
 * v12, request 22: «صدور فیش‌های ماه». The month's colleagues in one list, each with the payslip the single issue would
 * give; the ticked ones are issued as drafts together, all or none.
 */
export function PayrollMonthIssueModal({ onClose, onIssued }: PayrollMonthIssueModalProps) {
  const month = usePayrollMonthIssue(Number(toLatinDigits(getTodayJalaliDate()).slice(0, 4)));
  const { rows, ticked, faulty, settled, query } = month;
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const close = useAskBeforeClose(onClose, [month.edits, month.ticks]);
  const read = readStateOf(query);
  const amounts = useRef<HTMLDivElement>(null);
  const tickable = rows.filter(canTick);
  const allTicked = tickable.length > 0 && tickable.every(month.isTicked);

  // a notice about the month (no eidi rate for the year) comes with every row: it is said once, above the list
  const shared = useMemo(() => {
    const count = new Map<string, number>();
    for (const row of rows) for (const text of row.warnings) count.set(text, (count.get(text) ?? 0) + 1);
    return new Set([...count].filter(([, n]) => n > 1).map(([text]) => text));
  }, [rows]);

  const issue = async () => {
    if (saving || !settled || ticked.length === 0 || faulty > 0) return;
    // a box holding an invalid amount sends nothing, so the list was worked out without it: no payslip leaves out what is written
    if (refuseInvalidDecimalInputs(amounts.current)) return;
    setSaving(true);
    setRefusal(null);
    try {
      const res = await fetchJson<PayrollMonthIssued>('/piecework/payrolls/month', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(month.payload()), acceptReplay: true,
      });
      if (isIdempotentReplay(res)) toast(idempotentReplayMessage(res), { icon: 'ℹ️' });
      else toast.success(`${formatPersianNumber(res.payslips.length)} فیش پیش‌نویس صادر شد؛ جمع خالص ${formatPersianPrice(res.totalNet, 'IRR')}.`);
      onIssued();
      onClose();
    } catch (err) {
      setRefusal(errorMessageOf(err) || 'فیش‌های ماه صادر نشد.');
      // what is on screen may be old (another payslip or work meanwhile): the next try starts from the current rows
      void query.refetch();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="payroll-month-title" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 z-50">
      <DialogLayer onClose={close} disabled={saving} />
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-7xl max-h-[94vh] flex flex-col overflow-hidden">
        <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h2 id="payroll-month-title" className="text-sm font-black text-slate-900 flex items-center gap-2"><CalendarCheck className="w-4 h-4 text-emerald-600" />صدور فیش‌های ماه</h2>
          <button type="button" onClick={close} disabled={saving} aria-label="بستن" className="p-1.5 hover:bg-slate-200 text-slate-500 rounded-full cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 flex flex-wrap items-center gap-2 shrink-0">
          <JalaliMonthSelect year={month.year} month={month.month} disabled={saving} onChange={(y, m) => { setRefusal(null); month.choose(y, m); }} />
          <p className="text-[11px] font-bold text-slate-500">همهٔ مبلغ‌های این پنجره به ریال است. بیمه و مالیات را سامانه حساب می‌کند؛ تغییر آن پس از صدور، با ویرایش فیش پیش‌نویس.</p>
        </div>
        <div ref={amounts} data-decimal-scope="" className="px-4 pb-4 overflow-auto grow space-y-2">
          {month.month === null && <p className="text-xs font-bold text-slate-500">ماه را انتخاب کنید تا فهرست همکارانی که در آن ماه حقوق ثابت، کارکرد بی فیش یا پورسانت دارند بیاید.</p>}
          {read.known && <ReadNotice read={read} title="فهرست این ماه با آخرین مبلغ‌ها حساب نشد" />}
          {[...shared].map(text => (
            <p key={text} className="flex items-start gap-1 text-[11px] font-bold leading-5 text-amber-800"><Info size={13} className="shrink-0 mt-0.5" />{text}</p>
          ))}
          {month.month !== null && (
            <table className="phone-cards w-full text-right border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black">
                  <th className="p-2.5 text-center">
                    <input type="checkbox" aria-label="انتخاب همه" checked={allTicked} disabled={saving || tickable.length === 0} onChange={e => month.tickAll(e.target.checked)} className="w-4 h-4 cursor-pointer" />
                  </th>
                  {COLUMNS.map(title => <th key={title} className="p-2.5">{title}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-bold">
                {rows.length === 0 ? (
                  <ListStateRow colSpan={COLUMNS.length + 1} read={read} failedTitle="فهرست این ماه خوانده نشد" empty="در این ماه کسی حقوق ثابت، کارکرد بی فیش یا پورسانت ندارد." />
                ) : rows.map(row => (
                  <PayrollMonthIssueRow key={row.personnelId} row={row} edit={month.edits[row.personnelId] ?? {}} ticked={month.isTicked(row)} disabled={saving}
                    warnings={row.warnings.filter(text => !shared.has(text))} onTick={on => month.tick(row.personnelId, on)}
                    onEdit={change => month.edit(row.personnelId, change)} onOfferAdvance={() => month.offerAdvance(row.personnelId)} />
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs font-bold text-slate-700" aria-live="polite">
            <span>{`${formatPersianNumber(ticked.length)} فیش، جمع خالص: `}</span>
            <span className="font-mono font-black text-blue-700">{formatPersianPrice(month.total, 'IRR')}</span>
            <RialEquivalent value={month.total} inline />
            {faulty > 0 && <span className="block mt-1 text-[11px] text-rose-700">{`فیش ${formatPersianNumber(faulty)} نفر ایراد دارد؛ ایراد را برطرف کنید یا تیک او را بردارید.`}</span>}
            {refusal && <span role="alert" className="block mt-1 text-[11px] leading-5 text-rose-700">{refusal}</span>}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={close} disabled={saving} className="px-4 py-2 bg-slate-100 text-slate-600 rounded-xl font-bold text-xs hover:bg-slate-200 cursor-pointer disabled:opacity-50">انصراف</button>
            <button type="button" onClick={() => void issue()} disabled={saving || !settled || ticked.length === 0 || faulty > 0}
              className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold text-xs disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
              {saving ? 'در حال صدور فیش‌ها...' : query.isFetching || (month.month !== null && !settled && !query.isError) ? 'در حال محاسبه...' : `صدور ${formatPersianNumber(ticked.length)} فیش پیش‌نویس`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
