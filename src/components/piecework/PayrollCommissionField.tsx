import { useId } from 'react';
import { BadgePercent } from 'lucide-react';
import { formatCurrencyLabel, formatPersianPrice } from '../../utils';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { COMMISSION_REASON_MAX, commissionChanged, commissionNeedsReason, type PayslipCommissionEntry, type PayslipCommissionPreview } from '../../lib/salesCommission/payslipCommission';
import type { ReadState } from '../../lib/readState';
import type { PieceworkPayroll } from '../../types';
import { DecimalInput } from '../common/DecimalInput';
import { ReadNotice } from '../common/ListState';
import { RialEquivalent } from '../common/RialEquivalent';

/**
 * v12 evaluation: «پورسانت فروش» of the issue and draft edit windows, filled with the amount the server works out. Another
 * amount needs a reason. Someone without a percent has no such field.
 */
export function PayrollCommissionField({ preview, read, entry, onChange }: {
  preview: PayslipCommissionPreview | null;
  read: ReadState;
  entry: PayslipCommissionEntry;
  onChange: (next: PayslipCommissionEntry) => void;
}) {
  const id = useId();
  const rial = useRialDisplay();
  if (read.error) return <ReadNotice read={read} title="پورسانت فروش این فیش حساب نشد؛ تا خوانده نشود فیش صادر نمی‌شود" />;
  if (!preview || preview.calculated === null) return null;
  const changed = commissionChanged(entry, preview);
  const [earlier, carried] = [Number(preview.earlier), Number(preview.carried)];
  return (
    <div className="p-3 rounded-2xl border border-emerald-100 bg-emerald-50/40 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="flex items-center gap-1.5 text-xs font-black text-emerald-900"><BadgePercent size={14} aria-hidden="true" />{`پورسانت فروش (${formatCurrencyLabel('IRR')})`}</label>
        {changed && (
          <button type="button" onClick={() => onChange({ amount: '', reason: '' })} className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 underline cursor-pointer">
            {`مبلغ محاسبه‌شده (${formatPersianPrice(Number(preview.calculated), 'IRR')})`}
          </button>
        )}
      </div>
      <DecimalInput id={id} min="0" value={entry.amount === '' ? preview.calculated : entry.amount} onValueChange={amount => onChange({ ...entry, amount })}
        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 font-mono" />
      <RialEquivalent value={entry.amount === '' ? preview.calculated : entry.amount} />
      <p className="text-[11px] text-slate-600 font-bold leading-5">
        {`پورسانت این دوره ${rial.amount(preview.ofPeriod)}`}
        {earlier > 0 && `؛ ${rial.amount(earlier)} از دوره‌های پیش مانده بود و در این فیش می‌آید`}
        {earlier < 0 && `؛ ${rial.amount(-earlier)} پورسانت دوره‌های پیش پس گرفته می‌شود (برگشت فروش یا لغو دریافت)`}
        .
        {carried > 0 && ` ${rial.amount(carried)} کم آمده است؛ از حقوق کم نمی‌شود و از پورسانت فیش بعدی کم خواهد شد.`}
      </p>
      {changed && (
        <div>
          <label htmlFor={`${id}-reason`} className="block text-[11px] font-bold text-slate-700 mb-1">دلیل تغییر پورسانت</label>
          <input id={`${id}-reason`} type="text" maxLength={COMMISSION_REASON_MAX} value={entry.reason} onChange={e => onChange({ ...entry, reason: e.target.value })}
            placeholder="چرا مبلغ با محاسبه فرق دارد" className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800" />
          {commissionNeedsReason(entry, preview) && <p className="text-[11px] text-rose-700 mt-1 font-bold">مبلغ با محاسبه فرق دارد؛ بی دلیل تغییر، فیش ذخیره نمی‌شود.</p>}
        </div>
      )}
    </div>
  );
}

/** «پورسانت فروش» among the amounts of a payslip, with the reason of a changed one */
export function PayslipCommissionRow({ amount, reason }: { amount?: number | string | null; reason?: string | null }) {
  const rial = useRialDisplay();
  if (!((Number(amount) || 0) > 0) && !reason) return null;
  return (
    <div className="flex justify-between gap-2 font-bold text-emerald-700">
      <span>{`پورسانت فروش${reason ? ` (${reason})` : ''}:`}</span>
      <span className="font-mono">+{rial.amount(Number(amount) || 0)}</span>
    </div>
  );
}

/** What the amounts of the payslip come from, said to the personnel under its rows */
export function PayslipBasisNote({ payroll }: { payroll: PieceworkPayroll }) {
  return (
    <p className="text-[10px] text-slate-500 mt-1.5 leading-5">
      {(Number(payroll.totalFixedAmount) || 0) > 0
        ? `ردیف «حقوق ثابت ماهانه» بابت حقوق پایه ماهانه ثبت‌شده در پرونده پرسنلی (${payroll.personnelName}) برای دوره فوق اضافه شده است.`
        : (Number(payroll.salesCommission) || 0) > 0
          ? 'کارکرد این فیش بر اساس نرخ عناوین کاری حساب شده و پورسانت فروش جدا آمده است.'
          : 'مبالغ این فیش صرفاً بر اساس ردیف‌های کارکرد کارمزدی (نرخ عناوین کاری) محاسبه شده است.'}
    </p>
  );
}
