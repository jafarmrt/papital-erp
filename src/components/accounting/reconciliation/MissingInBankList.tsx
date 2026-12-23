import { formatPersianDate } from '../../../utils';
import { candidateKey, type TreasuryTxCandidate } from './bankStatementMatcher';

/** v12: what the program has on the statement's days and the bank does not */
export function MissingInBankList({ missing, money }: { missing: TreasuryTxCandidate[]; money: (amount: number | string) => string }) {
  if (missing.length === 0) {
    return <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">هر چه در روزهای این صورت‌حساب در برنامه ثبت شده، در بانک هم هست.</p>;
  }
  return (
    <div className="space-y-2 text-xs">
      <p className="leading-6 text-slate-600 dark:text-slate-300">
        این تراکنش‌ها در برنامه ثبت شده‌اند ولی در صورت‌حساب بانک نیستند. شاید پول هنوز نرسیده، روز یا مبلغ اشتباه ثبت شده یا تراکنش دو بار وارد شده باشد.
      </p>
      <div className="max-h-[38vh] overflow-auto border border-slate-200 dark:border-slate-700 rounded-2xl">
        <table className="w-full text-right">
          <thead className="sticky top-0 bg-slate-100 dark:bg-slate-750 text-[11px] text-slate-600 dark:text-slate-300">
            <tr><th className="p-2.5">تراکنش برنامه</th><th className="p-2.5">نوع</th><th className="p-2.5">تاریخ</th><th className="p-2.5">طرف‌حساب</th><th className="p-2.5">مبلغ</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
            {missing.map(t => (
              <tr key={candidateKey(t)}>
                <td className="p-2.5">
                  <bdi className="font-bold">{t.transactionNumber}</bdi>
                  {t.reconciled ? <span className="block text-[11px] text-amber-700 dark:text-amber-300">پیش‌تر تطبیق داده شده، ولی ردیفش در این فایل نیست</span> : null}
                </td>
                <td className="p-2.5">{t.type === 'receipt' ? 'دریافت' : 'پرداخت'}</td>
                <td className="p-2.5 whitespace-nowrap">{formatPersianDate(t.date)}</td>
                <td className="p-2.5">{t.partyName || '—'}</td>
                <td className="p-2.5 font-bold whitespace-nowrap">{money(t.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
