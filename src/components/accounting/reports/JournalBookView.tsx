import { BookOpen } from 'lucide-react';
import { formatPersianPrice, formatPersianNumber, formatPersianDate, formatCurrencyLabel, toPersianDigits } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { journalBookPageCount, type JournalBookReport } from '../../../lib/accounting/journalBook';
import { amountDecimalsOf } from '../../../lib/currencyScale';
import { ListStateRow } from '../../common/ListState';
import type { ReadState } from '../../../lib/readState';

/** v9.0.190 (TD-551): ردیف ارزی در نمای همه ارزها به ریال می‌آید و مبلغ خودش با نرخ زیر آن دیده می‌شود */
function OriginalAmount({ amount, currency, rate }: { amount?: number; currency?: string; rate?: number }) {
  if (!amount || !currency || currency === 'IRR' || rate === undefined) return null;
  return (
    <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
      {formatPersianPrice(amount, currency)} × {formatPersianNumber(rate, 4)}
    </div>
  );
}

interface JournalBookViewProps {
  journalLoading: boolean;
  read: ReadState;
  journalBookData: JournalBookReport | null;
  onFetchJournalBook: () => void;
  /** v9.0.227 (TD-561): رفتن به صفحه دیگر همان بازه */
  onPageChange: (page: number) => void;
}

/** v9.0.227 (TD-561): صفحه‌بندی دفتر روزنامه؛ جمع‌های پانویس همه بازه را می‌گیرند */
function JournalBookPager({ report, loading, onPageChange }: { report: JournalBookReport; loading: boolean; onPageChange: (page: number) => void }) {
  const pages = journalBookPageCount(report);
  const page = report.page || 1;
  const first = report.total === 0 ? 0 : (page - 1) * report.limit + 1;
  const last = Math.min(report.total, page * report.limit);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 no-print">
      <span>
        ردیف {formatPersianNumber(first)} تا {formatPersianNumber(last)} از {formatPersianNumber(report.total)} ردیف
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={loading || page <= 1}
          className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-600 disabled:opacity-40"
        >
          صفحه قبل
        </button>
        <span>صفحه {formatPersianNumber(page)} از {formatPersianNumber(pages)}</span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={loading || page >= pages}
          className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-600 disabled:opacity-40"
        >
          صفحه بعد
        </button>
      </div>
    </div>
  );
}

