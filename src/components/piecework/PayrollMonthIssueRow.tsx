import { AlertCircle, Info } from 'lucide-react';
import type { PayrollMonthRow } from '../../lib/payroll/payrollMonthIssue';
import { formatPersianCode, formatPersianNumber, formatPersianPrice } from '../../utils';
import { payrollStatusLabel } from '../../lib/payroll/payrollStatusLabels';
import type { PayrollMonthEdit } from '../../hooks/usePayrollMonthIssue';
import { DecimalInput } from '../common/DecimalInput';
import { UNKNOWN_NUMBER } from '../../lib/readState';

interface PayrollMonthIssueRowProps {
  row: PayrollMonthRow;
  edit: PayrollMonthEdit;
  ticked: boolean;
  disabled: boolean;
  /** the notices of this row alone (one that many rows share is said once above the list) */
  warnings: string[];
  onTick: (on: boolean) => void;
  onEdit: (change: PayrollMonthEdit) => void;
  onOfferAdvance: () => void;
}

const cell = 'p-2.5 align-top';
const hint = 'block mt-1 text-[11px] font-bold text-slate-500';
const field = 'w-28 px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 font-mono disabled:opacity-50';
const amount = (raw: string): number => Math.max(0, Number(raw) || 0);

/** One colleague of «صدور فیش‌های ماه»: what the payslip holds, the amounts the user may change, and why it can't be issued */
export function PayrollMonthIssueRow({ row, edit, ticked, disabled, warnings, onTick, onEdit, onOfferAdvance }: PayrollMonthIssueRowProps) {
  const { figures, fullName } = row;
  const shown = (value: number | undefined) => (value === undefined ? UNKNOWN_NUMBER : formatPersianPrice(value));
  const locked = disabled || row.nothingLeft;
  const deductions = Number(edit.deductions ?? 0);
  const advance = Number(edit.advanceDeduction ?? figures?.advanceDeduction ?? 0);
  return (
    <tr className={row.problem && ticked ? 'bg-rose-50/60' : ticked ? '' : 'text-slate-500'}>
      <td className={`${cell} text-center`} data-label="صدور فیش">
        <input type="checkbox" checked={ticked} disabled={locked} onChange={e => onTick(e.target.checked)} aria-label={`صدور فیش ${fullName}`} className="w-4 h-4 cursor-pointer disabled:cursor-not-allowed" />
      </td>
      <td className={`${cell} min-w-44`} data-phone="title">
        <div>
          <span className="font-black text-slate-900">{fullName}</span>
          {row.payslips.map(payslip => (
            <span key={payslip.id} className={hint}>{`فیش ${formatPersianCode(payslip.payrollNumber)} این ماه: ${payrollStatusLabel(payslip.status)}`}</span>
          ))}
          {row.nothingLeft && <span className={hint}>چیزی برای صدور نمانده است.</span>}
          {row.problem && (
            <span role="alert" className="flex items-start gap-1 mt-1 text-[11px] font-bold leading-5 text-rose-700"><AlertCircle size={13} className="shrink-0 mt-0.5" />{row.problem}</span>
          )}
          {warnings.map(text => (
            <span key={text} className="flex items-start gap-1 mt-1 text-[11px] font-bold leading-5 text-amber-800"><Info size={13} className="shrink-0 mt-0.5" />{text}</span>
          ))}
        </div>
      </td>
      <td className={`${cell} font-mono`} data-label="کارکرد">
        <div>
          {shown(figures?.work)}
          {!!figures?.workCount && <span className={hint}>{`${formatPersianNumber(figures.workCount)} ردیف`}</span>}
        </div>
      </td>
      <td className={`${cell} font-mono`} data-label="حقوق ثابت">{shown(figures?.fixed)}</td>
      <td className={`${cell} font-mono`} data-label="پورسانت فروش">{shown(figures?.commission)}</td>
      <td className={cell} data-label="پاداش">
        <DecimalInput aria-label={`پاداش ${fullName}`} min="0" value={edit.bonuses ?? 0} disabled={locked} onValueChange={v => onEdit({ bonuses: amount(v) })} className={field} />
      </td>
      <td className={`${cell} font-mono`} data-label="بیمه و مالیات">
        {figures ? formatPersianPrice(figures.employeeInsurance + figures.incomeTax) : UNKNOWN_NUMBER}
      </td>
      <td className={cell} data-label="سایر کسورات">
        <div>
          <DecimalInput aria-label={`سایر کسورات ${fullName}`} min="0" value={edit.deductions ?? 0} disabled={locked} onValueChange={v => onEdit({ deductions: amount(v) })} className={field} />
          {deductions > 0 && (
            <input type="text" aria-label={`شرح سایر کسورات ${fullName}`} placeholder="بابت چه چیزی" maxLength={500} value={edit.deductionsDescription ?? ''} disabled={locked}
              onChange={e => onEdit({ deductionsDescription: e.target.value })} className={`${field} mt-1 font-sans`} />
          )}
        </div>
      </td>
      <td className={cell} data-label="کسر مساعده">
        <div>
          <DecimalInput aria-label={`کسر مساعده ${fullName}`} min="0" value={advance} disabled={locked} onValueChange={v => onEdit({ advanceDeduction: amount(v) })} className={field} />
          {row.outstandingAdvance > 0 && <span className={hint}>{`مانده: ${formatPersianPrice(row.outstandingAdvance)}`}</span>}
          {edit.advanceDeduction !== undefined && row.outstandingAdvance > 0 && !locked && (
            <button type="button" onClick={onOfferAdvance} className="mt-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 underline cursor-pointer">مبلغ پیشنهادی</button>
          )}
        </div>
      </td>
      <td className={cell} data-label="کسر از حساب جاری">
        <div>
          {row.runningAccountDebt > 0 || Number(edit.runningAccountDeduction ?? 0) > 0 ? (
            <>
              <DecimalInput aria-label={`کسر از حساب جاری ${fullName}`} min="0" value={edit.runningAccountDeduction ?? 0} disabled={locked} onValueChange={v => onEdit({ runningAccountDeduction: amount(v) })} className={field} />
              <span className={hint}>{`بدهی: ${formatPersianPrice(row.runningAccountDebt)}`}</span>
            </>
          ) : <span className="font-mono">{formatPersianPrice(0)}</span>}
        </div>
      </td>
      <td className={`${cell} font-mono font-black text-sm text-blue-700`} data-label="خالص پرداختی">{shown(figures?.net)}</td>
    </tr>
  );
}
