import { FormEvent, ReactNode, useId } from 'react';
import { ReadNotice, REFRESH_FAILED_TITLE } from '../common/ListState';
import { UNKNOWN_NUMBER, knownCount, type ReadState } from '../../lib/readState';
import { X, FileText, Landmark, AlertCircle } from 'lucide-react';
import { PieceworkLog } from '../../types';
import { SearchableSelect } from '../SearchableSelect';
import { formatCurrencyLabel, formatPersianPrice, isoToJalaliDate } from '../../utils';
import { JalaliDateInput } from '../common/JalaliDateInput';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { useAdvanceBalanceQuery } from '../../hooks/queries/usePayrollWindowQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';
import { PayrollDeductionsField, deductionsNeedDescription } from './PayrollDeductionsField';
import { PayrollPrepaymentField, prepaymentNeedsReason, type PayrollPrepaymentState } from './PayrollPrepaymentField';
import { DecimalInput } from '../common/DecimalInput';
import { RialEquivalent } from '../common/RialEquivalent';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { PayrollRunningAccountField, runningDeductionExceedsDebt } from './PayrollRunningAccountField';

interface PieceworkPayrollModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
  personnelSelectOptions: { value: string; label: string }[];
  payrollPersonnelId: number | '';
  setPayrollPersonnelId: (id: number | '') => void;
  payrollStartDate: string;
  setPayrollStartDate: (d: string) => void;
  payrollEndDate: string;
  setPayrollEndDate: (d: string) => void;
  payrollBonuses: number;
  setPayrollBonuses: (val: number) => void;
  payrollDeductions: number;
  setPayrollDeductions: (val: number) => void;
  payrollDeductionsDescription?: string;
  setPayrollDeductionsDescription?: (val: string) => void;
  payrollNotes: string;
  setPayrollNotes: (val: string) => void;
  payrollPreviewLogs: PieceworkLog[];
  /** the read behind them: work that was not read is not «no work» */
  payrollPreviewRead: ReadState;
  // V10-4.4: پرسنل حقوق ثابت/ترکیبی بدون کارکرد هم فیش می‌گیرد
  allowNoLogs?: boolean;
  // V1.9.0: کسر از مساعده/وام پرسنلی
  advanceDeduction?: number;
  setAdvanceDeduction?: (val: number) => void;
  /** v12, request 13: the amount the field starts with (what is owed, at most the payslip's net), and its way back */
  advanceOffer?: { suggested: number; waiting: boolean; failed: boolean; followSuggestion: () => void };
  /** v12 colleague sales part B: «کسر از حساب جاری همکار» */
  runningAccountDeduction?: number;
  setRunningAccountDeduction?: (val: number) => void;
  // V1.3.2: هشدار سهم باقی‌مانده حقوق ثابت ماه انتخابی
  fixedRemainingHint?: string | null;
  isSaving?: boolean;
  // v10.0.199 (TD-1085): فیش پیش‌پرداخت دوره آینده با دلیل
  prepayment?: PayrollPrepaymentState;
  /** v10.0.210 (TD-1087): کادرهای بیمه و مالیات (`PayrollStatutoryFields`) */
  statutoryFields?: ReactNode;
  /** what those fields hold, for the question before closing */
  statutoryEntry?: unknown;
}

/** v9.0.266 (TD-804، تصمیم ت۱ الف): پاداش، کسورات و کسر مساعده منفی نمی‌شوند (سرور هم رد می‌کند) */
const nonNegativeInput = (raw: string): number => Math.max(0, Number(raw) || 0);

