import { useMemo } from 'react';
import { Scale } from 'lucide-react';
import { formatPersianDate, formatPersianNumber } from '../../../utils';
import { fin } from '../../../lib/financialDecimal';
import { useBankBookBalanceQuery } from '../../../hooks/accounting/useTreasuryQueries';
import { isWholeMatch, type ReconcileMatchedRow, type TreasuryTxCandidate } from './bankStatementMatcher';
import { compareBalances, statementClosing, statementPeriod } from './bankStatementBalance';

interface StatementSummaryProps {
  bankAccountId: number;
  rows: ReconcileMatchedRow[];
  missing: TreasuryTxCandidate[];
  /** an amount of the account in the display unit, with its label */
  money: (amount: number | string) => string;
}

/** v12: what is matched, what is only on one side, and why the bank's closing balance is not the program's */
export function StatementSummary({ bankAccountId, rows, missing, money }: StatementSummaryProps) {
  const period = useMemo(() => statementPeriod(rows), [rows]);
  const closing = useMemo(() => statementClosing(rows), [rows]);
  const balanceQuery = useBankBookBalanceQuery(bankAccountId, period?.last ?? null);
  const matched = rows.filter(isWholeMatch).length;
  const sum = (type: ReconcileMatchedRow['type']) => rows.filter(r => r.type === type).reduce((total, r) => total.add(fin(r.amount)), fin(0)).toString();
  const cards: [string, number, string, string][] = [
    ['ردیف‌های صورت‌حساب', rows.length, `واریز ${money(sum('receipt'))} و برداشت ${money(sum('payment'))}`, 'text-slate-800 dark:text-white'],
    ['تطبیق‌یافته', matched, 'هم در بانک هست و هم در برنامه', 'text-teal-700 dark:text-teal-300'],
    ['در برنامه نیست', rows.length - matched, 'بانک دارد ولی در برنامه پیدا نشد', 'text-amber-700 dark:text-amber-300'],
    ['در صورت‌حساب نیست', missing.length, 'در برنامه ثبت شده ولی بانک ندارد', 'text-rose-700 dark:text-rose-300'],
  ];
  const book = balanceQuery.data?.balance;
  const comparison = closing && book !== undefined ? compareBalances(closing.closing, book, rows, missing) : null;
  const line = (label: string, amount: string) => (
    <div className="flex items-center justify-between gap-3"><dt>{label}</dt><dd className="font-bold whitespace-nowrap">{money(amount)}</dd></div>
  );

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {cards.map(([label, count, note, color]) => (
          <div key={label} className="p-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60">
            <span className="block text-[11px] text-slate-500 dark:text-slate-400">{label}</span>
            <span className={`text-lg font-bold ${color}`}>{formatPersianNumber(count)}</span>
            <span className="block text-[11px] leading-5 text-slate-500 dark:text-slate-400">{note}</span>
          </div>
        ))}
      </div>

      {period && (
        <section aria-label="مقایسهٔ مانده" className="p-3 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 space-y-2">
          <h4 className="font-bold flex items-center gap-2"><Scale size={15} className="text-teal-600" />مانده در پایان روز {formatPersianDate(period.last)}</h4>
          {balanceQuery.isError && <p role="alert" className="text-rose-700 dark:text-rose-300">ماندهٔ برنامه خوانده نشد، پس مقایسه نشان داده نمی‌شود.</p>}
          <dl className="space-y-1 sm:max-w-lg">
            {closing && line('ماندهٔ بانک', closing.closing)}
            {book !== undefined && line('ماندهٔ برنامه', book)}
            {comparison && !fin(comparison.difference).isZero() && (
              <>
                {line('اختلاف (بانک منهای برنامه)', comparison.difference)}
                {line('سهم ردیف‌هایی که در برنامه نیست', comparison.onlyBank)}
                {line('سهم ردیف‌هایی که در صورت‌حساب نیست', fin(comparison.onlyProgram).negate().toString())}
                {!fin(comparison.rest).isZero() && line('بقیه، از پیش از این صورت‌حساب یا روزهای کنار آن', comparison.rest)}
              </>
            )}
          </dl>
          {comparison && fin(comparison.difference).isZero() && <p className="text-teal-700 dark:text-teal-300 font-bold">ماندهٔ بانک و برنامه یکی است.</p>}
          {!closing && <p className="text-slate-500 dark:text-slate-400">ستون مانده در این فایل خوانده نشد، پس ماندهٔ بانک را خودتان با ماندهٔ برنامه بسنجید.</p>}
          {closing && !closing.addsUp && (
            <p role="alert" className="text-amber-800 dark:text-amber-200 leading-6">
              جمع ردیف‌های خوانده‌شده با تغییر ماندهٔ بانک جور نیست. شاید ردیفی از فایل خوانده نشده یا ستونی اشتباه انتخاب شده باشد.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
