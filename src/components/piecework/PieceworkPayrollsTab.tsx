import { useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, FileSpreadsheet, Gift, CalendarCheck, CheckCircle2 } from 'lucide-react';
import type { PieceworkPayroll, UpdatePayrollStatus } from '../../types';
import { formatPersianCode, formatPersianNumber } from '../../utils';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { usePieceworkPermissions } from '../../hooks/usePieceworkPermissions';
import { useViewerIdentity } from '../../contexts/AuthContext';
import { payrollDutyRefusal } from '../../lib/payroll/payrollDuties';
import { fetchJson } from '../../api';
import { PayrollPaymentModal } from './PayrollPaymentModal';
import { PieceworkPayrollRow } from './PieceworkPayrollRow';
import { PayrollMonthIssueModal } from './PayrollMonthIssueModal';
import { usePayrollSelection } from '../../hooks/usePayrollSelection';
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
  // v12, request 22: the month's payslips together, and the ticks of «تأیید انتخاب‌شده‌ها»
  const [monthOpen, setMonthOpen] = useState(false);
  const selection = usePayrollSelection(payrollsList, () => onReload?.());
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
          <button type="button" onClick={() => setMonthOpen(true)}
            className="px-4 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
            <CalendarCheck size={16} />
            <span>صدور فیش‌های ماه</span>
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

      {monthOpen && <PayrollMonthIssueModal onClose={() => setMonthOpen(false)} onIssued={() => onReload?.()} />}

      {selection.selected.length > 0 && (
        <div className="bg-indigo-50 p-3 rounded-2xl border border-indigo-200 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-bold text-indigo-900">{`${formatPersianNumber(selection.selected.length)} فیش انتخاب شده، جمع خالص ${rial.amount(selection.totalNet)}`}</p>
          <button type="button" onClick={() => void selection.approve()} disabled={selection.approving}
            className="px-4 py-2 bg-indigo-700 hover:bg-indigo-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
            <CheckCircle2 size={16} />
            <span>{selection.approving ? 'در حال تأیید...' : 'تأیید انتخاب‌شده‌ها'}</span>
          </button>
        </div>
      )}

      {/* Payrolls Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black">
                {selection.enabled && (
                  <th className="p-3 text-center">
                    <input type="checkbox" aria-label="انتخاب همهٔ فیش‌های پیش‌نویس" disabled={selection.selectable.length === 0 || selection.approving}
                      checked={selection.selectable.length > 0 && selection.selected.length === selection.selectable.length} onChange={e => selection.toggleAll(e.target.checked)} className="w-4 h-4 cursor-pointer" />
                  </th>
                )}
                <th className="p-3">شماره فیش</th>
                <th className="p-3">نام پرسنل</th>
                <th className="p-3">بازه زمانی</th>
                <th className="p-3 text-center">{`مبلغ کارکرد (${curLbl})`}</th>
                <th className="p-3 text-center">{`پاداش و پورسانت (${curLbl})`}</th>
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
                <ListStateRow colSpan={selection.enabled ? 12 : 11} read={read} failedTitle="فیش‌های حقوقی از سرور خوانده نشد" empty="هنوز فیش حقوقی صادر نشده است." />
              ) : (
                payrollsList.map(payroll => (
                  <PieceworkPayrollRow key={payroll.id} payroll={payroll} selection={selection} isSyncing={syncingId === payroll.id}
                    onApprove={() => onUpdateStatus(payroll, 'approved')} onOpenPayment={() => setPaymentTarget(payroll)} onSyncVoucher={() => void handleSyncVoucher(payroll.id)}
                    onView={() => onViewPayslip(payroll.id)} onEdit={() => setEditTarget(payroll)} onDelete={() => onDeletePayroll(payroll.id)} />
                ))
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
