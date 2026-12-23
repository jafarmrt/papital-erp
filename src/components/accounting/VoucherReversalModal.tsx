import React, { useState, useId } from 'react';
import { RotateCcw, AlertTriangle, ArrowRightLeft, Calendar, FileText, CheckCircle2, Sparkles } from 'lucide-react';
import { formatPersianNumber, getTodayIsoDate } from '../../utils';
import { CodeText } from '../common/CodeText';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { Modal } from '../common/Modal';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import type { JournalVoucher } from '../../types';
import { JalaliDateInput } from '../common/JalaliDateInput';
import { voucherShownTotal } from '../../lib/accounting/voucherPrintAmounts';
import toast from 'react-hot-toast';

interface VoucherReversalModalProps {
  isOpen: boolean;
  onClose: () => void;
  voucher: JournalVoucher | null;
  onConfirm: (voucherId: number, reason: string, date: string) => Promise<void>;
  /** v12: holder of `accounting.vouchers_approve`; without it the reversal is saved as a draft that another user approves */
  canApprove?: boolean;
}

const COMMON_REVERSAL_REASONS = [
  'خطا در مبلغ یا ارقام',
  'ثبت فاکتور یا رسید تکراری',
  'اشتباه در انتخاب حساب معین یا تفصیلی',
  'انصراف مشتری یا ابطال معامله',
  'اصلاحیه و تعدیلات پایان دوره مالی',
];

export function VoucherReversalModal({
  isOpen,
  onClose,
  voucher,
  onConfirm,
  canApprove = true,
}: VoucherReversalModalProps) {
  const fieldId = useId();
  const rial = useRialDisplay();
  const [date, setDate] = useState(() => getTodayIsoDate());
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const close = useAskBeforeClose(onClose, { date, reason }, { open: isOpen });
  if (!isOpen || !voucher) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      toast.error('لطفاً دلیل برگشت سند را وارد کنید یا یکی از دلایل آماده را انتخاب کنید');
      return;
    }

    setIsSubmitting(true);
    try {
      await onConfirm(voucher.id, reason.trim(), date.trim());
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'خطا در صدور سند برگشتی');
    } finally {
      setIsSubmitting(false);
    }
  };

  const safeItems = Array.isArray(voucher.items) ? voucher.items : [];
  const total = voucherShownTotal(voucher);

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title="صدور سند برگشتی (ابطال سند)"
      subtitle="بی‌اثر کردن سند در دفاتر کل و حفظ سلامت حساب‌ها با صدور خودکار سند معکوس"
      badge={
        <span className="text-xs font-mono bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300 px-2 py-0.5 rounded-full font-bold">
          سند شماره #{formatPersianNumber(voucher.voucherNumber)}
        </span>
      }
      icon={<RotateCcw className="w-5 h-5" />}
      size="lg"
      headerClassName="bg-amber-50/60 dark:bg-amber-950/30"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Explanation Banner */}
        <div className="flex items-start gap-3 p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-xl text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <span className="font-bold">حفظ سلامت دفاتر مالی:</span> بر اساس استانداردهای رسمی حسابداری، اسناد تأییدشده برای پیشگیری از ناهماهنگی دفاتر، مستقیماً حذف نمی‌شوند؛ بلکه با صدور یک سند برگشتی متوازن، ردیف‌های بدهکار و بستانکار خنثی شده و سند اصلی بدون ایجاد مغایرت، ابطال می‌گردد.
          </div>
        </div>

        {!canApprove && (
          <p role="note" className="p-3.5 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 rounded-xl text-xs font-bold leading-relaxed text-sky-900 dark:text-sky-200">
            شما مجوز تأیید سند ندارید؛ سند برگشتی پیش‌نویس ثبت می‌شود و سند اصلی تا تأیید کاربر دیگر سر جایش می‌ماند.
          </p>
        )}

          {/* Details & Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor={`${fieldId}-date`} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-indigo-500" />
                <span>تاریخ ثبت سند برگشتی</span>
              </label>
              <JalaliDateInput
                id={`${fieldId}-date`}
                value={date}
                onChange={setDate}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-slate-900 dark:text-white font-mono focus:ring-2 focus:ring-indigo-500 outline-none"
                containerClassName="w-full"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                مبلغ کل مورد برگشت
              </label>
              <div className="w-full px-3 py-2 text-xs bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono font-bold text-slate-800 dark:text-slate-200">
                {rial.money(total.amount, total.currency)}
              </div>
            </div>
          </div>

          {/* Reason Section with Quick-select Chips */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-indigo-500" />
                <span>علت ابطال و صدور سند برگشتی (الزامی)</span>
              </label>
              <span className="text-[11px] text-slate-400 flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-amber-500" />
                <span>انتخاب سریع با یک کلیک:</span>
              </span>
            </div>

            {/* Quick Reason Chips */}
            <div className="flex flex-wrap gap-1.5 mb-2">
              {COMMON_REVERSAL_REASONS.map((r, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setReason(r)}
                  className={`text-[11px] px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                    reason === r
                      ? 'bg-amber-100 border-amber-400 text-amber-900 font-bold dark:bg-amber-950/70 dark:border-amber-600 dark:text-amber-200'
                      : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-750 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>

            <textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="توضیح کوتاه علت ابطال سند، یا یکی از موارد فوق را کلیک کنید..."
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 outline-none"
              required
            />
          </div>

          {/* Inverted Rows Preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
              <span className="flex items-center gap-1.5">
                <ArrowRightLeft className="w-3.5 h-3.5 text-amber-600" />
                <span>پیش‌نمایش جابجایی ردیف‌های بدهکار و بستانکار در سند جدید:</span>
              </span>
              <span className="text-[11px] text-slate-400 font-normal">
                ({formatPersianNumber(safeItems.length)} ردیف)
              </span>
            </div>

            <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden text-xs">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[11px] border-b border-slate-200 dark:border-slate-700">
                    <th className="py-2 px-2.5">عنوان حساب</th>
                    <th className="py-2 px-2.5 text-left text-rose-600 dark:text-rose-400">بدهکار قبلی ← بستانکار جدید</th>
                    <th className="py-2 px-2.5 text-left text-emerald-600 dark:text-emerald-400">بستانکار قبلی ← بدهکار جدید</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {safeItems.map((item, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-2.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {item.accountName || <CodeText value={item.accountCode} />}
                        </div>
                        {item.detailedName && (
                          <div className="text-[10px] text-slate-400">{item.detailedName}</div>
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-left font-mono text-slate-600 dark:text-slate-300">
                        {item.debit > 0 ? (
                          <span className="font-bold text-amber-600 dark:text-amber-400">
                            {rial.money(item.debit, item.currency || voucher.currency)} (بستانکار)
                          </span>
                        ) : '-'}
                      </td>
                      <td className="py-2 px-2.5 text-left font-mono text-slate-600 dark:text-slate-300">
                        {item.credit > 0 ? (
                          <span className="font-bold text-emerald-600 dark:text-emerald-400">
                            {rial.money(item.credit, item.currency || voucher.currency)} (بدهکار)
                          </span>
                        ) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Modal Footer Buttons */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={close}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-1.5 px-5 py-2.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl transition shadow-md shadow-amber-900/20 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isSubmitting ? 'در حال ثبت سند برگشتی...' : canApprove ? 'تأیید و صدور سند برگشتی (ابطال سند)' : 'ثبت پیش‌نویس سند برگشتی'}</span>
            </button>
          </div>
        </form>
    </Modal>
  );
}
