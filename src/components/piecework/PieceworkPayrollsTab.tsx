import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Printer, Trash2, BookOpen, RefreshCw, Wallet, Info, Pencil, FileSpreadsheet, Gift } from 'lucide-react';
import type { PieceworkPayroll, UpdatePayrollStatus } from '../../types';
import { formatPersianDate, formatPersianCode } from '../../utils';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { usePieceworkPermissions } from '../../hooks/usePieceworkPermissions';
import { useViewerIdentity } from '../../contexts/AuthContext';
import { payrollDutyRefusal } from '../../lib/payroll/payrollDuties';
import { fetchJson } from '../../api';
import { PayrollPaymentModal } from './PayrollPaymentModal';
import { PayrollStatusCell, StatusChip } from './PayrollStatusCell';
import { PayrollDraftEditModal } from './PayrollDraftEditModal';
import { PayrollStatutoryReportModal } from './PayrollStatutoryReportModal';
import { PayrollEidiModal } from './PayrollEidiModal';
import { PayrollEidiReportModal } from './PayrollEidiReportModal';
import { idempotentReplayMessage, isIdempotentReplay } from '../../lib/idempotentReplay';
import { ListStateRow } from '../common/ListState';
import type { ReadState } from '../../lib/readState';

interface PieceworkPayrollsTabProps {
  payrollsList: PieceworkPayroll[];
  /** the read behind the list */
  read: ReadState;
  onOpenPayrollModal: () => void;
  onViewPayslip: (id: number) => void;
  onUpdateStatus: UpdatePayrollStatus;
  onDeletePayroll: (id: number) => void;
  onReload?: () => void;
  /** پس از صدور سند فیش: فهرست فیش‌ها و حافظه سندهای حسابداری دوباره خوانده می‌شوند (OBS-R2-104؛ پیش‌تر کل صفحه بارگذاری دوباره می‌شد) */
  onVoucherSynced?: () => void;
  /** v10.0.222 (TD-1089): پرسنل برای فیش عیدی */
  personnelSelectOptions?: { value: string; label: string }[];
}

