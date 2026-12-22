import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { AGING_KIND_LABELS, type AgingKind } from '../../lib/reports/agingReport';
import { openBalancePath, type OpenBalance } from '../../lib/reports/openBalance';
import { formatPersianPrice } from '../../utils';
import { OpenBalanceLines } from '../reports/aging/OpenBalanceLines';

const LOOK = {
  receivable: { tone: 'text-blue-600 dark:text-blue-400', icon: 'bg-blue-50 dark:bg-blue-900/30', Icon: ArrowUpRight, link: 'مشاهده به تفکیک مشتری و سن طلب' },
  payable: { tone: 'text-rose-600 dark:text-rose-400', icon: 'bg-rose-50 dark:bg-rose-900/30', Icon: ArrowDownLeft, link: 'مشاهده به تفکیک تأمین‌کننده و سن بدهی' },
} as const;

/** this screen is in rials, whatever unit the main dashboard shows, so the unit is said */
const rials = (value: string) => formatPersianPrice(value, 'IRR');

interface OpenBalanceCardProps {
  kind: AgingKind;
  /** null while the summary loads, or when the account is not chosen in the account mapping */
  balance: OpenBalance | null | undefined;
  /** the holder of `accounting.reports` goes to the aging report, where the same number stands by party */
  canOpenReport: boolean;
}

/** v12: the receivables and payables cards of the accounting dashboard, one number with the main dashboard and the aging report */
export function OpenBalanceCard({ kind, balance, canOpenReport }: OpenBalanceCardProps) {
  const navigate = useNavigate();
  const { tone, icon, Icon, link } = LOOK[kind];
  const linkProps = canOpenReport ? { role: 'link', onClick: () => void navigate(openBalancePath(kind)) } : {};
  return (
    <div
      {...linkProps}
      className={`bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm transition group ${canOpenReport ? 'hover:shadow-md cursor-pointer' : ''}`}
    >
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{AGING_KIND_LABELS[kind]}</span>
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center group-hover:scale-110 transition ${icon} ${tone}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
      <div className={`text-xl font-black ${tone}`}>{balance ? rials(balance.total) : '—'}</div>
      {balance && <OpenBalanceLines balance={balance} amount={rials} />}
      {canOpenReport && (
        <div className={`mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-700/50 flex items-center justify-between text-[11px] font-bold ${tone}`}>
          <span>{link}</span>
          <span className="group-hover:translate-x-[-3px] transition-transform">←</span>
        </div>
      )}
    </div>
  );
}