export function PieceworkPayrollModal({
  isOpen,
  onClose,
  onSubmit,
  personnelSelectOptions,
  payrollPersonnelId,
  setPayrollPersonnelId,
  payrollStartDate,
  setPayrollStartDate,
  payrollEndDate,
  setPayrollEndDate,
  payrollBonuses,
  setPayrollBonuses,
  payrollDeductions,
  setPayrollDeductions,
  payrollDeductionsDescription = '',
  setPayrollDeductionsDescription = () => undefined,
  payrollNotes,
  setPayrollNotes,
  payrollPreviewLogs,
  payrollPreviewRead,
  allowNoLogs = false,
  fixedRemainingHint = null,
  advanceDeduction = 0,
  setAdvanceDeduction,
  advanceOffer,
  runningAccountDeduction = 0,
  setRunningAccountDeduction = () => undefined,
  isSaving = false,
  prepayment,
  statutoryFields,
  statutoryEntry
}: PieceworkPayrollModalProps) {
  const fieldId = useId();
  const rial = useRialDisplay();
  // ورودی مبلغ همیشه به ریال است (مبلغ ذخیره‌شده)
  const inputCurLbl = formatCurrencyLabel('IRR');

  // 10.3 (ARCH review finding 3): the advance balance comes from the shared cache, so an advance paid or deducted while
  // the window is open (a treasury or payslip change) refreshes it; another personnel shows nothing until its own answer
  const advanceQuery = useAdvanceBalanceQuery(isOpen && payrollPersonnelId ? Number(payrollPersonnelId) : null);
  // only a balance read in this opening whose last read succeeded counts; a failed read shows none, as before
  const advanceRead = useOpeningRead(advanceQuery, isOpen);
  const advanceBalance = isOpen && payrollPersonnelId ? (advanceRead.current ?? null) : null;
  // v8.0.29 (TD-282، تصمیم مالک محصول): کسر مساعده بیش از مانده مساعده پذیرفته نمی‌شود (سرور هم رد می‌کند)
  const advanceExceedsBalance = advanceBalance !== null && (advanceDeduction || 0) > advanceBalance.outstandingAdvance;
  const runningExceedsDebt = runningDeductionExceedsDebt(runningAccountDeduction || 0, advanceBalance?.runningAccountDebt ?? null);

  // nobody issues a payslip on pending work they have not seen; a prepayment takes none
  const pendingWorkUnread = !prepayment?.isPrepayment && (payrollPreviewRead.loading || Boolean(payrollPreviewRead.error));
  const close = useAskBeforeClose(onClose, [payrollPersonnelId, payrollStartDate, payrollEndDate, payrollBonuses, payrollDeductions, payrollDeductionsDescription, payrollNotes, advanceDeduction, runningAccountDeduction, prepayment?.isPrepayment, prepayment?.reason, statutoryEntry], { open: isOpen });
  if (!isOpen) return null;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
      <DialogLayer onClose={close} disabled={isSaving} />
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
        <div className="p-5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-600" />
            <span>صدور فیش حقوقی کارکرد پرسنل</span>
          </h2>
          <button aria-label="بستن" onClick={close} className="p-1.5 hover:bg-slate-200 text-slate-500 rounded-full cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="p-6 space-y-4">
          <div>
            <label htmlFor={`${fieldId}-payroll-personnel-id`} className="block text-xs font-bold text-slate-700 mb-1">انتخاب پرسنل *</label>
            <SearchableSelect
              id={`${fieldId}-payroll-personnel-id`}
              options={personnelSelectOptions}
              value={payrollPersonnelId ? String(payrollPersonnelId) : ''}
              onChange={(val) => setPayrollPersonnelId(val ? Number(val) : '')}
              placeholder="جست‌وجو و انتخاب پرسنل..."
              maxResults={50}
              className="w-full text-xs font-bold"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor={`${fieldId}-payroll-start-date`} className="block text-xs font-bold text-slate-700 mb-1">از تاریخ *</label>
              <JalaliDateInput
                id={`${fieldId}-payroll-start-date`}
                value={payrollStartDate}
                onChange={iso => setPayrollStartDate(isoToJalaliDate(iso))}
                placeholder="انتخاب تاریخ شروع"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 font-mono outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-payroll-end-date`} className="block text-xs font-bold text-slate-700 mb-1">تا تاریخ *</label>
              <JalaliDateInput
                id={`${fieldId}-payroll-end-date`}
                value={payrollEndDate}
                onChange={iso => setPayrollEndDate(isoToJalaliDate(iso))}
                placeholder="انتخاب تاریخ پایان"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 font-mono outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {/* Preview Logs Box */}
          {payrollPersonnelId && payrollStartDate && payrollEndDate && (
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2">
              <ReadNotice read={payrollPreviewRead} title={payrollPreviewRead.known ? REFRESH_FAILED_TITLE : 'کارکردهای این بازه از سرور خوانده نشد'} />
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-slate-700">تعداد کارهای معوق پیدا شده:</span>
                <span className="font-mono text-emerald-700">{knownCount(payrollPreviewRead, payrollPreviewLogs.length)} ردیف</span>
              </div>
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-slate-700">مجموع کارکرد:</span>
                <span className="font-mono text-blue-700">
                  {payrollPreviewRead.known ? rial.amount(payrollPreviewLogs.reduce((sum, l) => sum + (l.totalAmount || 0), 0)) : UNKNOWN_NUMBER}
                </span>
              </div>
              {fixedRemainingHint && (
                <div className={`text-[11px] font-bold leading-5 rounded-lg p-2 border ${
                  fixedRemainingHint.startsWith('هشدار')
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                }`}>
                  {fixedRemainingHint}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor={`${fieldId}-payroll-bonuses`} className="block text-xs font-bold text-slate-700 mb-1">{`پاداش / اضافه کار (${inputCurLbl})`}</label>
              <DecimalInput
                id={`${fieldId}-payroll-bonuses`}
                min="0"
                value={payrollBonuses}
                onValueChange={(v) => setPayrollBonuses(nonNegativeInput(v))}
                className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 font-mono"
              />
              <RialEquivalent value={payrollBonuses} />
            </div>

            <PayrollDeductionsField amount={payrollDeductions} onAmountChange={setPayrollDeductions} description={payrollDeductionsDescription}
              onDescriptionChange={setPayrollDeductionsDescription} />
          </div>

          {/* V1.9.0: کسر از مساعده/وام پرسنلی */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-bold text-slate-700">{`کسر از مساعده/وام پرسنلی (${inputCurLbl}، اختیاری)`}</label>
              {advanceOffer && advanceOffer.suggested > 0 && advanceDeduction !== advanceOffer.suggested && (
                <button
                  type="button"
                  onClick={advanceOffer.followSuggestion}
                  className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 underline cursor-pointer"
                >
                  اعمال مانده مساعده ({formatPersianPrice(advanceOffer.suggested, 'IRR')})
                </button>
              )}
            </div>
            <DecimalInput
              min="0"
              value={advanceDeduction || ''}
              onValueChange={(v) => setAdvanceDeduction?.(nonNegativeInput(v))}
              placeholder="مبلغی که از مساعده قبلی پرسنل کسر می‌شود"
              className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 font-mono"
            />
            <RialEquivalent value={advanceDeduction} />
            {advanceBalance && advanceBalance.outstandingAdvance > 0 && (
              <div className="mt-1.5 p-2 bg-indigo-50/70 border border-indigo-100 rounded-lg text-[11px] text-indigo-900 font-bold flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <Landmark size={13} className="text-indigo-600" />
                  مانده مساعده تسویه‌نشده پرسنل در سیستم:
                </span>
                <span className="font-mono font-black">{rial.amount(advanceBalance.outstandingAdvance)}</span>
              </div>
            )}
            {advanceOffer?.failed && (
              <p role="alert" className="text-[10px] text-rose-700 mt-1 font-bold">مانده مساعده این پرسنل از سرور خوانده نشد؛ اگر مساعده گرفته است، مبلغ کسر را خودتان بنویسید.</p>
            )}
            {advanceBalance && advanceOffer && advanceOffer.suggested > 0 && advanceOffer.suggested < advanceBalance.outstandingAdvance && advanceDeduction === advanceOffer.suggested && (
              <p className="text-[10px] text-slate-600 mt-1 font-bold leading-5">کسر تا خالص همین فیش پر شده است؛ بقیهٔ مساعده برای فیش بعدی می‌ماند.</p>
            )}
            {advanceExceedsBalance && (
              <p className="text-[10px] text-rose-700 mt-1 font-bold flex items-center gap-1">
                <AlertCircle size={12} />
                کسر مساعده از مانده مساعده تسویه‌نشده پرسنل بیشتر است؛ فیش با این مبلغ صادر نمی‌شود.
              </p>
            )}
            {(advanceDeduction || 0) > 0 && (
              <p className="text-[10px] text-indigo-700 dark:text-indigo-300 mt-1 font-bold leading-5">
                در سند تسویه، این مبلغ از حساب «مساعده و وام پرسنل» بستانکار می‌شود (تسویه بدهی پرسنلی) و از وجه نقدی پرداختی کسر می‌گردد.
              </p>
            )}
          </div>

          <PayrollRunningAccountField value={runningAccountDeduction || 0} onChange={setRunningAccountDeduction} debt={advanceBalance?.runningAccountDebt ?? null} />

          {statutoryFields}
          {prepayment && <PayrollPrepaymentField prepayment={prepayment} hasFixedSalary={allowNoLogs} />}

          <div>
            <label htmlFor={`${fieldId}-payroll-notes`} className="block text-xs font-bold text-slate-700 mb-1">توضیحات فیش</label>
            <input
              id={`${fieldId}-payroll-notes`}
              type="text"
              placeholder="توضیحات تکمیلی..."
              value={payrollNotes}
              onChange={(e) => setPayrollNotes(e.target.value)}
              className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={close}
              disabled={isSaving}
              className="px-4 py-2 bg-slate-100 text-slate-600 rounded-xl font-bold text-xs hover:bg-slate-200 cursor-pointer disabled:opacity-50"
            >
              انصراف
            </button>
            <button
              type="submit"
              // V10-4.4: برای پرسنل حقوق ثابت/ترکیبی، خالی بودن لیست کارکرد مانع صدور نیست
              disabled={(payrollPreviewLogs.length === 0 && !allowNoLogs) || pendingWorkUnread || advanceOffer?.waiting || advanceExceedsBalance || runningExceedsDebt
                || prepaymentNeedsReason(prepayment) || (!!prepayment?.isPrepayment && !allowNoLogs)
                || deductionsNeedDescription(payrollDeductions, payrollDeductionsDescription) || isSaving}
              className="px-5 py-2 bg-emerald-600 text-white rounded-xl font-bold text-xs hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-md shadow-emerald-600/20 flex items-center gap-1.5"
            >
              {isSaving ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                  <span>در حال صدور فیش...</span>
                </>
              ) : (
                <span>صدور فیش حقوقی پیش‌نویس</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
