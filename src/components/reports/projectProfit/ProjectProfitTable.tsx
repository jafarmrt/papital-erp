import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronLeft } from 'lucide-react';
import { useViewerAccess } from '../../../contexts/AuthContext';
import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { fin } from '../../../lib/financialDecimal';
import { canOpenPage } from '../../../lib/permissions/pageAccess';
import { projectStatusLabel } from '../../../lib/projects/projectStatus';
import { PROJECT_PROFIT_GAP_LABELS, isZeroAmount, projectProfitWarnings, type ProjectProfitReport, type ProjectProfitRow } from '../../../lib/reports/projectProfitReport';
import { formatPersianNumber } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { ReportPager } from '../ReportPager';
import { ProjectProfitFigures } from './ProjectProfitFigures';

/**
 * v12: the projects of «سود پروژه‌ها», one page of the server's rows with the totals of all of them. A row opens to the figures
 * the project's own page shows, so a reader without the projects section sees them too.
 */

interface ProjectProfitTableProps {
  report: ProjectProfitReport;
  money: ReportMoney;
  onPage: (page: number) => void;
}

const TH = 'px-3 py-2 text-[11px] font-black text-slate-600 dark:text-slate-300 whitespace-nowrap print:whitespace-normal print:px-1.5';
const TD = 'px-3 py-2 text-xs text-slate-800 dark:text-slate-100 whitespace-nowrap align-top print:whitespace-normal print:px-1.5 print:text-[11px]';
const SMALL = 'block text-[11px] font-normal font-sans text-slate-500 dark:text-slate-400';
const COLUMNS = 7;

function ProfitCell({ value, money }: { value: string | undefined; money: ReportMoney }) {
  const color = value === undefined ? 'text-slate-400' : fin(value).isNegative() ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300';
  return <td className={`${TD} font-mono font-black`}><span className={color}>{money.format(value)}</span></td>;
}

function ProjectRow({ row, money, opensProjects }: { row: ProjectProfitRow; money: ReportMoney; opensProjects: boolean }) {
  const [open, setOpen] = useState(false);
  const panelId = `project-profit-${row.projectId}`;
  const warnings = projectProfitWarnings(row, value => `${money.format(value)} ${money.label}`);
  return (
    <>
      <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-700/40">
        <td className={`${TD} min-w-[12rem] print:min-w-0`}>
          <div className="flex items-start gap-2">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panelId}
              aria-label={`جزئیات سود ${row.title}`}
              onClick={() => setOpen(value => !value)}
              className="p-1 rounded-lg border border-slate-200 dark:border-slate-600 text-slate-500 dark:text-slate-300 hover:border-indigo-400 cursor-pointer no-print"
            >
              {open ? <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
            </button>
            <div>
              {opensProjects
                ? <Link to={`/projects/${row.projectId}`} className="font-bold text-indigo-700 dark:text-indigo-300 hover:underline">{row.title}</Link>
                : <span className="font-bold">{row.title}</span>}
              <span className={SMALL}>
                <span className="font-mono"><CodeText value={row.projectCode} /></span>
                {row.customerName && `، ${row.customerName}`}
              </span>
              {/* the details do not print, so what a reader must know stands under the name on paper */}
              {warnings.map(text => <span key={text} className="hidden print:block text-[10px] font-normal text-slate-600">{text}</span>)}
            </div>
          </div>
        </td>
        <td className={TD}>
          {projectStatusLabel(row.status)}
          {row.gap && <span className={SMALL}>{PROJECT_PROFIT_GAP_LABELS[row.gap]}</span>}
          {warnings.length > 0 && <span className="block text-[11px] font-bold text-amber-700 dark:text-amber-300 no-print">{formatPersianNumber(warnings.length)} نکته در جزئیات</span>}
        </td>
        <td className={`${TD} font-mono`}>{money.format(row.cost.withoutWages)}</td>
        <td className={`${TD} font-mono`}>{money.format(row.cost.wages)}</td>
        <td className={`${TD} font-mono`}>
          {money.format(row.sales.total)}
          {!isZeroAmount(row.sales.estimated) && <span className={SMALL}>برآورد: {money.format(row.sales.estimated)}</span>}
        </td>
        <ProfitCell value={row.profit?.withoutWages} money={money} />
        <ProfitCell value={row.profit?.withWages} money={money} />
      </tr>
      {open && (
        <tr id={panelId} className="no-print">
          <td colSpan={COLUMNS} className="px-4 py-3 bg-white dark:bg-slate-800 whitespace-normal">
            {/* on a phone the figures keep to the width of the screen instead of that of the list */}
            <div className="max-lg:sticky max-lg:right-4 max-lg:w-[calc(100vw-4rem)]"><ProjectProfitFigures row={row} money={money} /></div>
          </td>
        </tr>
      )}
    </>
  );
}

export function ProjectProfitTable({ report, money, onPage }: ProjectProfitTableProps) {
  const opensProjects = canOpenPage('/projects', useViewerAccess());
  const { totals } = report;
  return (
    <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-right" aria-label="سود به تفکیک پروژه">
          <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className={TH}>پروژه</th>
              <th className={TH}>وضعیت</th>
              <th className={TH}>هزینه بی دستمزد ({money.label})</th>
              <th className={TH}>کارمزد ({money.label})</th>
              <th className={TH}>فروش ({money.label})</th>
              <th className={TH}>سود بی دستمزد ({money.label})</th>
              <th className={TH}>سود با دستمزد ({money.label})</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {report.rows.length === 0 ? (
              <tr>
                <td colSpan={COLUMNS} className="px-3 py-10 text-center text-sm text-slate-500">با این شرط‌ها پروژه‌ای نیست.</td>
              </tr>
            ) : report.rows.map(row => <ProjectRow key={row.projectId} row={row} money={money} opensProjects={opensProjects} />)}
          </tbody>
          {report.rows.length > 0 && (
            <tfoot className="print:table-row-group bg-indigo-50/60 dark:bg-indigo-900/20 border-t-2 border-indigo-200 dark:border-indigo-800">
              <tr>
                <td className={`${TD} font-black`} colSpan={2}>جمع همه ردیف‌ها ({formatPersianNumber(totals.projects)} پروژه)</td>
                <td className={`${TD} font-mono font-black`}>{money.format(totals.cost.withoutWages)}</td>
                <td className={`${TD} font-mono font-black`}>{money.format(totals.wages)}</td>
                <td className={`${TD} font-mono font-black`}>{money.format(totals.sales)}</td>
                <ProfitCell value={totals.profit.withoutWages} money={money} />
                <ProfitCell value={totals.profit.withWages} money={money} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <ReportPager total={report.total} page={report.page} limit={report.limit} onPage={onPage} />
    </div>
  );
}
