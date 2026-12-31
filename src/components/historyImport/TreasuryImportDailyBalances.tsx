import type { TreasuryImportAccountDays } from '../../lib/historyImport/treasuryHistoryImport';
import { formatPersianCode, formatPersianNumber, formatPersianPrice, isoToJalaliDate } from '../../utils';

/**
 * v12 history import, request 19: the balance of each account at the end of every day of the file, as if every row went
 * through, so the user sees on which day the money first runs out and by how much. It accepts and refuses nothing.
 */
interface Props {
  accounts: TreasuryImportAccountDays[];
  /** ticks changed since the preview these figures come from */
  outdated: boolean;
  bankTitle: (id: number) => string;
  /** a rial amount in the unit the app shows rials in */
  rialText: (amount: string) => string;
}

const dayText = (iso: string) => formatPersianCode(isoToJalaliDate(iso));

export function TreasuryImportDailyBalances({ accounts, outdated, bankTitle, rialText }: Props) {
  if (accounts.length === 0) return null;
  // an account that runs out of money comes first, opened
  const ordered = [...accounts].sort((a, b) => Number(!!b.shortfall) - Number(!!a.shortfall));
  return (
    <section aria-label="ماندهٔ روزانهٔ حساب‌ها" className="space-y-2 text-xs">
      <h3 className="font-bold text-slate-700 dark:text-slate-200">ماندهٔ روزانهٔ حساب‌ها</h3>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        همهٔ ردیف‌های آمادهٔ این ماه حساب شده‌اند، حتی ردیفی که برای کمبود مانده رد شده است. این جدول فقط برای دیدن است.
        {outdated && ' پس از تیک‌های تازه، دوباره «پیش‌نمایش» را بزنید تا این مانده‌ها هم تازه شوند.'}
      </p>
      {ordered.map(account => {
        const { shortfall, lowest, days, opening, leftOut } = account;
        const amount = (value: string) => (account.currency === 'IRR' ? rialText(value) : formatPersianPrice(value, account.currency, 4));
        return (
          <details key={account.bankAccountId} open={!!shortfall} className="rounded-lg border border-slate-200 dark:border-slate-700">
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 p-2">
              <span className="font-bold">{bankTitle(account.bankAccountId)}</span>
              <span>ماندهٔ اول: {amount(opening)}</span>
              {lowest && <span>کمترین مانده: {amount(lowest.balance)} در {dayText(lowest.date)}</span>}
              {shortfall
                ? <span className="font-bold text-rose-600">اولین روز کمبود: {dayText(shortfall.date)}، {amount(shortfall.amount)} کم است</span>
                : leftOut > 0
                  ? <span className="text-amber-700 dark:text-amber-400">با ردیف‌های شمرده‌شده کمبودی ندارد</span>
                  : <span className="text-emerald-700 dark:text-emerald-400">کمبودی ندارد</span>}
            </summary>
            {leftOut > 0 && (
              <p className="px-2 pb-1 text-[11px] text-amber-700 dark:text-amber-400">
                {formatPersianNumber(leftOut)} ردیف این حساب در این مانده‌ها نیست، چون شبیه یک ثبت قبلی یا ردیف دیگری از همین پرونده است، تاریخش پیش از آخرین گردش حساب است یا خودش ایراد دارد؛ دلیل هر کدام در جدول ردیف‌ها آمده است.
              </p>
            )}
            {days.length > 0 && (
              <div className="max-h-[30vh] overflow-auto">
                <table className="w-full text-right">
                  <thead className="sticky top-0 bg-slate-50 text-slate-500 dark:bg-slate-800">
                    <tr><th className="p-2">روز</th><th className="p-2">ماندهٔ پایان روز</th><th className="p-2">کمبود</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                    {days.map(d => {
                      const short = shortfall?.date === d.date ? shortfall : null;
                      return (
                        <tr key={d.date} className={short ? 'bg-rose-50 font-bold text-rose-700 dark:bg-rose-950/40 dark:text-rose-300' : ''}>
                          <td className="whitespace-nowrap p-2">{dayText(d.date)}</td>
                          <td className="whitespace-nowrap p-2">{amount(d.balance)}</td>
                          <td className="p-2">{short && `${amount(short.amount)} کم است، از ردیف ${formatPersianNumber(short.rowNo)} برگهٔ «${short.sheet}»`}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </details>
        );
      })}
    </section>
  );
}
