import { useId, useState } from 'react';
import { AlertTriangle, Columns3 } from 'lucide-react';
import { formatPersianNumber } from '../../../utils';
import {
  SKIP_REASON_LABELS, STATEMENT_COLUMNS, STATEMENT_COLUMN_LABELS, readsMoney,
  type SkipReason, type StatementColumn, type StatementColumns, type StatementReading, type StatementTable,
} from './bankStatementTable';

interface StatementReadingPanelProps {
  table: StatementTable;
  columns: StatementColumns;
  reading: StatementReading;
  busy: boolean;
  onColumnsChange: (columns: StatementColumns) => void;
}

const LISTED_ROWS = 50;

/** v12: how the file was read: the column behind each kind of value, which the user can change, and the rows left aside */
export function StatementReadingPanel({ table, columns, reading, busy, onColumnsChange }: StatementReadingPanelProps) {
  const fieldId = useId();
  const incomplete = columns.date === undefined || !readsMoney(columns);
  const [open, setOpen] = useState(incomplete || reading.sideUnknown || reading.rows.length === 0);
  const { skipped } = reading;
  const reasons = [...new Set(skipped.map(s => s.reason))].map((reason): [SkipReason, number] => [reason, skipped.filter(s => s.reason === reason).length]);

  const setColumn = (kind: StatementColumn, value: string) => {
    const next: StatementColumns = { ...columns };
    if (value === '') delete next[kind];
    else next[kind] = Number(value);
    onColumnsChange(next);
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-700 text-xs">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="w-full p-3 flex flex-wrap items-center justify-between gap-2 text-right cursor-pointer">
        <span className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
          <Columns3 size={15} className="text-teal-600" />
          ستون‌هایی که خوانده شد
        </span>
        <span className="text-slate-500 dark:text-slate-400">
          {STATEMENT_COLUMNS.filter(k => columns[k] !== undefined).map(k => STATEMENT_COLUMN_LABELS[k]).join('، ') || 'هیچ ستونی انتخاب نشده است'}
          <span className="mr-2 font-bold text-teal-700 dark:text-teal-300">{open ? 'بستن' : 'دیدن و تغییر'}</span>
        </span>
      </button>

      {open && (
        <div className="px-3 pb-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {STATEMENT_COLUMNS.map(kind => (
            <div key={kind}>
              <label htmlFor={`${fieldId}-${kind}`} className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">{STATEMENT_COLUMN_LABELS[kind]}</label>
              <select
                id={`${fieldId}-${kind}`}
                value={columns[kind] ?? ''}
                disabled={busy}
                onChange={e => setColumn(kind, e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl outline-hidden focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20"
              >
                <option value="">ندارد</option>
                {table.headers.map((header, i) => <option key={i} value={i}>{header || `ستون ${formatPersianNumber(i + 1)}`}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}

      {reading.sideUnknown && (
        <p role="alert" className="mx-3 mb-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 leading-6">
          فایل یک ستون مبلغ دارد و معلوم نیست کدام ردیف برداشت است، پس همهٔ ردیف‌ها واریز خوانده شد. اگر برداشت هم دارد، ستون «{STATEMENT_COLUMN_LABELS.direction}» را انتخاب کنید.
        </p>
      )}

      {skipped.length > 0 && (
        <details className="mx-3 mb-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200">
          <summary className="cursor-pointer leading-6">
            <AlertTriangle size={13} className="inline ml-1" />
            {formatPersianNumber(skipped.length)} ردیف فایل کنار گذاشته شد: {reasons.map(([reason, count]) => `${formatPersianNumber(count)} ردیف ${SKIP_REASON_LABELS[reason]}`).join('، ')}.
          </summary>
          <ul className="mt-2 space-y-1 max-h-40 overflow-y-auto text-[11px]">
            {skipped.slice(0, LISTED_ROWS).map(s => (
              <li key={s.line}>سطر {formatPersianNumber(s.line)}، {SKIP_REASON_LABELS[s.reason]}: <bdi>{s.text}</bdi></li>
            ))}
            {skipped.length > LISTED_ROWS && <li>و {formatPersianNumber(skipped.length - LISTED_ROWS)} ردیف دیگر</li>}
          </ul>
        </details>
      )}
    </div>
  );
}
