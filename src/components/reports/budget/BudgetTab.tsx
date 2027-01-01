import { useState } from 'react';
import { Loader2, PencilLine } from 'lucide-react';
import { IncludeDraftsToggle } from '../../accounting/reports/IncludeDraftsToggle';
import { UncountedDraftsNotice } from '../../accounting/reports/UncountedDraftsNotice';
import { ErrorStateView } from '../../common/ErrorStateView';
import { useHasPermission } from '../../../contexts/AuthContext';
import { useBudgetReport } from '../../../hooks/reports/useBudget';
import { useReportMoney } from '../../../hooks/reports/useReportMoney';
import {
  BUDGET_MONTHS, BUDGET_START_YEAR, BUDGET_TITLE, BUDGET_VIEWS, BUDGET_VIEW_LABELS, budgetMonthLabel, budgetViewMonths, budgetYears, isSilentBudgetRow,
  type BudgetReport, type BudgetView,
} from '../../../lib/accounting/budget';
import { budgetMeta, budgetSheets } from '../../../lib/accounting/budgetSheets';
import { BUDGET_WRITE_PERMISSION } from '../../../lib/permissions/reportPermissions';
import { downloadReportWorkbook } from '../../../lib/reports/reportWorkbook';
import { formatPersianDate, getTodayJalaliDate, toPersianDigits } from '../../../utils';
import { ReportActions } from '../ReportActions';
import { ReportPrintHeader } from '../ReportPrintHeader';
import { REPORT_LABEL_CLASS, REPORT_SELECT_CLASS } from '../reportFieldClasses';
import { BudgetCompareTable } from './BudgetCompareTable';
import { BudgetEditor } from './BudgetEditor';
import { BudgetYearTable } from './BudgetYearTable';

/**
 * v12: the tab «بودجه» of «گزارش‌های مدیریتی»: the sales and every kind of expense of each month beside what was planned for
 * it. Going over a budget changes the colour and the words of its row; it stops nothing anywhere.
 */
