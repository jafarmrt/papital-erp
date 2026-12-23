import { Loader2, TrendingUp } from 'lucide-react';
import { useHasPermission } from '../../../contexts/AuthContext';
import { useProjectProfit } from '../../../hooks/reports/useProjectProfitReport';
import { useReportMoney } from '../../../hooks/reports/useReportMoney';
import { ErrorStateView } from '../../common/ErrorStateView';
import { ProjectProfitFigures } from '../../reports/projectProfit/ProjectProfitFigures';

interface ProjectProfitCardProps {
  project: { id: number; status?: string; version?: number };
}

/**
 * v12 (full review fixes, package 11): what a project cost, what it sold and its profit, on its page. Its own permission
 * decides, because a project's page is open to people who see no amounts. The figures follow the dark mode of the device as
 * they do in the reports, so the card does too, although the rest of the page stays light.
 */
export function ProjectProfitCard({ project }: ProjectProfitCardProps) {
  const canSee = useHasPermission('reports.project_profit');
  if (!canSee) return null;
  return <ProfitCard project={project} />;
}

function ProfitCard({ project }: ProjectProfitCardProps) {
  const { data, error, isLoading, isFetching, refetch } = useProjectProfit(project.id, `${project.status ?? ''}:${project.version ?? ''}`);
  const money = useReportMoney('all');
  const headingId = `project-${project.id}-profit`;
  return (
    <section className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 space-y-3" aria-labelledby={headingId}>
      <div className="flex items-center gap-2 flex-wrap">
        <h3 id={headingId} className="font-bold text-slate-800 dark:text-white text-xs flex items-center gap-1.5">
          <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-300" aria-hidden="true" />
          هزینه و سود این پروژه
        </h3>
        {data && !data.finished && <span className="text-[11px] font-bold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded-lg px-2 py-0.5">تا امروز</span>}
        {isFetching && !isLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" aria-label="در حال به‌روزرسانی" />}
      </div>
      {isLoading ? (
        <p className="flex items-center gap-2 text-slate-500 dark:text-slate-300"><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />در حال حساب کردن…</p>
      ) : error ? (
        <ErrorStateView compact title="سود پروژه حساب نشد" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />
      ) : null}
      {data && <ProjectProfitFigures row={data} money={money} />}
    </section>
  );
}
