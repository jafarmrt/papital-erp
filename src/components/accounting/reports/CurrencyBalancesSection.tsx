import { Coins } from 'lucide-react';
import type { CurrencyBalances } from '../../../lib/accounting/financialRatios';
import { formatCurrencyLabel, formatPersianNumber } from '../../../utils';
import { Money } from '../../Money';

const ROWS: Array<[string, 'cash' | 'receivables' | 'payables']> = [
  ['نقد و بانک', 'cash'],
  ['خالص حساب مشتریان و چک‌های دریافتی', 'receivables'],
  ['خالص حساب فروشندگان و چک‌های پرداختی', 'payables'],
];

/**
 * v12: what each currency holds and owes, each in its own currency. The sum of both sides of every voucher, shown here
 * before, is zero in every currency by the rule of double entry and said nothing.
 */
export function CurrencyBalancesSection({ balances }: { balances: CurrencyBalances[] }) {
  return (
    <section className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-4 p-5" data-testid="currency-balances">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/60 pb-3">
        <h5 className="flex items-center gap-2 font-bold text-slate-900 dark:text-white text-sm">
          <Coins className="w-5 h-5 text-indigo-600" />
          ۶. مانده هر ارز
        </h5>
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">تعداد ارزها: {formatPersianNumber(balances.length)}</span>
      </div>
      {balances.length === 0 ? (
        <p className="text-center py-6 text-slate-500 dark:text-slate-400 text-xs">تا این تاریخ مانده‌ای به هیچ ارزی نیست.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {balances.map(balance => (
            <div key={balance.currency} className="bg-slate-50 dark:bg-slate-900/50 p-4 rounded-xl border border-slate-200/70 dark:border-slate-700/60 space-y-3 text-xs">
              <span className="inline-block px-2.5 py-1 bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 font-black rounded-lg">
                {formatCurrencyLabel(balance.currency)}
              </span>
              <dl className="space-y-1.5">
                {ROWS.map(([label, key]) => (
                  <div key={key} className="flex justify-between gap-3 text-slate-600 dark:text-slate-300">
                    <dt>{label}:</dt>
                    <dd className="font-bold text-slate-900 dark:text-white"><Money amount={balance[key]} currency={balance.currency} /></dd>
                  </div>
                ))}
                <div className="flex justify-between gap-3 pt-1.5 border-t border-dashed border-slate-200 dark:border-slate-700 font-bold text-slate-900 dark:text-white">
                  <dt>خالص (نقد و طلب منهای بدهی):</dt>
                  <dd><Money amount={balance.net} currency={balance.currency} /></dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
