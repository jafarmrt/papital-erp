import React, { useEffect, useMemo, useState, useId } from 'react';
import toast from 'react-hot-toast';
import { Landmark, BanknoteArrowUp, CheckCircle2, AlertCircle } from 'lucide-react';
import { fetchJson } from '../../api';
import { getTodayIsoDate, formatPersianPrice, formatPersianCode } from '../../utils';
import { confirmAction } from '../ConfirmDialogHost';
import { PayrollPaymentHistory } from './PayrollPaymentHistory';
import { usePieceworkPermissions } from '../../hooks/usePieceworkPermissions';
import { JalaliDateInput } from '../common/JalaliDateInput';
import { DecimalInput } from '../common/DecimalInput';
import { RialEquivalent } from '../common/RialEquivalent';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { isPayrollBankCurrency } from '../../lib/payroll/payrollCurrency';
import { PAYMENT_METHOD_LABELS } from '../../lib/treasury/treasuryExport';
import { useBankAccountOptionsQuery } from '../../hooks/accounting/useTreasuryQueries';
import { usePayrollPaymentsQuery, type PayrollPaymentRowData } from '../../hooks/queries/usePayrollWindowQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';

const NO_PAYMENTS: PayrollPaymentRowData[] = [];

// V4.0.33: مودال واحد «پرداخت حقوق (کامل یا چندمرحله‌ای)»
// ثبت فقط با انتخاب حساب خزانه/بانک تا تراکنش مالی + سند تسویه اتمیک صادر شود.
interface PayrollPaymentModalProps {
  payroll: {
    id: number;
    payrollNumber: string;
    netPayable: number | string;
    paidAmount?: number | string;
    paid_amount?: number | string;
    status?: string;
  } | null;
  /** v12: why the viewer neither pays this payslip nor voids its payment (`payrollDutyRefusal`); the history stays readable */
  dutyRefusal?: string;
  onClose: () => void;
  onPaid?: () => void;
}

const METHOD_OPTIONS = [
  { value: 'bank_transfer', label: PAYMENT_METHOD_LABELS.bank_transfer },
  { value: 'cash', label: PAYMENT_METHOD_LABELS.cash },
  { value: 'pos', label: PAYMENT_METHOD_LABELS.pos }
  // v8.0.120 (TD-411، تصمیم مالک محصول): روش «چک» حذف شد؛ چکی در دفتر چک ثبت نمی‌شد و بانک همان روز بستانکار می‌شد
] as const;

