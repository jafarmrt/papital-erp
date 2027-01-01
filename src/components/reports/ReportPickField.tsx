import { X } from 'lucide-react';
import { SearchableSelect } from '../SearchableSelect';
import { toPersianDigits, withCodesInText } from '../../utils';
import { REPORT_LABEL_CLASS } from './reportFieldClasses';

/**
 * v10.1.10 (D-03): انتخاب یک رکورد از فهرست انتخاب (TD-887) در پالایه زبانه‌های «گزارش‌های مدیریتی»، با دکمه حذف؛ پیش‌تر
 * درون پالایه‌های گزارش فروش بود.
 */

export interface ReportPickRow {
  id?: number | string;
  name?: string;
  code?: string;
  title?: string;
  projectCode?: string;
}

/** «نام (کد)»; the raw text, which the heading of the report and its Excel file hold too */
export const pickLabelWithCode = (name: string | undefined, code: string | undefined) => (code ? `${name ?? ''} (${code})` : name ?? '');

/** the same label on screen: Persian digits, and the code in its own direction */
const shownLabel = (label: string) => withCodesInText(toPersianDigits(label));

/** the lines of a report's heading on paper, whose filters hold such labels; its Excel file keeps the raw text */
export const printedMeta = (meta: Array<[string, string]>) => meta.map(([name, value]): [string, string] => [name, shownLabel(value)]);

interface ReportPickFieldProps {
  label: string;
  url: string;
  value: number | null | undefined;
  valueLabel?: string;
  mapRow: (row: ReportPickRow) => { value: string | number; label: string };
  onPick: (id: number | null, label?: string) => void;
}

export function ReportPickField({ label, url, value, valueLabel, mapRow, onPick }: ReportPickFieldProps) {
  return (
    <div className={REPORT_LABEL_CLASS}>
      <span>{label}</span>
      <div className="flex items-center gap-1">
        <SearchableSelect ariaLabel={label}
          value={value ?? ''}
          valueLabel={valueLabel && shownLabel(valueLabel)}
          onChange={(v, raw: ReportPickRow | undefined) => onPick(v ? Number(v) : null, raw ? mapRow(raw).label : undefined)}
          placeholder="همه"
          fetchUrl={url}
          mapResultToOption={(row: ReportPickRow) => {
            const option = mapRow(row);
            return { ...option, label: shownLabel(option.label) };
          }}
          maxResults={30}
          className="w-48"
        />
        {value ? (
          <button type="button" onClick={() => onPick(null)} aria-label={`حذف ${label}`} className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
