import { REPORT_LABEL_CLASS, REPORT_SELECT_CLASS } from '../reportFieldClasses';
import {
  PROJECT_PROFIT_SEARCH_MAX, PROJECT_PROFIT_SORTS, PROJECT_PROFIT_SORT_LABELS, PROJECT_PROFIT_STATES, PROJECT_PROFIT_STATE_LABELS,
  type ProjectProfitParams, type ProjectProfitSort, type ProjectProfitState,
} from '../../../lib/reports/projectProfitReport';

/** v12: the search, state and order of «سود پروژه‌ها»; the tab asks the server for a search once the typing rests */

interface ProjectProfitFiltersProps {
  /** the search as it is typed */
  search: string;
  params: Pick<ProjectProfitParams, 'state' | 'sort'>;
  onSearch: (text: string) => void;
  onChange: (patch: Partial<ProjectProfitParams>) => void;
}

export function ProjectProfitFilters({ search, params, onSearch, onChange }: ProjectProfitFiltersProps) {
  return (
    <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm flex flex-wrap items-end gap-3 no-print">
      <label className={`${REPORT_LABEL_CLASS} grow max-w-sm`}>
        <span>جست‌وجو</span>
        <input
          type="search"
          aria-label="جست‌وجوی پروژه"
          value={search}
          maxLength={PROJECT_PROFIT_SEARCH_MAX}
          placeholder="پروژه، مشتری یا کالا"
          onChange={e => onSearch(e.target.value)}
          className={`${REPORT_SELECT_CLASS} w-full`}
        />
      </label>
      <label className={REPORT_LABEL_CLASS}>
        <span>پروژه‌ها</span>
        <select aria-label="پروژه‌ها" value={params.state ?? ''} onChange={e => onChange({ state: (e.target.value || null) as ProjectProfitState | null })} className={REPORT_SELECT_CLASS}>
          <option value="">همه</option>
          {PROJECT_PROFIT_STATES.map(s => <option key={s} value={s}>{PROJECT_PROFIT_STATE_LABELS[s]}</option>)}
        </select>
      </label>
      <label className={REPORT_LABEL_CLASS}>
        <span>ترتیب</span>
        <select aria-label="ترتیب" value={params.sort} onChange={e => onChange({ sort: e.target.value as ProjectProfitSort })} className={REPORT_SELECT_CLASS}>
          {PROJECT_PROFIT_SORTS.map(s => <option key={s} value={s}>{PROJECT_PROFIT_SORT_LABELS[s]}</option>)}
        </select>
      </label>
    </div>
  );
}
