import { FormEvent, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { X } from 'lucide-react';
import { fetchJson } from '../../api';
import { PieceworkPayroll } from '../../types';
import { errorMessageOf, formatCurrencyLabel, formatPersianCode } from '../../utils';
import { PayrollDeductionsField, deductionsNeedDescription } from './PayrollDeductionsField';
import { PayrollStatutoryFields } from './PayrollStatutoryFields';
import { decidedStatutoryParts } from '../../lib/payroll/statutoryDeductions';
import { EMPTY_STATUTORY_ENTRY, statutoryPayloadOf, type PayrollStatutoryEntry } from '../../lib/payroll/statutoryForm';
import { usePayslipCommission } from '../../hooks/queries/useSalesCommissionQueries';
import {
  EMPTY_COMMISSION_ENTRY, commissionAmountOf, commissionNeedsReason, commissionPayloadOf, type PayslipCommissionEntry,
} from '../../lib/salesCommission/payslipCommission';
import { PayrollCommissionField } from './PayrollCommissionField';
import { DecimalInput } from '../common/DecimalInput';
import { RialEquivalent } from '../common/RialEquivalent';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { useAdvanceBalanceQuery } from '../../hooks/queries/usePayrollWindowQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';
import { PayrollRunningAccountField, runningDeductionExceedsDebt } from './PayrollRunningAccountField';

/** v10.0.210 (TD-1087): فیشی که بیمه یا مالیاتش با شرح تغییر کرده، همان مبلغ تغییرکرده و شرح را در فرم نشان می‌دهد؛ کادر دیگر خالی است */
const decidedPartsOf = (p: PieceworkPayroll) => decidedStatutoryParts({ amounts: p, reason: p.statutoryOverrideReason, calculated: p.statutoryCalculated });
const storedStatutoryEntry = (p: PieceworkPayroll): PayrollStatutoryEntry => decidedPartsOf(p).reduce<PayrollStatutoryEntry>(
  (entry, key) => ({ ...entry, [key]: String(p[key] ?? ''), reason: p.statutoryOverrideReason ?? '' }), EMPTY_STATUTORY_ENTRY);
/** A changed amount whose box was emptied goes as null: calculate it again */
const clearedStatutoryParts = (p: PieceworkPayroll, entry: PayrollStatutoryEntry) =>
  Object.fromEntries(decidedPartsOf(p).filter(key => entry[key].trim() === '').map(key => [key, null]));

/** v12 evaluation: a commission changed with a reason is shown as it is; the calculated one follows the calculation */
const storedCommissionEntry = (p: PieceworkPayroll): PayslipCommissionEntry =>
  (p.salesCommissionReason ? { amount: String(p.salesCommission ?? ''), reason: p.salesCommissionReason } : EMPTY_COMMISSION_ENTRY);

const nonNegative = (raw: string): number => Math.max(0, Number(raw) || 0);

/**
 * v10.0.200 (TD-1242، طرح حقوق §۳.۱ بند ۳): ویرایش فیش پیش‌نویس — عنوان، پاداش، بیمه و مالیات (v10.0.210)، سایر کسورات و شرحش، کسر مساعده. سرور خالص
 * را دوباره حساب و سند پیش‌نویس فیش را از نو می‌سازد؛ فیش تأییدشده یا با سند تأییدشده را با پیام خودش رد می‌کند.
 */
export function PayrollDraftEditModal({ payroll, onClose, onSaved }: { payroll: PieceworkPayroll | null; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState('');
  const [bonuses, setBonuses] = useState(0);
  const [deductions, setDeductions] = useState(0);
  const [description, setDescription] = useState('');
  const [advance, setAdvance] = useState(0);
  const [running, setRunning] = useState(0);
  const [statutory, setStatutory] = useState<PayrollStatutoryEntry>(EMPTY_STATUTORY_ENTRY);
  const [commission, setCommission] = useState<PayslipCommissionEntry>(EMPTY_COMMISSION_ENTRY);
  const commissionOffer = usePayslipCommission(payroll && !payroll.isPrepayment
    ? { personnelId: payroll.personnelId, startDate: payroll.startDate, endDate: payroll.endDate, payrollId: payroll.id } : null, !!payroll);
  const [isSaving, setIsSaving] = useState(false);
  // v12 colleague sales part B: what the colleague owes on their running account, read on every opening
  const balance = useOpeningRead(useAdvanceBalanceQuery(payroll ? payroll.personnelId : null), !!payroll);

  useEffect(() => {
    if (!payroll) return;
    setTitle(payroll.title || '');
    setBonuses(Number(payroll.totalBonuses || 0));
    setDeductions(Number(payroll.totalDeductions || 0));
    setDescription(payroll.deductionsDescription || '');
    setAdvance(Number(payroll.advanceDeduction || 0));
    setRunning(Number(payroll.runningAccountDeduction || 0));
    setStatutory(storedStatutoryEntry(payroll));
    setCommission(storedCommissionEntry(payroll));
  }, [payroll]);

  const close = useAskBeforeClose(onClose, { title, bonuses, deductions, description, advance, running, statutory, commission }, { open: payroll !== null });
  if (!payroll) return null;
  const inputCurLbl = formatCurrencyLabel('IRR');
  const commissionAmount = commissionAmountOf(commission, commissionOffer.preview);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    try {
      const res = await fetchJson(`/piecework/payrolls/${payroll.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: payroll.version, title, bonuses, deductions, deductionsDescription: deductions > 0 ? description.trim() : '', advanceDeduction: advance, runningAccountDeduction: running, ...commissionPayloadOf(commission, commissionOffer.preview, true), ...clearedStatutoryParts(payroll, statutory), ...statutoryPayloadOf(statutory) }),
      }) as { statutoryWarning?: string | null };
      toast.success(`فیش ${formatPersianCode(payroll.payrollNumber)} ویرایش شد و سند پیش‌نویس آن دوباره ساخته شد.`);
      if (res?.statutoryWarning) toast(res.statutoryWarning, { icon: '⚠️' });
      onSaved();
      onClose();
    } catch (err) {
      toast.error(errorMessageOf(err) || 'خطا در ویرایش فیش پیش‌نویس');
      // v12: the payslip changed since the form was opened: the list is read again, so opening it once more shows the current one
      if ((err as { code?: unknown } | null)?.code === 'OCC_CONFLICT') onSaved();
    } finally {
      setIsSaving(false);
    }
  };

  const fieldClass = 'w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 font-mono';
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
      <DialogLayer onClose={close} disabled={isSaving} />
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        <div className="p-5 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-black text-slate-900">{`ویرایش فیش پیش‌نویس ${formatPersianCode(payroll.payrollNumber)}`}</h2>
          <button type="button" onClick={close} aria-label="بستن" className="p-1.5 hover:bg-slate-200 text-slate-500 rounded-full cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col min-h-0">
          <div className="p-6 space-y-4 overflow-y-auto">
            <div>
              <label htmlFor="draft-payroll-title" className="block text-xs font-bold text-slate-700 mb-1">عنوان فیش</label>
              <input id="draft-payroll-title" type="text" maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} className={fieldClass} />
            </div>
            <div>
              <label htmlFor="draft-payroll-bonuses" className="block text-xs font-bold text-slate-700 mb-1">{`پاداش / مزایا (${inputCurLbl})`}</label>
              <DecimalInput id="draft-payroll-bonuses" min="0" value={bonuses} onValueChange={(v) => setBonuses(nonNegative(v))} className={fieldClass} />
              <RialEquivalent value={bonuses} />
            </div>
            <PayrollCommissionField preview={commissionOffer.preview} read={commissionOffer.read} entry={commission} onChange={setCommission} />
            <PayrollStatutoryFields personnelId={payroll.personnelId} payrollId={payroll.id} startDate={payroll.startDate} endDate={payroll.endDate}
              gross={Number(payroll.totalPieceworkAmount || 0) + Number(payroll.totalFixedAmount || 0) + bonuses + commissionAmount} commission={commissionAmount} entry={statutory} onChange={setStatutory} />
            <PayrollDeductionsField amount={deductions} onAmountChange={setDeductions} description={description} onDescriptionChange={setDescription} />
            <div>
              <label htmlFor="draft-payroll-advance" className="block text-xs font-bold text-slate-700 mb-1">{`کسر مساعده (${inputCurLbl})`}</label>
              <DecimalInput id="draft-payroll-advance" min="0" value={advance} onValueChange={(v) => setAdvance(nonNegative(v))} className={fieldClass} />
              <RialEquivalent value={advance} />
            </div>
            <PayrollRunningAccountField value={running} onChange={setRunning} debt={balance.current?.runningAccountDebt ?? null}
              alreadyDeducted={Number(payroll.runningAccountDeduction || 0)} />
            <p className="text-[10px] text-slate-500 font-bold leading-5">کارکرد و حقوق ثابت فیش همان صدور می‌ماند؛ خالص و سند پیش‌نویس فیش دوباره ساخته می‌شود.</p>
          </div>
          <div className="flex items-center justify-end gap-2 p-4 border-t border-slate-200 shrink-0">
            <button type="button" onClick={close} disabled={isSaving} className="px-4 py-2 bg-slate-100 text-slate-600 rounded-xl font-bold text-xs hover:bg-slate-200 cursor-pointer disabled:opacity-50">انصراف</button>
            <button type="submit" disabled={isSaving || !commissionOffer.ready || commissionNeedsReason(commission, commissionOffer.preview) || deductionsNeedDescription(deductions, description)
              || runningDeductionExceedsDebt(running, balance.current?.runningAccountDebt ?? null, Number(payroll.runningAccountDeduction || 0))} className="px-5 py-2 bg-emerald-600 text-white rounded-xl font-bold text-xs hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
              {isSaving ? 'در حال ذخیره...' : 'ذخیره فیش پیش‌نویس'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
