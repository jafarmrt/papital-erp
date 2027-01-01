import { ShieldCheck } from 'lucide-react';
import { errorMessageOf, formatCurrencyLabel, formatPersianCode, formatPersianPrice } from '../../utils';
import type { StatutoryAmounts, StatutoryCounted } from '../../lib/payroll/statutoryDeductions';
import {
  STATUTORY_ENTRY_KEYS, statutoryAmountsOf, statutoryEntryError, statutoryNeedsReason, type PayrollStatutoryEntry,
} from '../../lib/payroll/statutoryForm';
import { useStatutoryPreviewQuery } from '../../hooks/queries/usePayrollWindowQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';
import { RialEquivalent } from '../common/RialEquivalent';
import { DecimalInput } from '../common/DecimalInput';

/**
 * v10.0.210 (TD-1087، طرح حقوق §۳.۳ بندهای ۳ و ۴، تصمیم ت۶ الف): بیمه سهم کارگر، سهم کارفرما و مالیات حقوق فرم صدور و ویرایش
 * فیش. پیشنهاد از سرور (`GET /piecework/statutory-preview`) روی ناخالص همین فرم می‌آید؛ کادر خالی همان پیشنهاد است و مبلغ دیگر
 * شرح می‌خواهد. سهم کارفرما از خالص کم نمی‌شود.
 * v12: the suggestion is what the total of the month still lacks; the form names the payslips counted with this one.
 */
interface Preview {
  suggestion: StatutoryAmounts & { counted?: StatutoryCounted | null };
  warning: string | null;
  covered: { insurance: boolean; tax: boolean };
}

const LABELS: Record<(typeof STATUTORY_ENTRY_KEYS)[number], string> = {
  employeeInsurance: 'بیمه سهم کارگر',
  employerInsurance: 'بیمه سهم کارفرما (از خالص کم نمی‌شود)',
  incomeTax: 'مالیات حقوق',
};

const fieldClass = 'w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 font-mono';

export function PayrollStatutoryFields({ personnelId, payrollId, startDate, endDate, gross, commission = 0, entry, onChange }: {
  personnelId: number | '';
  /** the draft payslip under edit */
  payrollId?: number;
  startDate: string;
  endDate: string;
  gross: number;
  /** the «پورسانت فروش» inside the gross */
  commission?: number;
  entry: PayrollStatutoryEntry;
  onChange: (next: PayrollStatutoryEntry) => void;
}) {
  // 10.3 (ARCH review finding 3): the suggestion comes from the shared cache under `piecework`, so a payslip change that
  // invalidates that domain refreshes an open form; each gross, period or personnel is its own entry
  const complete = Boolean(personnelId && startDate && endDate);
  const previewQuery = useStatutoryPreviewQuery<Partial<Preview> | null>(
    complete ? { personnelId: Number(personnelId), startDate, endDate, gross, commission, payrollId } : null,
  );
  // only a suggestion read for this form whose last read succeeded is offered (a failed refresh shows the error alone)
  const previewRead = useOpeningRead(previewQuery, true);
  const answer = complete ? previewRead.current : null;
  const preview = answer?.suggestion && answer.covered ? answer as Preview : null;
  const error = complete && previewRead.error ? errorMessageOf(previewRead.error) : null;

  if (!personnelId || !startDate || !endDate) return null;
  if (preview && !preview.covered.insurance && !preview.covered.tax) {
    return <p className="text-[10px] text-slate-500 font-bold">این پرسنل مشمول بیمه و مالیات حقوق نیست؛ فیش کسور قانونی ندارد.</p>;
  }
  const suggestion = preview?.suggestion ?? null;
  const shown = suggestion ? statutoryAmountsOf(entry, suggestion) : null;
  const entryError = statutoryEntryError(entry);
  const needsReason = statutoryNeedsReason(entry, suggestion);
  const anyEntered = STATUTORY_ENTRY_KEYS.some(k => entry[k].trim() !== '');
  const cur = formatCurrencyLabel('IRR');
  const counted = suggestion?.counted ?? null;
  const numbers = (payslips: string[]) => payslips.map(formatPersianCode).join('، ');

  return (
    <div className="p-3 rounded-2xl border border-indigo-100 bg-indigo-50/40 space-y-2">
      <div className="flex items-center gap-1.5 text-xs font-black text-indigo-900"><ShieldCheck size={14} /> بیمه و مالیات حقوق</div>
      {error && <p className="text-[10px] text-rose-700 font-bold">{error}</p>}
      {preview?.warning && <p className="text-[10px] text-amber-700 font-bold leading-5">{preview.warning}</p>}
      {counted && (
        <p className="text-[10px] text-slate-600 font-bold leading-5">
          {`بیمه و مالیات روی جمع فیش‌های ماه حساب می‌شود. فیش‌های دیگر این ماه (${numbers(counted.payslips)}): ناخالص ${formatPersianPrice(Number(counted.gross))}. سهم آن فیش‌ها از بیمه و مالیات ماه (بیمه سهم کارگر ${formatPersianPrice(Number(counted.employeeInsurance))}، مالیات ${formatPersianPrice(Number(counted.incomeTax))}) کنار گذاشته شده و فقط باقی‌مانده در این فیش آمده است.`}
          {counted.decided.length > 0 && ` مبلغ فیش ${numbers(counted.decided)} با شرح تغییر کرده است؛ این فیش آن تغییر را جبران نمی‌کند.`}
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        {STATUTORY_ENTRY_KEYS.map(key => (
          <div key={key}>
            <label htmlFor={`payroll-statutory-${key}`} className="block text-[11px] font-bold text-slate-700 mb-1">{`${LABELS[key]} (${cur})`}</label>
            <DecimalInput
              id={`payroll-statutory-${key}`}
              min="0"
              value={entry[key]}
              placeholder={suggestion ? formatPersianPrice(Number(suggestion[key])) : ''}
              onValueChange={(v) => onChange({ ...entry, [key]: v })}
              className={fieldClass}
            />
            <RialEquivalent value={entry[key]} />
          </div>
        ))}
      </div>
      <p className="text-[10px] text-slate-600 font-bold leading-5">
        کادر خالی یعنی مبلغ محاسبه‌شده از نرخ‌های سال پایان دوره
        {shown ? `: کارگر ${formatPersianPrice(Number(shown.employeeInsurance))}، کارفرما ${formatPersianPrice(Number(shown.employerInsurance))}، مالیات ${formatPersianPrice(Number(shown.incomeTax))}.` : '.'}
      </p>
      {entryError && <p className="text-[10px] text-rose-700 font-bold">{entryError}</p>}
      {anyEntered && (
        <div>
          <label htmlFor="payroll-statutory-reason" className="block text-[11px] font-bold text-slate-700 mb-1">شرح تغییر بیمه یا مالیات</label>
          <input id="payroll-statutory-reason" type="text" maxLength={500} value={entry.reason}
            onChange={(e) => onChange({ ...entry, reason: e.target.value })}
            placeholder="چرا مبلغ با محاسبه سامانه فرق دارد" className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800" />
          {needsReason && <p className="text-[10px] text-rose-700 mt-1 font-bold">مبلغ با محاسبه فرق دارد؛ فیش بی شرح تغییر صادر نمی‌شود.</p>}
        </div>
      )}
    </div>
  );
}
