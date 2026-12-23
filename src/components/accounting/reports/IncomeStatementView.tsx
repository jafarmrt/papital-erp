import { TrendingUp } from 'lucide-react';
import { formatPersianNumber, formatPersianPrice } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import type { IncomeStatementReport } from '../../../types';
import { netProfitMarginPercent, statementRows } from '../../../lib/accounting/financialStatements';
import { PeriodFields, periodCaption } from './ReportDateFields';
import { ReadGate } from '../../common/ListState';
import type { ReadState } from '../../../lib/readState';

interface IncomeStatementViewProps {
  incomeStatement: IncomeStatementReport | null;
  read: ReadState;
  /** v9.0.116 (TD-566): دوره خود صورت سود و زیان (ISO)، نه تاریخ‌های تراز آزمایشی */
  startDate: string;
  endDate: string;
  onPeriodChange: (period: { startDate: string; endDate: string }) => void;
  onApplyIncomeFilter: () => void;
}

const GREEN = 'text-emerald-600 dark:text-emerald-400';
const RED = 'text-rose-600 dark:text-rose-400';

// v9.0.114 (TD-563): همان کلیدهای پاسخ سرور (`totalRevenue`، `operatingExpenses`)، نه `totalRevenues` و `expenses`
function StatementSection({ title, hint, total, rows, totalClassName }: { title: string; hint?: string; total: number | undefined; rows: unknown; totalClassName: string }) {
  const safeRows = statementRows(rows);
  return (
    <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
      <div className="bg-slate-100 dark:bg-slate-700 px-4 py-2.5 font-bold flex justify-between">
        <span>{title}</span>
        <span className={`font-mono ${totalClassName}`}>{formatPersianPrice(total || 0)}</span>
      </div>
      <div className="p-3 space-y-1.5">
        {hint && <p className="text-slate-500 dark:text-slate-400">{hint}</p>}
        {safeRows.length === 0 ? (
          <div className="text-slate-400 py-1">ثبتی یافت نشد</div>
        ) : (
          safeRows.map((r, i) => (
            <div key={i} className="flex justify-between py-1 border-b border-slate-50 dark:border-slate-750">
              <span><CodeText value={r.code} /> - {r.name}</span>
              <span className="font-mono font-semibold">{formatPersianPrice(r.amount)}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function ProfitBar({ label, amount }: { label: string; amount: number | undefined }) {
  return (
    <div className="bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/40 p-3 rounded-xl flex justify-between font-bold text-indigo-900 dark:text-indigo-200">
      <span>{label}</span>
      <span className="font-mono text-sm">{formatPersianPrice(amount || 0)}</span>
    </div>
  );
}

export function IncomeStatementView({
  incomeStatement,
  read,
  startDate,
  endDate,
  onPeriodChange,
  onApplyIncomeFilter
}: IncomeStatementViewProps) {
  const otherIncome = incomeStatement?.totalOtherIncome ?? 0;
  const margin = netProfitMarginPercent(incomeStatement);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm no-print">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-emerald-600" />
          <div>
            <h4 className="font-bold text-slate-900 dark:text-white text-sm">صورت سود و زیان دوره‌ای</h4>
            <p className="text-xs text-slate-500">درآمد فروش، بهای تمام شده، سود ناخالص، سود عملیاتی و سود خالص دوره</p>
            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">{periodCaption(startDate, endDate)}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <PeriodFields startDate={startDate} endDate={endDate} onChange={onPeriodChange} />
          <button
            onClick={onApplyIncomeFilter}
            className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold rounded-lg transition"
          >
            به‌روزرسانی
          </button>
        </div>
      </div>

      <ReadGate read={read} failedTitle="این گزارش از سرور خوانده نشد" className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm">
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-6 shadow-sm space-y-6">
        {/* Net Profit Big Banner */}
        <div className="flex flex-col md:flex-row items-center justify-between p-5 bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950/40 dark:to-teal-950/40 rounded-xl border border-emerald-200 dark:border-emerald-800/50">
          <div>
            <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300">سود (زیان) خالص دوره مالی:</span>
            <div className="text-2xl font-black text-emerald-900 dark:text-emerald-100 font-mono mt-1">
              {formatPersianPrice(incomeStatement?.netProfit || 0)}
            </div>
          </div>
          <div className="text-left mt-3 md:mt-0">
            <span className="text-xs text-emerald-700 dark:text-emerald-400">حاشیه سود خالص:</span>
            <div className="text-lg font-bold font-mono text-emerald-800 dark:text-emerald-200">
              {margin === null ? '—' : `${formatPersianNumber(margin, 1)}٪`}
            </div>
          </div>
        </div>

        {/* Income Statement Sections */}
        <div className="space-y-4 text-xs">
          <StatementSection title="درآمد فروش و خدمات (الف)" total={incomeStatement?.totalRevenue} rows={incomeStatement?.revenues} totalClassName={GREEN} />
          <StatementSection title="بهای تمام شده کالای فروش رفته (ب)" total={incomeStatement?.totalCostOfSales} rows={incomeStatement?.costOfSales} totalClassName={RED} />
          <ProfitBar label="سود ناخالص (الف - ب)" amount={incomeStatement?.grossProfit} />
          <StatementSection title="هزینه‌های عمومی، اداری و تشکیلاتی (ج)" total={incomeStatement?.totalOperatingExpenses} rows={incomeStatement?.operatingExpenses} totalClassName={RED} />
          <ProfitBar label="سود عملیاتی (سود ناخالص - ج)" amount={incomeStatement?.operatingProfit} />
          <StatementSection
            title="سایر درآمدها و هزینه‌ها (د)"
            hint="درآمدی که از فروش نیست (حساب کل ۵۲)، مانند سود سپرده و سود تسعیر ارز؛ زیان تسعیر ارز با عدد منفی می‌آید."
            total={otherIncome}
            rows={incomeStatement?.otherIncome}
            totalClassName={otherIncome < 0 ? RED : GREEN}
          />
          <ProfitBar label="سود خالص (سود عملیاتی + د)" amount={incomeStatement?.netProfit} />
        </div>
      </div>
      </ReadGate>
    </div>
  );
}