export function BudgetTab() {
  const [thisYear, thisMonth] = getTodayJalaliDate().split('/').map(Number);
  const [year, setYear] = useState(() => Math.max(thisYear, BUDGET_START_YEAR));
  const [view, setView] = useState<BudgetView>('month');
  const [month, setMonth] = useState(() => (thisYear >= BUDGET_START_YEAR ? thisMonth : 1));
  const [includeDrafts, setIncludeDrafts] = useState(true);
  const [showSilent, setShowSilent] = useState(false);
  // as it was when the writing began: a later reading of the page must not move the version the changes are saved over
  const [editing, setEditing] = useState<BudgetReport | null>(null);
  const mayWrite = useHasPermission(BUDGET_WRITE_PERMISSION);
  const { data: report, error, isLoading, isFetching, isPlaceholderData, refetch } = useBudgetReport(year, includeDrafts);
  const money = useReportMoney('all');

  const pickYear = (next: number) => {
    setYear(next);
    setMonth(next === thisYear ? thisMonth : next < thisYear ? BUDGET_MONTHS : 1);
  };
  const silent = report?.rows.filter(row => row.kind === 'expense' && isSilentBudgetRow(row)).length ?? 0;
  const rows = report?.rows.filter(row => showSilent || row.kind !== 'expense' || !isSilentBudgetRow(row)) ?? [];
  const noBudget = report && report.rows.every(row => row.budget.every(amount => amount === null));
  const spanText = view === 'year' ? 'دوازده ماه' : view === 'month' ? budgetMonthLabel(year, month) : `از ابتدای سال تا پایان ${budgetMonthLabel(year, month)}`;
  const unfinished = report && view !== 'year' && report.currentMonth === month;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 no-print">
        <div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">{BUDGET_TITLE}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">فروش و هزینهٔ هر ماه در برابر بودجهٔ آن. گذشتن از بودجه فقط رنگ عوض می‌کند و جلوی هیچ پرداختی را نمی‌گیرد.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isFetching && !isLoading && <Loader2 className="w-4 h-4 animate-spin text-indigo-500" aria-label="در حال به‌روزرسانی" />}
          {mayWrite && !editing && (
            <button
              type="button"
              disabled={!report || isPlaceholderData}
              onClick={() => setEditing(report ?? null)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <PencilLine className="w-4 h-4" aria-hidden="true" />
              نوشتن بودجه
            </button>
          )}
          {!editing && (
            <ReportActions
              disabled={!report || isPlaceholderData}
              onExport={async () => { if (report) await downloadReportWorkbook(budgetSheets(report), `بودجه-${toPersianDigits(String(report.year))}.xlsx`); }}
            />
          )}
        </div>
      </div>

      {editing ? (
        <BudgetEditor report={editing} money={money} onClose={() => setEditing(null)} />
      ) : (
        <>
          <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm flex flex-wrap items-end gap-3 no-print">
            <label className={REPORT_LABEL_CLASS}>
              <span>سال</span>
              <select aria-label="سال" value={year} onChange={e => pickYear(Number(e.target.value))} className={REPORT_SELECT_CLASS}>
                {budgetYears(thisYear).map(y => <option key={y} value={y}>{toPersianDigits(String(y))}</option>)}
              </select>
            </label>
            <label className={REPORT_LABEL_CLASS}>
              <span>نما</span>
              <select aria-label="نما" value={view} onChange={e => setView(e.target.value as BudgetView)} className={REPORT_SELECT_CLASS}>
                {BUDGET_VIEWS.map(v => <option key={v} value={v}>{BUDGET_VIEW_LABELS[v]}</option>)}
              </select>
            </label>
            {view !== 'year' && (
              <label className={REPORT_LABEL_CLASS}>
                <span>{view === 'month' ? 'ماه' : 'تا پایان'}</span>
                <select aria-label="ماه" value={month} onChange={e => setMonth(Number(e.target.value))} className={REPORT_SELECT_CLASS}>
                  {budgetViewMonths('year', BUDGET_MONTHS).map(m => <option key={m} value={m}>{budgetMonthLabel(year, m)}</option>)}
                </select>
              </label>
            )}
            <IncludeDraftsToggle checked={includeDrafts} onChange={setIncludeDrafts} />
            {silent > 0 && (
              <label className="flex items-center gap-2 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={showSilent} onChange={e => setShowSilent(e.target.checked)} className="w-4 h-4 rounded text-indigo-600" />
                ردیف‌های بی بودجه و بی هزینه هم
              </label>
            )}
          </div>

          {report && <ReportPrintHeader wide={view === 'year'} title={BUDGET_TITLE} meta={[['دوره', spanText], ...budgetMeta(report)]} />}
          {isLoading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500"><Loader2 className="w-5 h-5 animate-spin" />در حال ساخت گزارش…</div>
          ) : !report ? (
            <ErrorStateView title="بودجه خوانده نشد" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />
          ) : (
            <>
              {error && <ErrorStateView compact title="به‌روزرسانی گزارش ناموفق بود" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />}
              <UncountedDraftsNotice drafts={report.drafts} missingFrom="در عددهای «واقعی»" />
              {noBudget && (
                <p role="note" className="px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-200 no-print">
                  برای سال {toPersianDigits(String(report.year))} هنوز بودجه‌ای نوشته نشده است.{mayWrite && ' با «نوشتن بودجه» شروع کنید؛ عددهای اول را می‌شود از میانگین ماه‌های گذشته پر کرد.'}
                </p>
              )}
              <div className={isPlaceholderData ? 'opacity-50' : ''}>
                {view === 'year'
                  ? <BudgetYearTable report={report} rows={rows} money={money} />
                  : <BudgetCompareTable report={report} rows={rows} months={budgetViewMonths(view, month)} money={money} />}
              </div>
              <p className="text-[11px] leading-5 text-slate-500 dark:text-slate-400">
                {unfinished && 'این ماه هنوز تمام نشده است و عدد «واقعی» تا امروز است. '}
                بهای تمام‌شدهٔ کالای فروخته‌شده ردیف هزینه نیست، چون پول آن هنگام خرید یا ساخت کالا خرج شده است.
                {report.updatedAt && ` آخرین ذخیرهٔ بودجه: ${formatPersianDate(report.updatedAt)}${report.updatedByName ? `، ${report.updatedByName}` : ''}.`}
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
