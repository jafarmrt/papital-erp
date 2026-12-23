import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { ErrorStateView } from '../../common/ErrorStateView';
import { ReportActions } from '../ReportActions';
import { ReportPrintHeader } from '../ReportPrintHeader';
import { ProjectProfitFilters } from './ProjectProfitFilters';
import { ProjectProfitSummary } from './ProjectProfitSummary';
import { ProjectProfitTable } from './ProjectProfitTable';
import { fetchProjectProfitRows, useProjectProfitReport, type AnsweredProjectProfit } from '../../../hooks/reports/useProjectProfitReport';
import { useReportMoney } from '../../../hooks/reports/useReportMoney';
import { useDebounce } from '../../../hooks/useDebounce';
import { usePrintSnapshot } from '../../../hooks/usePrintSnapshot';
import {
  PROJECT_PROFIT_TITLE, defaultProjectProfitParams, projectProfitFileName, projectProfitMeta, projectProfitProductSheet, projectProfitSheet,
  type ProjectProfitParams,
} from '../../../lib/reports/projectProfitReport';
import { downloadReportWorkbook } from '../../../lib/reports/reportWorkbook';
import { getTodayIsoDate } from '../../../utils';

/**
 * v12: the tab «سود پروژه‌ها» of «گزارش‌های مدیریتی»: what each project cost, what it sold and its profit without and with the
 * piecework. The Excel file and the print hold every project of the choice, not only the page on the screen.
 */

const SEARCH_REST_MS = 400;

export function ProjectProfitTab() {
  const [choice, setChoice] = useState<Omit<ProjectProfitParams, 'search'>>(() => {
    const { state, sort, page, limit } = defaultProjectProfitParams();
    return { state, sort, page, limit };
  });
  const [typed, setTyped] = useState('');
  const search = useDebounce(typed.trim(), SEARCH_REST_MS);
  const params = useMemo<ProjectProfitParams>(() => ({ ...choice, search }), [choice, search]);
  const { data, error, isLoading, isFetching, isPlaceholderData, refetch } = useProjectProfitReport(params);
  const print = usePrintSnapshot<AnsweredProjectProfit>(JSON.stringify(params));
  const shown = print.data ?? data;
  const money = useReportMoney('all');

  const change = (patch: Partial<ProjectProfitParams>) => setChoice(prev => ({ ...prev, ...patch, page: patch.page ?? 1 }));
  const changeSearch = (text: string) => {
    setTyped(text);
    setChoice(prev => (prev.page === 1 ? prev : { ...prev, page: 1 }));
  };

  const exportExcel = async () => {
    const { report } = await fetchProjectProfitRows(params);
    await downloadReportWorkbook([projectProfitSheet(report, params), projectProfitProductSheet(report, params)], projectProfitFileName(getTodayIsoDate()));
  };
  const printAll = async () => {
    // the rows of the choice before never print under the new one
    if (data && !isPlaceholderData && data.report.total <= data.report.rows.length) {
      window.print();
      return;
    }
    const printed = await print.start(() => fetchProjectProfitRows(params)).catch(() => false);
    if (!printed) toast.error('همه ردیف‌ها برای چاپ گرفته نشد؛ دوباره تلاش کنید.');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 no-print">
        <div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">{PROJECT_PROFIT_TITLE}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">هزینه، فروش و سود هر پروژه، یک بار بی دستمزد و یک بار با دستمزد.</p>
        </div>
        <div className="flex items-center gap-2">
          {isFetching && !isLoading && <Loader2 className="w-4 h-4 animate-spin text-indigo-500" aria-label="در حال به‌روزرسانی" />}
          <ReportActions onExport={exportExcel} onPrint={() => void printAll()} printing={print.loading} disabled={!shown} />
        </div>
      </div>
      <ProjectProfitFilters search={typed} params={params} onSearch={changeSearch} onChange={change} />
      <ReportPrintHeader wide title={PROJECT_PROFIT_TITLE} meta={shown ? projectProfitMeta(shown.params) : []} />
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin" />
          در حال ساخت گزارش…
        </div>
      ) : error && !shown ? (
        <ErrorStateView title="سود پروژه‌ها حساب نشد" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />
      ) : shown ? (
        <>
          {error && <ErrorStateView compact title="به‌روزرسانی گزارش ناموفق بود" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />}
          <ProjectProfitSummary report={shown.report} money={money} />
          <ProjectProfitTable report={shown.report} money={money} onPage={page => change({ page })} />
        </>
      ) : null}
    </div>
  );
}
