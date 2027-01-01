import { Printer, Trash2, BookOpen, RefreshCw, Wallet, Info, Pencil } from 'lucide-react';
import type { PieceworkPayroll } from '../../types';
import { formatPersianDate, formatPersianCode } from '../../utils';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { usePieceworkPermissions } from '../../hooks/usePieceworkPermissions';
import type { PayrollSelection } from '../../hooks/usePayrollSelection';
import { PayrollStatusCell, StatusChip } from './PayrollStatusCell';

interface PieceworkPayrollRowProps {
  payroll: PieceworkPayroll;
  /** v12, request 22: the ticks of «تأیید انتخاب‌شده‌ها» */
  selection: PayrollSelection;
  isSyncing: boolean;
  onApprove: () => void;
  onOpenPayment: () => void;
  onSyncVoucher: () => void;
  onView: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

/** One payslip of the payslips list, with the line of its fixed salary under it */
export function PieceworkPayrollRow({ payroll, selection, isSyncing, onApprove, onOpenPayment, onSyncVoucher, onView, onEdit, onDelete }: PieceworkPayrollRowProps) {
  const rial = useRialDisplay();
  // v9.0.320 (TD-805): صدور، تأیید، سند و ابطال فیش با «محاسبه و صدور فیش حقوقی»؛ پرداخت با «پرداخت و ابطال پرداخت فیش»
  const { canIssuePayroll } = usePieceworkPermissions();
  const isPaid = payroll.status === 'paid';
  const isPartiallyPaid = payroll.status === 'partially_paid';
  const paidAmount = Number(payroll.paidAmount ?? payroll.paid_amount ?? 0);
  const remainingAmount = Math.max(0, Number(payroll.netPayable || 0) - paidAmount);
  // V1.3.4: ردیف توضیحی حقوق ثابت در خود لیست
  const fixedAmount = Number(payroll.totalFixedAmount || 0);
  const dedupNote = (payroll.notes || '')
    .split(' | ')
    .find((seg: string) => seg.includes('حقوق ثابت')) || '';
  const hasFixedRow = fixedAmount > 0 || dedupNote !== '';

  return (
    <>
    <tr className="hover:bg-slate-50/80 transition-all text-slate-700">
      {selection.enabled && (
        <td className="p-3 text-center">
          {payroll.status === 'draft' && (
            <input type="checkbox" checked={selection.isSelected(payroll)} disabled={!selection.canSelect(payroll) || selection.approving}
              onChange={e => selection.toggle(payroll, e.target.checked)} aria-label={`انتخاب فیش ${formatPersianCode(payroll.payrollNumber)} برای تأیید`} className="w-4 h-4 cursor-pointer disabled:cursor-not-allowed" />
          )}
        </td>
      )}
      <td className="p-3 font-mono font-black text-slate-900">{formatPersianCode(payroll.payrollNumber)}</td>
      <td className="p-3 font-black text-slate-900">{payroll.personnelName}</td>
      <td className="p-3 font-mono text-slate-600">
        {formatPersianDate(payroll.startDate)} تا {formatPersianDate(payroll.endDate)}
      </td>
      <td className="p-3 text-center font-mono text-slate-700">
        {rial.number(payroll.totalPieceworkAmount)}
      </td>
      <td className="p-3 text-center font-mono text-emerald-700">
        +{rial.number((Number(payroll.totalBonuses) || 0) + (Number(payroll.salesCommission) || 0))}
        {(Number(payroll.salesCommission) || 0) > 0 && <span className="block text-[11px]">{`پورسانت: ${rial.number(payroll.salesCommission ?? 0)}`}</span>}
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
          onApprove={onApprove}
          onOpenPayment={onOpenPayment}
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
            onClick={onSyncVoucher}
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
            onClick={onView}
            title="مشاهده و چاپ فیش"
            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
          >
            <Printer size={16} />
          </button>
          {canIssuePayroll && payroll.status === 'draft' && (
            <button onClick={onEdit} title="ویرایش فیش پیش‌نویس" aria-label="ویرایش فیش پیش‌نویس" className="p-1.5 text-amber-600 hover:bg-amber-50 rounded-lg cursor-pointer">
              <Pencil size={16} />
            </button>
          )}
          {canIssuePayroll && (
            <button
              onClick={onDelete}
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
        <td colSpan={selection.enabled ? 12 : 11} className="p-2.5 border-b border-indigo-100">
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
    </>
  );
}
