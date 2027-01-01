import { useState } from 'react';
import { FileSpreadsheet, ListTree, Loader2 } from 'lucide-react';
import { IncludeDraftsToggle } from '../../accounting/reports/IncludeDraftsToggle';
import { UncountedDraftsNotice } from '../../accounting/reports/UncountedDraftsNotice';
import { ErrorStateView } from '../../common/ErrorStateView';
import { useHasAnyPermission, useHasPermission } from '../../../contexts/AuthContext';
import { useCostCenterReport } from '../../../hooks/reports/useCostCenterReport';
import { useReportMoney } from '../../../hooks/reports/useReportMoney';
import { costCenterMeta, costCenterSheets } from '../../../lib/accounting/costCenterSheets';
import { COST_CENTER_TITLE, GENERAL_COST_CENTER } from '../../../lib/accounting/costCenters';
import { LEDGER_CHECK_PERMISSIONS } from '../../../lib/permissions/reportPermissions';
import { downloadReportWorkbook } from '../../../lib/reports/reportWorkbook';
import { getTodayJalaliDate, toPersianDigits } from '../../../utils';
import { ReportActions } from '../ReportActions';
import { ReportPrintHeader } from '../ReportPrintHeader';
import { REPORT_LABEL_CLASS, REPORT_SELECT_CLASS } from '../reportFieldClasses';
import { CostCenterManager } from './CostCenterManager';
import { CostCenterRowsDialog, type CostCenterFigure } from './CostCenterRowsDialog';
import { CostCenterTable } from './CostCenterTable';
import { ImportedCostCentersDialog } from './ImportedCostCentersDialog';

/** the first year of the records of the app; cost centres are also put on past expenses, unlike the budget */
const FIRST_YEAR = 1404;
const BUTTON = 'flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer';

/** v12: the tab «مرکز هزینه» of «گزارش‌های مدیریتی»: what each part of the business cost in each month of a year */
export function CostCentersTab() {
  const thisYear = Number(getTodayJalaliDate().split('/')[0]);
  const [year, setYear] = useState(thisYear);
  const [includeDrafts, setIncludeDrafts] = useState(true);
  const [figure, setFigure] = useState<CostCenterFigure | null>(null);
  const [open, setOpen] = useState<'manage' | 'imported' | null>(null);
  const mayReadRows = useHasAnyPermission(LEDGER_CHECK_PERMISSIONS);
  const mayManage = useHasPermission('accounting.coa');
  const mayAssign = useHasPermission('accounting.vouchers');
  const { data: report, error, isLoading, isFetching, isPlaceholderData, refetch } = useCostCenterReport(year, includeDrafts);
  const money = useReportMoney('all');
  const title = `هزینهٔ هر مرکز در سال ${toPersianDigits(String(report?.year ?? year))}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 no-print">
        <div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">{COST_CENTER_TITLE}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">هر بخش کار در هر ماه چقدر خرج داشته است. هزینه‌ای که مرکزی ندارد در «{GENERAL_COST_CENTER}» است.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isFetching && !isLoading && <Loader2 className="w-4 h-4 animate-spin text-indigo-500" aria-label="در حال به‌روزرسانی" />}
          {mayAssign && <button type="button" onClick={() => setOpen('imported')} className={BUTTON}><FileSpreadsheet className="w-4 h-4" aria-hidden="true" />مرکزهای اکسل قدیمی</button>}
          {mayManage && <button type="button" onClick={() => setOpen('manage')} className={BUTTON}><ListTree className="w-4 h-4" aria-hidden="true" />نام مرکزها</button>}
          <ReportActions
            disabled={!report || isPlaceholderData}
            onExport={async () => { if (report) await downloadReportWorkbook(costCenterSheets(report), `مرکز-هزینه-${toPersianDigits(String(report.year))}.xlsx`); }}
          />
        </div>
      </div>

      <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm flex flex-wrap items-end gap-3 no-print">
        <label className={REPORT_LABEL_CLASS}>
          <span>سال</span>
          <select aria-label="سال" value={year} onChange={e => setYear(Number(e.target.value))} className={REPORT_SELECT_CLASS}>
            {Array.from({ length: Math.max(1, thisYear - FIRST_YEAR + 1) }, (_, i) => thisYear - i).map(y => <option key={y} value={y}>{toPersianDigits(String(y))}</option>)}
          </select>
        </label>
        <IncludeDraftsToggle checked={includeDrafts} onChange={setIncludeDrafts} />
      </div>

      {report && <ReportPrintHeader wide title={title} meta={costCenterMeta(report)} />}
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500"><Loader2 className="w-5 h-5 animate-spin" />در حال ساخت گزارش…</div>
      ) : !report ? (
        <ErrorStateView title="گزارش مرکز هزینه ساخته نشد" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />
      ) : (
        <>
          {error && <ErrorStateView compact title="به‌روزرسانی گزارش ناموفق بود" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />}
          <UncountedDraftsNotice drafts={report.drafts} missingFrom="در این گزارش" />
          <div className={isPlaceholderData ? 'opacity-50' : ''}>
            <CostCenterTable report={report} money={money} onFigure={mayReadRows && !isPlaceholderData ? setFigure : undefined} />
          </div>
          <p className="text-[11px] leading-5 text-slate-500 dark:text-slate-400">
            جمع این جدول همان «جمع هزینه‌ها»ی واقعی در زبانهٔ بودجه است. بهای تمام‌شدهٔ کالای فروخته‌شده و خرید مواد در آن نیست، و هزینهٔ هر پروژهٔ تولید در گزارش خود پروژه است.
          </p>
        </>
      )}

      {figure && report && <CostCenterRowsDialog key={`${figure.centerId}-${figure.month}-${figure.accountId}`} year={report.year} includeDrafts={report.includeDrafts} figure={figure} mayAssign={mayAssign} money={money} onClose={() => setFigure(null)} />}
      {open === 'manage' && <CostCenterManager onClose={() => setOpen(null)} />}
      {open === 'imported' && <ImportedCostCentersDialog money={money} onClose={() => setOpen(null)} />}
    </div>
  );
}
