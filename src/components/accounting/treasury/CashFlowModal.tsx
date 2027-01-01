import React, { useState, useEffect, useEffectEvent } from 'react';
import { TrendingUp, X } from 'lucide-react';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { formatPersianNumber } from '../../../utils';
import { useCashFlowReport } from '../../../hooks/accounting/useTreasuryQueries';
import { DialogLayer } from '../../common/DialogLayer';
import { CashFlowCurrencySection } from './CashFlowCurrencySection';

interface CashFlowModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CashFlowModal: React.FC<CashFlowModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  // گزارش با React Query: بازه تاریخ بخشی از کلید است و بستن مودال درخواست در جریان را لغو می‌کند
  const { data: report, loading: isLoading, run, reset } = useCashFlowReport();

  const fetchReport = (start?: string, end?: string) => {
    void run({ startDate: start || undefined, endDate: end || undefined });
  };

  // Opening the window fetches the report of the dates on screen; closing it forgets the report. A date change waits for
  // the button (10.3, ARCH review finding 4: an effect event reads the dates of the latest render)
  const onOpenChange = useEffectEvent((open: boolean) => {
    if (open) {
      fetchReport(dateFrom, dateTo);
    } else {
      reset();
    }
  });
  useEffect(() => {
    onOpenChange(isOpen);
  }, [isOpen]);

  if (!isOpen) return null;
  const currencies = Array.isArray(report?.currencies) ? report.currencies : [];

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <DialogLayer onClose={onClose} />
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl max-w-5xl w-full p-6 border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-slate-900 dark:text-white text-base flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-indigo-600" />
            گزارش جریان وجوه نقد (صورت گردش نقدینگی)
          </h3>
          <button aria-label="بستن"
            onClick={onClose}
            className="text-slate-500 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X size={18} />
          </button>
        </div>

        {/* Date Filters */}
        <div className="flex flex-wrap items-center gap-3 mb-4 p-3 bg-slate-50 dark:bg-slate-700/40 rounded-xl border border-slate-200 dark:border-slate-600">
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-600 dark:text-slate-400">از تاریخ:</span>
            <JalaliDateInput ariaLabel="از تاریخ"
              value={dateFrom}
              onChange={setDateFrom}
              className="px-2 py-1 text-xs bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-center"
              containerClassName="inline-block"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-600 dark:text-slate-400">تا تاریخ:</span>
            <JalaliDateInput ariaLabel="تا تاریخ"
              value={dateTo}
              onChange={setDateTo}
              className="px-2 py-1 text-xs bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-center"
              containerClassName="inline-block"
            />
          </div>
          <button
            onClick={() => fetchReport(dateFrom, dateTo)}
            disabled={isLoading}
            className="px-3 py-1.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg transition cursor-pointer disabled:opacity-50 mr-auto"
          >
            {isLoading ? 'در حال دریافت...' : 'نمایش گزارش'}
          </button>
        </div>

        {isLoading ? (
          <div className="py-12 text-center text-xs text-slate-500">در حال محاسبه و تجمیع داده‌های جریان نقد...</div>
        ) : report ? (
          <div className="space-y-6">
            <p className="text-xs leading-6 text-slate-500 dark:text-slate-400">
              ورودی و خروجی، پولی است که در این بازه به حساب‌ها رسیده یا از آن‌ها رفته است؛ چک در روز وصول شمرده می‌شود و ردیف باطل‌شده در روز ابطال از همان ستون کم می‌شود. اگر «تا تاریخ» خالی باشد، مانده پایان همان مانده حساب در صفحه خزانه است.
            </p>
            {currencies.map(group => (
              <CashFlowCurrencySection key={group.currency} group={group} titled={currencies.length > 1} />
            ))}
            {currencies.length === 0 && <div className="py-8 text-center text-xs text-slate-500">تا پایان این بازه هیچ حساب بانک یا صندوقی باز نبوده است.</div>}
            {report.withoutAccount > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                {formatPersianNumber(report.withoutAccount)} دریافت، پرداخت یا چک قدیمیِ این بازه به هیچ حسابی وصل نیست و در این گزارش نیامده است.
              </p>
            )}
          </div>
        ) : (
          <div className="py-8 text-center text-xs text-slate-500">گزارش خوانده نشد؛ «نمایش گزارش» را دوباره بزنید.</div>
        )}

        <div className="flex justify-end mt-4 pt-3 border-t border-slate-200 dark:border-slate-700">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold border border-slate-200 dark:border-slate-600 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
          >
            بستن
          </button>
        </div>
      </div>
    </div>
  );
};
