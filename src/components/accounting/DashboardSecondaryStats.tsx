import type { ReactNode } from 'react';
import { CreditCard, FileText, TrendingUp } from 'lucide-react';
import type { FinancialSummaryStats } from '../../types';
import { isDraftPreview } from '../../lib/accounting/uncountedDrafts';
import { formatPersianNumber, formatPersianPrice } from '../../utils';

function StatCard({ label, valueClassName, iconClassName, icon, children }: { label: string; valueClassName: string; iconClassName: string; icon: ReactNode; children: ReactNode }) {
  return (
    <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-between">
      <div>
        <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
        <div className={`text-base font-bold mt-0.5 ${valueClassName}`}>{children}</div>
      </div>
      <div className={`p-2.5 rounded-lg ${iconClassName}`}>{icon}</div>
    </div>
  );
}

/** the second row of the accounting dashboard; the voucher count says how many of them are drafts (v12) */
export function DashboardSecondaryStats({ stats }: { stats: FinancialSummaryStats | null }) {
  const drafts = stats?.drafts?.count ?? 0;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      <StatCard label="چک‌های در جریان وصول" valueClassName="text-slate-800 dark:text-slate-200" iconClassName="bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400" icon={<CreditCard className="w-5 h-5" />}>
        {formatPersianPrice(stats?.totalChequesInCollection || 0)}
      </StatCard>
      <StatCard label={`مجموع درآمدهای شناسایی شده${isDraftPreview(stats?.drafts) ? ' (پیش‌نمایش)' : ''}`} valueClassName="text-emerald-600 dark:text-emerald-400" iconClassName="bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400" icon={<TrendingUp className="w-5 h-5" />}>
        {formatPersianPrice(stats?.totalRevenues || 0)}
      </StatCard>
      <StatCard label="کل اسناد ثبت‌شده در سامانه" valueClassName="text-slate-800 dark:text-slate-200" iconClassName="bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400" icon={<FileText className="w-5 h-5" />}>
        {formatPersianNumber(stats?.totalVouchersCount || 0)} سند مالی
        {drafts > 0 && <span className="text-xs font-semibold text-amber-700 dark:text-amber-300"> ({formatPersianNumber(drafts)} پیش‌نویس)</span>}
      </StatCard>
    </div>
  );
}
