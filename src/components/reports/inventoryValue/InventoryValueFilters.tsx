import { Calendar } from 'lucide-react';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { REPORT_DATE_INPUT_CLASS, REPORT_LABEL_CLASS, REPORT_SELECT_CLASS } from '../reportFieldClasses';
import { useCategoriesQuery } from '../../../hooks/queries/useSettingsQueries';
import {
  INVENTORY_IDLE_DAYS, INVENTORY_VALUE_SORTS, INVENTORY_VALUE_SORT_LABELS, inventoryIdleLabel,
  type InventoryIdleDays, type InventoryValueParams, type InventoryValueReport, type InventoryValueSort,
} from '../../../lib/reports/inventoryValueReport';
import { presetRange } from '../../../lib/reports/reportPeriods';

/**
 * v12: the day and the filters of «ارزش انبار». The shortcuts are the days a list is usually asked for: today, the end of the
 * last month and the end of the last year. The warehouses are those with stock on the day, so one warehouse shows no choice; the
 * chosen one stays in the list on a day it is empty.
 */

interface InventoryValueFiltersProps {
  params: InventoryValueParams;
  /** the last report that came: the warehouses to choose from */
  report: InventoryValueReport | null;
  todayIso: string;
  onChange: (patch: Partial<InventoryValueParams>) => void;
}

export function InventoryValueFilters({ params, report, todayIso, onChange }: InventoryValueFiltersProps) {
  const { data: categories } = useCategoriesQuery();
  const categoryNames = Array.from(new Set((Array.isArray(categories) ? categories : []).map(c => (c?.name ?? '').trim()).filter(Boolean)));
  const days: Array<[string, string | undefined]> = [
    ['امروز', todayIso],
    ['پایان ماه قبل', presetRange('last_month', todayIso)?.to],
    ['پایان سال قبل', presetRange('last_year', todayIso)?.to],
  ];
  const options = new Map<string, string>();
  for (const w of [...(report?.warehouses ?? []), ...(report?.warehouse ? [report.warehouse] : [])]) if (w.code !== null) options.set(w.code, w.name);

  return (
    <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3 no-print">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
        <Calendar className="w-3.5 h-3.5 text-slate-400" aria-hidden />
        <label htmlFor="inventory-value-day">موجودی پایان روز:</label>
        <JalaliDateInput id="inventory-value-day" value={params.asOf} onChange={iso => iso && onChange({ asOf: iso })} className={REPORT_DATE_INPUT_CLASS} containerClassName="inline-block" />
        <div className="flex flex-wrap gap-1" role="group" aria-label="میان‌بر تاریخ">
          {days.map(([label, day]) => day && (
            <button
              key={label}
              type="button"
              aria-pressed={params.asOf === day}
              onClick={() => onChange({ asOf: day })}
              className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition-colors ${params.asOf === day
                ? 'bg-indigo-600 border-indigo-600 text-white'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-indigo-400'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-700">
        {(options.size > 1 || params.warehouse) && (
          <label className={REPORT_LABEL_CLASS}>
            <span>انبار</span>
            <select aria-label="انبار" value={params.warehouse ?? ''} onChange={e => onChange({ warehouse: e.target.value || null })} className={REPORT_SELECT_CLASS}>
              <option value="">همه انبارها</option>
              {[...options].map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
        )}
        <label className={REPORT_LABEL_CLASS}>
          <span>دسته کالا</span>
          <select aria-label="دسته کالا" value={params.category ?? ''} onChange={e => onChange({ category: e.target.value || null })} className={REPORT_SELECT_CLASS}>
            <option value="">همه</option>
            {categoryNames.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className={REPORT_LABEL_CLASS}>
          <span>کالای بی خروج</span>
          <select
            aria-label="کالای بی خروج"
            value={params.idle ?? ''}
            onChange={e => onChange({ idle: e.target.value ? Number(e.target.value) as InventoryIdleDays : null })}
            className={REPORT_SELECT_CLASS}
          >
            <option value="">همه کالاها</option>
            {INVENTORY_IDLE_DAYS.map(d => <option key={d} value={d}>{inventoryIdleLabel(d)}</option>)}
          </select>
        </label>
        <label className={REPORT_LABEL_CLASS}>
          <span>ترتیب</span>
          <select aria-label="ترتیب" value={params.sort} onChange={e => onChange({ sort: e.target.value as InventoryValueSort })} className={REPORT_SELECT_CLASS}>
            {INVENTORY_VALUE_SORTS.map(s => <option key={s} value={s}>{INVENTORY_VALUE_SORT_LABELS[s]}</option>)}
          </select>
        </label>
      </div>
    </div>
  );
}
