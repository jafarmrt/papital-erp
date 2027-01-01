import { formatPersianCode, formatPersianDate, formatPersianNumber } from '../../utils';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import type { CommissionMonth } from '../../lib/salesCommission/commissionReport';

const CELL = 'p-2.5';

/** Money of customers that is on no invoice: it gives no seller a commission until it is put on one */
export function UnplacedReceipts({ unplaced, unplacedCount }: Pick<CommissionMonth, 'unplaced' | 'unplacedCount'>) {
  const rial = useRialDisplay();
  if (unplaced.length === 0) return null;
  return (
    <section className="bg-white dark:bg-slate-800 rounded-2xl border border-amber-200 dark:border-amber-800 overflow-x-auto">
      <div className="p-3">
        <h2 className="text-xs font-black text-slate-900 dark:text-white">{`دریافت‌هایی که روی فاکتور ننشسته (${formatPersianNumber(unplacedCount)})`}</h2>
        <p className="mt-1 text-[11px] font-bold leading-6 text-slate-500 dark:text-slate-400">
          این پول‌ها از مشتری رسیده ولی معلوم نیست برای کدام فاکتور است، پس برای کسی پورسانت ندارد. در خزانه یا چک‌ها آن را روی فاکتورش بنشانید؛ پورسانت با تاریخ همان دریافت حساب می‌شود.
          {unplacedCount > unplaced.length && ` ${formatPersianNumber(unplaced.length)} مورد تازه‌تر نشان داده شده است.`}
        </p>
      </div>
      <table className="phone-cards w-full text-right border-collapse text-xs text-slate-700 dark:text-slate-200">
        <thead>
          <tr className="bg-slate-50 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-700 font-black">
            <th className={CELL}>دریافت</th><th className={CELL}>تاریخ</th><th className={CELL}>مشتری</th><th className={CELL}>مبلغ</th><th className={CELL}>بی فاکتور</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
          {unplaced.map(row => (
            <tr key={`${row.kind}-${row.id}`}>
              <td className={`${CELL} font-bold`} data-phone="title">{`${row.kind === 'cheque' ? 'چک' : 'دریافت'} ${formatPersianCode(row.number)}`}</td>
              <td className={`${CELL} font-mono`} data-label="تاریخ">{formatPersianDate(row.date)}</td>
              <td className={CELL} data-label="مشتری">{row.party}</td>
              <td className={`${CELL} font-mono`} data-label="مبلغ">{rial.money(row.amount, row.currency)}</td>
              <td className={`${CELL} font-mono font-black`} data-label="بی فاکتور">{rial.money(row.left, row.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
