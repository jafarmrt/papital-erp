import { ArrowDownLeft, ArrowUpRight, Landmark, Scale, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import { CASH_FLOW_ACCOUNT_TYPES, type CashFlowAmounts, type CashFlowCurrency } from '../../../lib/treasury/cashFlowReport';
import { formatCurrencyLabel } from '../../../utils/formatters';
import { toPersianDigits } from '../../../utils/persianNumber';
import { Money } from '../../Money';

/**
 * v12: one currency of «گزارش جریان نقدینگی»: its five sums, its accounts and its months, exactly as the server sends them
 * (`CashFlowReport`). Rial amounts are in the app's display unit, foreign ones in their own currency.
 */

const TH = 'p-2.5 whitespace-nowrap';
const TD = 'p-2.5 font-mono whitespace-nowrap';

const isZero = (amount: string) => Number(amount) === 0;
const isNegative = (amount: string) => amount.trim().startsWith('-');

function SumCard({ label, icon, tone, children }: { label: string; icon: ReactNode; tone: string; children: ReactNode }) {
  return (
    <div className={`p-3 border rounded-xl text-center ${tone}`}>
      <div className="flex items-center justify-center gap-1 text-xs font-bold mb-1">{icon}{label}</div>
      <div className="font-bold font-mono text-sm">{children}</div>
    </div>
  );
}

export function CashFlowCurrencySection({ group, titled }: { group: CashFlowCurrency; titled: boolean }) {
  const { currency, totals, fromCustomers, accounts, months } = group;
  const money = (amount: string) => <Money amount={amount} currency={currency} />;
  const withStarted = accounts.some(a => !isZero(a.started));
  const withTransfers = accounts.some(a => !isZero(a.transfers));
  const netTone = isNegative(totals.net)
    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
    : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300';
  const plain = 'bg-slate-50 dark:bg-slate-700/40 border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200';

  const amountCells = (a: CashFlowAmounts) => (
    <>
      <td className={TD}>{money(a.opening)}</td>
      {withStarted && <td className={TD}>{money(a.started)}</td>}
      <td className={`${TD} text-emerald-700 dark:text-emerald-300`}>{money(a.receipts)}</td>
      <td className={`${TD} text-rose-700 dark:text-rose-300`}>{money(a.payments)}</td>
      {withTransfers && <td className={TD}>{money(a.transfers)}</td>}
      <td className={`${TD} font-bold`}>{money(a.closing)}</td>
    </>
  );

  return (
    <section aria-label={`جریان نقدینگی ${formatCurrencyLabel(currency)}`} className="space-y-4">
      {titled && <h4 className="text-sm font-black text-slate-800 dark:text-slate-100">{formatCurrencyLabel(currency)}</h4>}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <SumCard label="مانده اول دوره" icon={<Landmark size={14} />} tone={plain}>
          {money(totals.opening)}
          {!isZero(totals.started) && <div className="mt-1 text-[11px] font-normal font-sans">به‌علاوه موجودی آغاز حساب‌های تازه: {money(totals.started)}</div>}
        </SumCard>
        <SumCard label="ورودی نقدینگی" icon={<ArrowDownLeft size={14} />} tone="bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300">
          {money(totals.receipts)}
          {!isZero(totals.receipts) && <div className="mt-1 text-[11px] font-normal font-sans">از مشتریان: {money(fromCustomers)}</div>}
        </SumCard>
        <SumCard label="خروجی نقدینگی" icon={<ArrowUpRight size={14} />} tone="bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">{money(totals.payments)}</SumCard>
        <SumCard label="جریان خالص نقد" icon={<Scale size={14} />} tone={netTone}>{money(totals.net)}</SumCard>
        <SumCard label="مانده پایان دوره" icon={<Wallet size={14} />} tone={plain}>{money(totals.closing)}</SumCard>
      </div>

      <div>
        <h5 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">گردش هر حساب</h5>
        <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-700/60 font-bold text-slate-600 dark:text-slate-300">
              <tr>
                <th className={TH}>حساب</th>
                <th className={TH}>مانده اول</th>
                {withStarted && <th className={TH}>موجودی آغاز حساب</th>}
                <th className={TH}>ورودی</th>
                <th className={TH}>خروجی</th>
                {withTransfers && <th className={TH}>انتقال بین حساب‌ها</th>}
                <th className={TH}>مانده پایان</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {accounts.map(a => (
                <tr key={a.accountId} className="hover:bg-slate-50 dark:hover:bg-slate-700/40">
                  <td className="p-2.5 font-bold">
                    {a.title}
                    <span className="font-normal text-slate-500 dark:text-slate-400"> ({CASH_FLOW_ACCOUNT_TYPES[a.type] ?? 'حساب'}{a.active ? '' : '، غیرفعال'})</span>
                  </td>
                  {amountCells(a)}
                </tr>
              ))}
            </tbody>
            {accounts.length > 1 && (
              <tfoot className="bg-slate-50 dark:bg-slate-700/60 border-t border-slate-200 dark:border-slate-700">
                <tr><td className="p-2.5 font-black">جمع</td>{amountCells(totals)}</tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {months.length > 0 && (
        <div>
          <h5 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">روند ماهانه جریان نقد</h5>
          <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-700/60 font-bold text-slate-600 dark:text-slate-300">
                <tr>
                  <th className={TH}>ماه</th>
                  <th className={TH}>ورودی</th>
                  <th className={TH}>خروجی</th>
                  <th className={TH}>جریان خالص</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {months.map(m => (
                  <tr key={m.month} className="hover:bg-slate-50 dark:hover:bg-slate-700/40">
                    <td className={`${TD} font-bold`}>{toPersianDigits(m.month)}</td>
                    <td className={`${TD} text-emerald-700 dark:text-emerald-300`}>{money(m.receipts)}</td>
                    <td className={`${TD} text-rose-700 dark:text-rose-300`}>{money(m.payments)}</td>
                    <td className={`${TD} font-bold ${isNegative(m.net) ? 'text-amber-700 dark:text-amber-300' : 'text-blue-700 dark:text-blue-300'}`}>{money(m.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
