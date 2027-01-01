import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { PRODUCTION_COST_KIND_LABELS, type ProductionCostAccount, type ProductionCostReport } from '../../../lib/reports/productionCostReport';
import { CodeText } from '../../common/CodeText';

/** v12: the accounts behind «هزینه‌های دیگر کارگاه», and the expenses «هزینهٔ تولید» leaves out, so the reader sees where rent and electricity stand */

const TD = 'px-3 py-2 text-xs text-slate-800 dark:text-slate-100';

function AccountList({ title, note, rows, money }: { title: string; note: string; rows: ProductionCostAccount[]; money: ReportMoney }) {
  if (rows.length === 0) return null;
  return (
    <section className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden">
      <div className="px-4 py-3">
        <h3 className="text-sm font-black text-slate-900 dark:text-white">{title}</h3>
        <p className="mt-0.5 text-[11px] leading-5 text-slate-500 dark:text-slate-400">{note}</p>
      </div>
      <table className="w-full text-right border-t border-slate-200 dark:border-slate-700" aria-label={title}>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
          {rows.map(row => (
            <tr key={`${row.code} ${row.name}`}>
              <td className={TD}><span className="font-mono text-slate-500 dark:text-slate-400"><CodeText value={row.code} /></span> {row.name}</td>
              <td className={`${TD} font-mono font-bold whitespace-nowrap text-left`}>{money.format(row.amount)} {money.label}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function ProductionCostAccounts({ report, money }: { report: ProductionCostReport; money: ReportMoney }) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
      <AccountList title={PRODUCTION_COST_KIND_LABELS.other} note="حساب‌هایی که این ستون را ساخته‌اند." rows={report.otherAccounts} money={money} />
      <AccountList
        title="هزینه‌هایی که در این گزارش نیست"
        note="در حساب‌های هزینهٔ عمومی ثبت شده‌اند، نه در حساب‌های تولید. اجاره یا برق کارگاه اگر در این فهرست است، در هزینهٔ کارگاه شمرده نشده است."
        rows={report.outsideAccounts}
        money={money}
      />
    </div>
  );
}