export function JournalBookView({
  journalLoading,
  read,
  journalBookData,
  onFetchJournalBook,
  onPageChange,
}: JournalBookViewProps) {
  const amount = (value: number) => formatPersianPrice(value, undefined, amountDecimalsOf(journalBookData?.reportCurrency));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm no-print">
        <div className="flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-indigo-600" />
          <div>
            <h4 className="font-bold text-slate-900 dark:text-white text-sm">دفتر روزنامه قانونی و رسمی</h4>
            <p className="text-xs text-slate-500">ثبت متوالی ردیف‌های اسناد حسابداری تأییدشده به ترتیب تاریخ و شماره سند</p>
            {journalBookData?.reportCurrency && (
              <p className="text-[11px] text-slate-500">
                مبالغ به {formatCurrencyLabel(journalBookData.reportCurrency)}
                {journalBookData.reportCurrency === 'IRR' ? '؛ ردیف ارزی با نرخ همان ردیف به ریال آمده است' : ''}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onFetchJournalBook}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-lg transition"
          >
            به‌روزرسانی دفتر
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100 dark:bg-slate-700/50 border-b border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-300">
                <th className="py-2.5 px-3 w-12 text-center border-l border-slate-200 dark:border-slate-700">ردیف</th>
                <th className="py-2.5 px-3 w-24 text-center border-l border-slate-200 dark:border-slate-700">تاریخ سند</th>
                <th className="py-2.5 px-3 w-20 text-center border-l border-slate-200 dark:border-slate-700">شماره سند</th>
                <th className="py-2.5 px-3 w-28 text-center border-l border-slate-200 dark:border-slate-700">کد حساب</th>
                <th className="py-2.5 px-4 border-l border-slate-200 dark:border-slate-700">عنوان حساب و تفصیلی</th>
                <th className="py-2.5 px-4 border-l border-slate-200 dark:border-slate-700">شرح ردیف</th>
                <th className="py-2.5 px-3 w-32 text-left border-l border-slate-200 dark:border-slate-700">بدهکار</th>
                <th className="py-2.5 px-3 w-32 text-left border-l border-slate-200 dark:border-slate-700">بستانکار</th>
                <th className="py-2.5 px-3 w-32 text-left">مانده تجمعی</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
              {journalLoading ? (
                <tr>
                  <td colSpan={9} className="text-center py-12 text-slate-400">در حال بارگذاری دفتر روزنامه...</td>
                </tr>
              ) : !journalBookData?.items || journalBookData.items.length === 0 ? (
                <ListStateRow colSpan={9} read={read} failedTitle="دفتر روزنامه از سرور خوانده نشد" empty="سندی در این بازه ثبت نشده است" />
              ) : (
                journalBookData.items.map((item) => (
                  <tr key={`${item.voucherId}-${item.rowNumber}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-750">
                    <td className="py-2 px-3 text-center border-l border-slate-200 dark:border-slate-700 font-mono text-slate-400">
                      {formatPersianNumber(item.rowNumber)}
                    </td>
                    <td className="py-2 px-3 text-center border-l border-slate-200 dark:border-slate-700 font-mono">
                      {formatPersianDate(item.date)}
                    </td>
                    <td className="py-2 px-3 text-center border-l border-slate-200 dark:border-slate-700 font-mono font-bold text-indigo-600">
                      {toPersianDigits(String(item.voucherNumber))}
                    </td>
                    <td className="py-2 px-3 text-center border-l border-slate-200 dark:border-slate-700 font-mono">
                      <CodeText value={item.accountCode} />
                    </td>
                    <td className="py-2 px-4 border-l border-slate-200 dark:border-slate-700">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">{item.accountName}</div>
                      {item.detailedName && (
                        <div className="text-[11px] text-purple-600 dark:text-purple-400">↳ {item.detailedName}</div>
                      )}
                    </td>
                    <td className="py-2 px-4 border-l border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                      {item.description}
                    </td>
                    <td className="py-2 px-3 text-left border-l border-slate-200 dark:border-slate-700 font-mono font-bold text-emerald-600">
                      {item.debit ? amount(item.debit) : '-'}
                      <OriginalAmount amount={item.originalDebit} currency={item.currency} rate={item.exchangeRate} />
                    </td>
                    <td className="py-2 px-3 text-left border-l border-slate-200 dark:border-slate-700 font-mono font-bold text-rose-600">
                      {item.credit ? amount(item.credit) : '-'}
                      <OriginalAmount amount={item.originalCredit} currency={item.currency} rate={item.exchangeRate} />
                    </td>
                    <td className="py-2 px-3 text-left font-mono font-bold text-slate-700 dark:text-slate-300">
                      {amount(item.runningBalance)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {journalBookData?.items && journalBookData.items.length > 0 && (
              <tfoot>
                <tr className="bg-slate-100 dark:bg-slate-700/80 font-black text-slate-900 dark:text-white border-t-2 border-slate-300 dark:border-slate-600">
                  <td colSpan={6} className="py-3 px-4 text-center border-l border-slate-300 dark:border-slate-600">
                    جمع کل دفتر روزنامه در بازه ({formatPersianNumber(journalBookData.vouchersCount)} سند)
                  </td>
                  <td className="py-3 px-3 text-left border-l border-slate-300 dark:border-slate-600 font-mono text-emerald-700 dark:text-emerald-300">
                    {amount(journalBookData.totalDebit)}
                  </td>
                  <td className="py-3 px-3 text-left border-l border-slate-300 dark:border-slate-600 font-mono text-rose-700 dark:text-rose-300">
                    {amount(journalBookData.totalCredit)}
                  </td>
                  <td className="py-3 px-3 text-left font-mono">
                    {journalBookData.isBalanced ? 'تراز' : 'مغایرت'}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {journalBookData && journalBookData.total > 0 && (
          <JournalBookPager report={journalBookData} loading={journalLoading} onPageChange={onPageChange} />
        )}
      </div>
    </div>
  );
}