export function PieceworkPayrollsTab({
  payrollsList,
  read,
  onOpenPayrollModal,
  onViewPayslip,
  onUpdateStatus,
  onDeletePayroll,
  onReload,
  onVoucherSynced,
  personnelSelectOptions = []
}: PieceworkPayrollsTabProps) {
  const rial = useRialDisplay();
  const curLbl = rial.label;
  // v9.0.320 (TD-805): صدور، تأیید، سند و ابطال فیش با «محاسبه و صدور فیش حقوقی»؛ پرداخت با «پرداخت و ابطال پرداخت فیش»
  const { canIssuePayroll } = usePieceworkPermissions();
  const viewer = useViewerIdentity();
  const [syncingId, setSyncingId] = useState<number | null>(null);
  // V10-4.4: پرداخت فقط از مودال خزانه‌ای
  const [paymentTarget, setPaymentTarget] = useState<PieceworkPayroll | null>(null);
  // v10.0.200 (TD-1242): ویرایش فیش پیش‌نویس
  const [editTarget, setEditTarget] = useState<PieceworkPayroll | null>(null);
  // v10.0.211 (TD-1088): فهرست ماهانه بیمه و مالیات
  const [isReportOpen, setIsReportOpen] = useState(false);
  // v10.0.222 (TD-1089): فیش عیدی و گزارش «عیدی سال»
  const [eidiOpen, setEidiOpen] = useState<'issue' | 'report' | null>(null);

  const handleSyncVoucher = async (payrollId: number) => {
    try {
      setSyncingId(payrollId);
      const res = await fetchJson(`/piecework/payrolls/${payrollId}/sync-voucher`, {
        method: 'POST',
        acceptReplay: true,
      });
      if (res && res.voucher) {
        toast.success(`سند حسابداری به شماره ${formatPersianCode(res.voucher.voucherNumber)} با موفقیت ثبت/همگام شد.`);
        (onVoucherSynced ?? onReload)?.();
      } else if (isIdempotentReplay(res)) {
        // v10.2.34 (#351 review L1): a repeat of a sync that already ran has no voucher; the list shows it
        toast(idempotentReplayMessage(res), { icon: 'ℹ️' });
        (onVoucherSynced ?? onReload)?.();
      }
    } catch (err: any) {
      toast.error(err.message || 'خطا در ثبت سند حسابداری فیش');
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Action Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-black text-slate-900">لیست فیش‌های حقوقی و تسویه‌های دوره‌ای</h3>
          <p className="text-[11px] text-slate-500">
            فیش‌های رسمی صادرشده بر اساس تجمیع ردیف‌های کارکرد پرسنل و صدور خودکار سند حسابداری
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
        <button type="button" onClick={() => setIsReportOpen(true)}
          className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
          <FileSpreadsheet size={16} />
          <span>فهرست بیمه و مالیات</span>
        </button>
        <button type="button" onClick={() => setEidiOpen('report')}
          className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
          <FileSpreadsheet size={16} />
          <span>عیدی سال</span>
        </button>
        {canIssuePayroll && (
          <button type="button" onClick={() => setEidiOpen('issue')}
            className="px-4 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
            <Gift size={16} />
            <span>صدور فیش عیدی</span>
          </button>
        )}
        {canIssuePayroll && (
          <button
            onClick={onOpenPayrollModal}
            className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 active:scale-98 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Plus size={16} />
            <span>صدور فیش حقوقی جدید</span>
          </button>
        )}
        </div>
      </div>
      {isReportOpen && <PayrollStatutoryReportModal onClose={() => setIsReportOpen(false)} />}
      {eidiOpen === 'report' && <PayrollEidiReportModal onClose={() => setEidiOpen(null)} />}
      {eidiOpen === 'issue' && <PayrollEidiModal personnelSelectOptions={personnelSelectOptions} onClose={() => setEidiOpen(null)} onIssued={() => onReload?.()} />}

      {/* Payrolls Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black">
                <th className="p-3">شماره فیش</th>
                <th className="p-3">نام پرسنل</th>
                <th className="p-3">بازه زمانی</th>
                <th className="p-3 text-center">{`مبلغ کارکرد (${curLbl})`}</th>
                <th className="p-3 text-center">{`پاداش / مزایا (${curLbl})`}</th>
                <th className="p-3 text-center">{`کسورات (${curLbl})`}</th>
                {/* v9.0.328 (TD-815): بی این ستون «کارکرد + پاداش − کسورات» با «خالص» نمی‌خواند */}
                <th className="p-3 text-center">{`کسر مساعده و حساب جاری (${curLbl})`}</th>
                <th className="p-3 text-center">{`خالص پرداختی (${curLbl})`}</th>
                <th className="p-3 text-center">وضعیت پرداخت</th>
                <th className="p-3 text-center">سند حسابداری</th>
                <th className="p-3 text-center">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-bold">
              {payrollsList.length === 0 ? (
                <ListStateRow colSpan={11} read={read} failedTitle="فیش‌های حقوقی از سرور خوانده نشد" empty="هنوز فیش حقوقی صادر نشده است." />
              ) : (
                payrollsList.map((payroll) => {
                  const isPaid = payroll.status === 'paid';
                  const isPartiallyPaid = payroll.status === 'partially_paid';
                  const paidAmount = Number(payroll.paidAmount ?? (payroll as any).paid_amount ?? 0);
                  const remainingAmount = Math.max(0, Number(payroll.netPayable || 0) - paidAmount);
                  const isSyncing = syncingId === payroll.id;
                  // V1.3.4: ردیف توضیحی حقوق ثابت در خود لیست
                  const fixedAmount = Number((payroll as any).totalFixedAmount || 0);
                  const dedupNote = (payroll.notes || '')
                    .split(' | ')
                    .find((seg: string) => seg.includes('حقوق ثابت')) || '';
                  const hasFixedRow = fixedAmount > 0 || dedupNote !== '';

                  return (
                    <React.Fragment key={payroll.id}>
                    <tr className="hover:bg-slate-50/80 transition-all text-slate-700">
                      <td className="p-3 font-mono font-black text-slate-900">{formatPersianCode(payroll.payrollNumber)}</td>
                      <td className="p-3 font-black text-slate-900">{payroll.personnelName}</td>
                      <td className="p-3 font-mono text-slate-600">
                        {formatPersianDate(payroll.startDate)} تا {formatPersianDate(payroll.endDate)}
                      </td>
                      <td className="p-3 text-center font-mono text-slate-700">
                        {rial.number(payroll.totalPieceworkAmount)}
                      </td>
                      <td className="p-3 text-center font-mono text-emerald-600">
                        +{rial.number(payroll.totalBonuses || 0)}
                      </td>
                      <td className="p-3 text-center font-mono text-rose-600">
                        -{rial.number(payroll.totalDeductions || 0)}
                      </td>
                      <td className="p-3 text-center font-mono text-indigo-600">-{rial.number((Number(payroll.advanceDeduction) || 0) + (Number(payroll.runningAccountDeduction) || 0))}</td>
                      <td className="p-3 text-center font-mono text-blue-700 font-black text-sm">
                        {rial.number(payroll.netPayable)}
                      </td>
                      <td className="p-3 text-center">
                        <PayrollStatusCell
                          payroll={payroll}
                          paidAmount={paidAmount}
                          remainingAmount={remainingAmount}
                          onApprove={() => onUpdateStatus(payroll, 'approved')}
                          onOpenPayment={() => setPaymentTarget(payroll)}
                        />
                      </td>
                      <td className="p-3 text-center">
                        {payroll.voucherNumber ? (
                          <span
                            className="px-2.5 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg text-[10px] inline-flex items-center gap-1 font-mono font-bold"
                            title={`سند شماره ${formatPersianCode(payroll.voucherNumber)}`}
                          >
                            <BookOpen size={12} />
                            سند #{formatPersianCode(payroll.voucherNumber)}
                          </span>
                        ) : !canIssuePayroll ? (
                          <StatusChip label="بی سند" />
                        ) : (
                          <button
                            onClick={() => handleSyncVoucher(payroll.id)}
                            disabled={isSyncing}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 border border-slate-200 hover:border-indigo-200 rounded-lg text-[10px] inline-flex items-center gap-1 cursor-pointer transition-all disabled:opacity-50"
                            title="صدور یا همگام‌سازی سند حسابداری"
                          >
                            <RefreshCw size={11} className={isSyncing ? 'animate-spin' : ''} />
                            <span>{isSyncing ? 'در حال ثبت...' : 'ثبت سند حسابداری'}</span>
                          </button>
                        )}
                      </td>
                      <td className="p-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            onClick={() => onViewPayslip(payroll.id)}
                            title="مشاهده و چاپ فیش"
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
                          >
                            <Printer size={16} />
                          </button>
                          {canIssuePayroll && payroll.status === 'draft' && (
                            <button onClick={() => setEditTarget(payroll)} title="ویرایش فیش پیش‌نویس" aria-label="ویرایش فیش پیش‌نویس" className="p-1.5 text-amber-600 hover:bg-amber-50 rounded-lg cursor-pointer">
                              <Pencil size={16} />
                            </button>
                          )}
                          {canIssuePayroll && (
                            <button
                              onClick={() => onDeletePayroll(payroll.id)}
                              disabled={isPaid || isPartiallyPaid}
                              title={isPaid || isPartiallyPaid ? "فیش‌های دارای پرداخت خزانه‌ای قابل حذف نیستند (ابتدا پرداخت را از سابقهٔ پرداخت همین فیش ابطال کنید)" : "ابطال فیش"}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-30 disabled:cursor-not-allowed rounded-lg cursor-pointer transition-colors"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {hasFixedRow && (
                      <tr className="bg-indigo-50/40">
                        <td colSpan={11} className="p-2.5 border-b border-indigo-100">
                          <div className="flex flex-col gap-0.5">
                            {fixedAmount > 0 && (
                              <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-800">
                                <Wallet size={12} className="shrink-0" />
                                <span>
                                  سهم حقوق ثابت ماهانه این فیش: <span className="font-mono">+{rial.amount(fixedAmount)}</span> — بابت حقوق پایه ثبت‌شده در پرونده پرسنلی
                                </span>
                              </div>
                            )}
                            {dedupNote && (
                              <div className="flex items-center gap-1.5 text-[10px] font-bold text-amber-700">
                                <Info size={11} className="shrink-0" />
                                <span>{dedupNote}</span>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* V10-4.4: مودال پرداخت خزانه‌ای */}
      <PayrollPaymentModal
        payroll={paymentTarget ? {
          id: paymentTarget.id,
          payrollNumber: paymentTarget.payrollNumber,
          netPayable: paymentTarget.netPayable,
          // v8.0.31: بدون مبلغ پرداخت‌شده، مانده فیش نیمه‌پرداخت کل خالص نمایش داده می‌شد
          paidAmount: paymentTarget.paidAmount,
          status: paymentTarget.status
        } : null}
        dutyRefusal={paymentTarget ? payrollDutyRefusal(paymentTarget, viewer, 'pay')?.message : undefined}
        onClose={() => setPaymentTarget(null)}
        onPaid={() => onReload?.()}
      />
      <PayrollDraftEditModal payroll={editTarget} onClose={() => setEditTarget(null)} onSaved={() => onReload?.()} />
    </div>
  );
}
