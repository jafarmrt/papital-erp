import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { UncountedDraftsNotice } from '../../accounting/reports/UncountedDraftsNotice';
import { IncludeDraftsToggle } from '../../accounting/reports/IncludeDraftsToggle';
import { ErrorStateView } from '../../common/ErrorStateView';
import { ReportActions } from '../ReportActions';
import { ReportPrintHeader } from '../ReportPrintHeader';
import { ReportRangeFields } from '../ReportRangeFields';
import { ProductionCostAccounts } from './ProductionCostAccounts';
import { ProductionCostSummary } from './ProductionCostSummary';
import { ProductionCostTable } from './ProductionCostTable';
import { useProductionCostReport } from '../../../hooks/reports/useProductionCostReport';
import { useReportMoney } from '../../../hooks/reports/useReportMoney';
import {
  PRODUCTION_COST_TITLE, isEmptyProductionCost, productionCostFileName, productionCostMeta, productionCostSheets, type ProductionCostParams,
} from '../../../lib/reports/productionCostReport';
import { presetRange } from '../../../lib/reports/reportPeriods';
import { downloadReportWorkbook } from '../../../lib/reports/reportWorkbook';
import { getTodayIsoDate } from '../../../utils';

/** v12: the tab «هزینهٔ تولید» of «گزارش‌های مدیریتی»; this year up to today at first. The figures are worked out on the server. */
export function ProductionCostTab() {
  const todayIso = useMemo(() => getTodayIsoDate(), []);
  const [params, setParams] = useState<ProductionCostParams>(
    () => ({ ...(presetRange('this_year', todayIso) ?? { from: todayIso, to: todayIso }), includeDrafts: false }),
  );
  const { data: report, error, isLoading, isFetching, isPlaceholderData, refetch } = useProductionCostReport(params);
  const money = useReportMoney('IRR');
  const empty = report ? isEmptyProductionCost(report) : false;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 no-print">
        <div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">{PRODUCTION_COST_TITLE}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            هر ماه کارگاه چقدر هزینه کرده و محصول‌ها با چه بهایی وارد انبار شده‌اند.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isFetching && !isLoading && <Loader2 className="w-4 h-4 animate-spin text-indigo-500" aria-label="در حال به‌روزرسانی" />}
          <ReportActions
            onExport={async () => {
              if (report) await downloadReportWorkbook(productionCostSheets(report), productionCostFileName(report));
            }}
            disabled={!report || isPlaceholderData}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3 no-print">
        <ReportRangeFields range={{ from: params.from, to: params.to }} todayIso={todayIso} onChange={range => setParams(prev => ({ ...prev, ...range }))} />
        <IncludeDraftsToggle checked={params.includeDrafts} onChange={includeDrafts => setParams(prev => ({ ...prev, includeDrafts }))} />
      </div>
      <ReportPrintHeader wide title={PRODUCTION_COST_TITLE} meta={report ? productionCostMeta(report) : []} />
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin" />
          در حال ساخت گزارش…
        </div>
      ) : error && !report ? (
        <ErrorStateView title="گزارش هزینهٔ تولید ساخته نشد" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />
      ) : report ? (
        <>
          {error && <ErrorStateView compact title="به‌روزرسانی گزارش ناموفق بود" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />}
          <UncountedDraftsNotice drafts={report.drafts} missingFrom="در این گزارش" />
          {empty ? (
            <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">در این بازه نه هزینهٔ تولیدی ثبت شده و نه محصولی وارد انبار شده است.</p>
          ) : (
            <>
              <ProductionCostSummary report={report} money={money} />
              <ProductionCostTable report={report} money={money} />
            </>
          )}
          <ProductionCostAccounts report={report} money={money} />
        </>
      ) : null}
    </div>
  );
}