export function PayrollPaymentModal({ payroll, dutyRefusal, onClose, onPaid }: PayrollPaymentModalProps) {
  const fieldId = useId();
  // v9.0.320 (TD-805): ثبت و ابطال پرداخت با «پرداخت و ابطال پرداخت فیش»؛ دیگر خوانندگان فیش فقط سابقه را می‌بینند
  const { canPay } = usePieceworkPermissions();
  const offersPayment = canPay && !dutyRefusal;
  // 10.3 (ARCH review finding 3): the accounts and the payments come from the shared cache, so a payment or void made
  // elsewhere (or in this window) refreshes them while the window is open; each opening reads both again. v9.0.97
  // (TD-505, t7): the pick list has no account number or balance
  const open = payroll !== null;
  const banksQuery = useBankAccountOptionsQuery({ enabled: open && offersPayment, readOnEveryOpening: true });
  const banksRead = useOpeningRead(banksQuery, open && offersPayment);
  const paymentsQuery = usePayrollPaymentsQuery(payroll ? payroll.id : null);
  const paymentsRead = useOpeningRead(paymentsQuery, open);
  // OBS-R2-51: a payslip is rial only and the server refuses a bank in another currency, so only rial accounts are offered
  const banks = banksRead.data;
  const bankAccounts = useMemo(() => (banks ?? []).filter(b => isPayrollBankCurrency(b.currency)), [banks]);
  const previousPayments = paymentsRead.data ?? NO_PAYMENTS;
  const loadingBanks = banks === undefined && banksQuery.isFetching;
  const loadingPayments = paymentsRead.data === undefined && paymentsQuery.isFetching;
  const [showHistory, setShowHistory] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [bankAccountId, setBankAccountId] = useState<string>('');
  const [method, setMethod] = useState<string>('bank_transfer');
  const [payAmount, setPayAmount] = useState<number>(0);
  // v9.0.461 (TD-927): تاریخ پرداخت ISO از `JalaliDateInput`؛ تاریخ پس از امروز را کارساز با پیام خودش رد می‌کند
  const [paymentDate, setPaymentDate] = useState<string>(getTodayIsoDate());
  const [paymentReference, setPaymentReference] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  // محاسبات مانده و پرداخت‌های قبلی
  const netPayable = useMemo(() => Number(payroll?.netPayable || 0), [payroll]);
  const initialPaid = useMemo(() => Number(payroll?.paidAmount ?? payroll?.paid_amount ?? 0), [payroll]);
  
  // مانده قابل پرداخت فیش
  const remainingPayable = useMemo(() => Math.max(0, netPayable - initialPaid), [netPayable, initialPaid]);

  // each failed read of the accounts in this opening says so once (a closed window stays quiet); a failed read of the
  // history leaves it empty, as before
  const banksFailedAt = banksRead.failedAt;
  useEffect(() => {
    if (banksFailedAt) toast.error('خطا در دریافت فهرست حساب‌های خزانه');
  }, [banksFailedAt]);

  useEffect(() => {
    if (!payroll) return;
    // پیش‌فرض مبلغ پرداختی برابر با کل مانده
    const rem = Math.max(0, Number(payroll.netPayable || 0) - Number(payroll.paidAmount ?? payroll.paid_amount ?? 0));
    setPayAmount(rem);
    // فیش تسویه‌شده: سابقه پرداخت‌ها (و ابطال) باز نمایش داده می‌شود
    setShowHistory(rem <= 0);
  }, [payroll]);

  const selectedBank = useMemo(
    () => bankAccounts.find(b => String(b.id) === bankAccountId),
    [bankAccounts, bankAccountId]
  );

  const close = useAskBeforeClose(onClose, { bankAccountId, method, payAmount, paymentDate, paymentReference, notes }, { open: payroll !== null });
  if (!payroll) return null;

  const isFullSettlement = payAmount >= remainingPayable;
  const remainingAfterThis = Math.max(0, remainingPayable - payAmount);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    if (!bankAccountId) {
      toast.error('لطفاً حساب بانکی / صندوق را انتخاب کنید');
      return;
    }

    if (!payAmount || payAmount <= 0) {
      toast.error('مبلغ پرداختی باید بیشتر از صفر باشد');
      return;
    }

    if (payAmount > remainingPayable) {
      toast.error(`مبلغ پرداختی نمی‌تواند بیشتر از مانده فیش (${remainingPayable.toLocaleString('fa-IR')} ریال) باشد`);
      return;
    }

    const confirmMsg = isFullSettlement
      ? `مبلغ ${payAmount.toLocaleString('fa-IR')} ریال بابت تسویه کامل فیش ${formatPersianCode(payroll.payrollNumber)} از حساب «${selectedBank?.title || ''}» پرداخت می‌شود و وضعیت فیش به «پرداخت‌شده» تغییر می‌کند. ادامه می‌دهید؟`
      : `مبلغ ${payAmount.toLocaleString('fa-IR')} ریال بابت پرداخت مرحله‌ای فیش ${formatPersianCode(payroll.payrollNumber)} از حساب «${selectedBank?.title || ''}» پرداخت می‌شود (مانده پس از پرداخت: ${remainingAfterThis.toLocaleString('fa-IR')} ریال). ادامه می‌دهید؟`;

    const ok = await confirmAction({
      title: isFullSettlement ? 'تأیید تسویه کامل حقوق' : 'تأیید پرداخت مرحله‌ای حقوق',
      message: confirmMsg,
      confirmText: 'بله، ثبت پرداخت'
    });
    if (!ok) return;

    setIsSaving(true);
    try {
      const res: any = await fetchJson(`/piecework/payrolls/${payroll.id}/register-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bankAccountId: Number(bankAccountId),
          method,
          amount: payAmount,
          paymentDate,
          paymentReference,
          notes
        })
      });
      toast.success(res.message || `پرداخت فیش ${formatPersianCode(payroll.payrollNumber)} ثبت شد`);
      onPaid?.();
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'خطا در ثبت پرداخت');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[90] flex items-center justify-center p-4">
      <DialogLayer onClose={close} disabled={isSaving} />
      <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col">
        <div className="p-4 border-b border-slate-200 flex justify-between items-center bg-slate-50 shrink-0">
          <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <BanknoteArrowUp size={16} className="text-emerald-600" />
            پرداخت فیش حقوقی {formatPersianCode(payroll.payrollNumber)}
          </h3>
          <button aria-label="بستن"
            type="button"
            onClick={close}
            className="w-7 h-7 text-slate-400 hover:text-slate-600 font-bold flex items-center justify-center rounded-lg hover:bg-slate-200 cursor-pointer"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col overflow-hidden">
          <div className="p-4 space-y-3.5 overflow-y-auto">
            {/* کارت خلاصه وضعیت مالی فیش */}
            <div className="bg-gradient-to-br from-slate-50 to-blue-50/40 border border-blue-100/80 rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-600 font-bold">خالص کل فیش:</span>
                <span className="font-mono font-black text-slate-900">{formatPersianPrice(netPayable)}</span>
              </div>
              {initialPaid > 0 && (
                <div className="flex items-center justify-between text-emerald-700">
                  <span className="font-bold flex items-center gap-1">
                    <CheckCircle2 size={13} />
                    پرداخت‌شده تاکنون:
                  </span>
                  <span className="font-mono font-black">{formatPersianPrice(initialPaid)}</span>
                </div>
              )}
              <div className="flex items-center justify-between pt-1.5 border-t border-blue-200/60">
                <span className="text-blue-900 font-black">مانده قابل پرداخت:</span>
                <span className="font-mono font-black text-blue-800 text-sm">{formatPersianPrice(remainingPayable)}</span>
              </div>
            </div>

            {/* سابقه پرداخت‌های قبلی و ابطال پرداخت (v8.0.31، TD-283) */}
            <PayrollPaymentHistory
              payrollId={payroll.id}
              payments={previousPayments}
              loading={loadingPayments}
              initiallyOpen={showHistory || !!dutyRefusal}
              canVoid={canPay}
              voidRefusal={dutyRefusal}
              onVoided={() => { onPaid?.(); onClose(); }}
            />

            {offersPayment ? (
              <>
                {/* فیلد مبلغ پرداختی این نوبت */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700">
                      مبلغ پرداختی این نوبت (ریال) <span className="text-red-500">*</span>
                    </label>
                    {payAmount !== remainingPayable && (
                      <button
                        type="button"
                        onClick={() => setPayAmount(remainingPayable)}
                        className="text-[11px] font-bold text-blue-600 hover:text-blue-800 underline cursor-pointer"
                      >
                        تسویه کل مانده
                      </button>
                    )}
                  </div>
                  <DecimalInput
                    min="1"
                    max={remainingPayable}
                    value={payAmount || ''}
                    onValueChange={(v) => setPayAmount(Number(v) || 0)}
                    placeholder="مبلغ پرداختی..."
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm font-mono font-bold text-slate-900 bg-white outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <RialEquivalent value={payAmount || ''} />
                  {/* پیش‌بینی وضعیت پس از پرداخت */}
                  <div className="mt-1.5 text-[11px] font-bold">
                    {payAmount > remainingPayable ? (
                      <p className="text-rose-600 flex items-center gap-1">
                        <AlertCircle size={12} />
                        مبلغ پرداختی از مانده فیش بیشتر است!
                      </p>
                    ) : isFullSettlement ? (
                      <p className="text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 size={12} />
                        وضعیت پس از ثبت: تسویه کامل فیش (پرداخت‌شده)
                      </p>
                    ) : (
                      <p className="text-amber-700 flex items-center gap-1">
                        <AlertCircle size={12} />
                        وضعیت پس از ثبت: پرداخت جزئی — مانده فیش: {formatPersianPrice(remainingAfterThis)}
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label htmlFor={`${fieldId}-bank-account-id`} className="block text-xs font-bold text-slate-700 mb-1">
                    حساب بانکی / صندوق مبدا <span className="text-red-500">*</span>
                  </label>
                  <select
                    id={`${fieldId}-bank-account-id`}
                    value={bankAccountId}
                    onChange={(e) => setBankAccountId(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">{loadingBanks ? 'در حال بارگذاری...' : '-- انتخاب حساب --'}</option>
                    {bankAccounts.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.title}{b.bankName ? ` (${b.bankName})` : ''}
                      </option>
                    ))}
                  </select>
                  {!loadingBanks && bankAccounts.length === 0 && (
                    <p className="text-[10px] text-rose-600 mt-1">هیچ حساب خزانه‌ای یافت نشد؛ ابتدا در بخش حسابداری ← خزانه یک حساب تعریف کنید.</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor={`${fieldId}-method`} className="block text-xs font-bold text-slate-700 mb-1">روش پرداخت</label>
                    <select
                      id={`${fieldId}-method`}
                      value={method}
                      onChange={(e) => setMethod(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-2 py-2 text-xs bg-white outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {METHOD_OPTIONS.map(m => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor={`${fieldId}-payment-date`} className="block text-xs font-bold text-slate-700 mb-1">تاریخ پرداخت</label>
                    <JalaliDateInput
                      id={`${fieldId}-payment-date`}
                      value={paymentDate}
                      onChange={setPaymentDate}
                      className="w-full border border-slate-300 rounded-xl px-2 py-2 text-xs text-center bg-white outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor={`${fieldId}-payment-reference`} className="block text-xs font-bold text-slate-700 mb-1">شماره مرجع / پیگیری واریز</label>
                  <input
                    id={`${fieldId}-payment-reference`}
                    type="text"
                    placeholder="شماره سند انتقال، چک یا رسید"
                    value={paymentReference}
                    onChange={(e) => setPaymentReference(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono text-left bg-white outline-none focus:ring-2 focus:ring-blue-500"
                    dir="ltr"
                  />
                </div>

                <div>
                  <label htmlFor={`${fieldId}-notes`} className="block text-xs font-bold text-slate-700 mb-1">توضیحات و بابت</label>
                  <textarea
                    id={`${fieldId}-notes`}
                    rows={2}
                    placeholder="توضیحات تکمیلی نوبت پرداخت..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs bg-white outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                  />
                </div>

                <p className="text-[10px] leading-relaxed text-slate-500 flex items-start gap-1.5">
                  <Landmark size={12} className="shrink-0 mt-0.5" />
                  با ثبت پرداخت، تراکنش خزانه و سند حسابداری تسویه به‌صورت اتمیک صادر شده و موجودی بانک و مانده قابل پرداخت فیش به‌روزرسانی می‌گردند.
                </p>
              </>
            ) : (
              <p className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] font-bold text-amber-800">
                {canPay ? dutyRefusal : 'ثبت و ابطال پرداخت فیش مجوز «پرداخت و ابطال پرداخت فیش» را می‌خواهد.'}
              </p>
            )}
          </div>

          <div className="p-4 border-t border-slate-200 flex justify-end gap-2.5 bg-slate-50 shrink-0">
            <button
              type="button"
              onClick={close}
              className="px-4 py-2 border border-slate-300 rounded-xl hover:bg-slate-100 bg-white text-slate-700 text-xs font-bold transition-all cursor-pointer"
            >
              انصراف
            </button>
            {offersPayment && (
              <button
                type="submit"
                disabled={isSaving || !bankAccountId || payAmount <= 0 || payAmount > remainingPayable}
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl font-bold disabled:opacity-50 text-xs shadow-md shadow-emerald-600/20 transition-all cursor-pointer"
              >
                {isSaving ? 'در حال ثبت...' : isFullSettlement ? 'ثبت تسویه کامل' : 'ثبت پرداخت مرحله‌ای'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

export default PayrollPaymentModal;
