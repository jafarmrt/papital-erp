import { useId, useState } from 'react';
import { AlertTriangle, Columns3 } from 'lucide-react';
import { formatPersianNumber } from '../../../utils';
import {
  STATEMENT_COLUMNS, STATEMENT_COLUMN_LABELS, readsMoney, type StatementColumn, type StatementColumns, type StatementSheet, type StatementTable,
} from './bankStatementTable';
import { SKIP_REASON_LABELS, type SkipReason, type StatementReading } from './bankStatementRows';

interface StatementReadingPanelProps {
  sheets: StatementSheet[];
  table: StatementTable;
  columns: StatementColumns;
  reading: StatementReading;
  busy: boolean;
  /** `sideSettled`: the user said whose side the open column of «بد» and «بس» is */
  onColumnsChange: (columns: StatementColumns, sideSettled?: boolean) => void;
  /** without a header row the program looks for it in the sheet */
  onTableChange: (sheet: number, header?: number) => void;
}

const LISTED_ROWS = 50;
const selectClass = 'w-full px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl outline-hidden focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20';
const answerClass = 'px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-800 font-bold cursor-pointer disabled:opacity-50';
const labelClass = 'block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300';

/** the first filled lines of a sheet, one of which holds the headers */
const headerOptions = ({ lines }: StatementSheet) => lines.slice(0, LISTED_ROWS)
  .map((cells, i) => ({ i, text: cells.map(c => String(c ?? '').trim()).filter(Boolean).join('، ').slice(0, 80) })).filter(o => o.text !== '');

/** v12: how the file was read: the sheet, the header row and the column behind each kind of value, which the user can change, and the rows left aside */
export function StatementReadingPanel({ sheets, table, columns, reading, busy, onColumnsChange, onTableChange }: StatementReadingPanelProps) {
  const fieldId = useId();
  const incomplete = columns.date === undefined || !readsMoney(columns);
  const [open, setOpen] = useState(incomplete || reading.sideUnknown || reading.againstBalance || reading.sideColumn !== null || reading.rows.length === 0);
  const { skipped } = reading;
  const reasons = [...new Set(skipped.map(s => s.reason))].map((reason): [SkipReason, number] => [reason, skipped.filter(s => s.reason === reason).length]);

  const setColumn = (kind: StatementColumn, value: string) => {
    const next: StatementColumns = { ...columns };
    if (value === '') delete next[kind];
    else next[kind] = Number(value);
    // «بد/بس» is the side of the row or of the balance, never of both
    if (next.direction !== undefined && next.direction === next.balanceSide) delete next[kind === 'direction' ? 'balanceSide' : 'direction'];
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

      {sheets.length > 1 && (
        <p className="mx-3 mb-3 leading-6 text-slate-600 dark:text-slate-300">
          این فایل {formatPersianNumber(sheets.length)} برگه دارد و فقط برگهٔ «{table.sheetName}» خوانده شده است. برگه را از بخش «دیدن و تغییر» عوض کنید.
        </p>
      )}
      {!table.headerFound && incomplete && (
        <p role="alert" className="mx-3 mb-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 leading-6">
          سطر عنوان ستون‌ها در این برگه پیدا نشد. سطری را که نام ستون‌ها در آن است انتخاب کنید و بعد ستون تاریخ و مبلغ را مشخص کنید.
        </p>
      )}

      {open && (
        <div className="px-3 pb-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {sheets.length > 1 && (
            <div>
              <label htmlFor={`${fieldId}-sheet`} className={labelClass}>برگهٔ فایل</label>
              <select id={`${fieldId}-sheet`} value={table.sheet} disabled={busy} onChange={e => onTableChange(Number(e.target.value))} className={selectClass}>
                {sheets.map((sheet, i) => <option key={i} value={i}>{sheet.name}</option>)}
              </select>
            </div>
          )}
          <div className={sheets.length > 1 ? 'sm:col-span-2' : 'sm:col-span-3'}>
            <label htmlFor={`${fieldId}-header`} className={labelClass}>سطر عنوان ستون‌ها</label>
            <select id={`${fieldId}-header`} value={table.header} disabled={busy} onChange={e => onTableChange(table.sheet, Number(e.target.value))} className={selectClass}>
              {headerOptions(sheets[table.sheet]).map(o => <option key={o.i} value={o.i}>سطر {formatPersianNumber(o.i + 1)}: {o.text}</option>)}
            </select>
          </div>
          {STATEMENT_COLUMNS.map(kind => (
            <div key={kind}>
              <label htmlFor={`${fieldId}-${kind}`} className={labelClass}>{STATEMENT_COLUMN_LABELS[kind]}</label>
              <select
                id={`${fieldId}-${kind}`}
                value={columns[kind] ?? ''}
                disabled={busy}
                onChange={e => setColumn(kind, e.target.value)}
                className={selectClass}
              >
                <option value="">ندارد</option>
                {table.headers.map((header, i) => <option key={i} value={i}>{header || `ستون ${formatPersianNumber(i + 1)}`}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}

      {table.inToman && (
        <p className="mx-3 mb-3 leading-6 text-slate-600 dark:text-slate-300">این فایل مبلغ‌ها را به تومان نوشته است، پس هر مبلغ و مانده ده برابر و به ریال خوانده شد.</p>
      )}
      {reading.sideUnknown && (
        <p role="alert" className="mx-3 mb-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 leading-6">
          فایل یک ستون مبلغ دارد و معلوم نیست کدام ردیف برداشت است، پس همهٔ ردیف‌ها واریز خوانده شد. اگر برداشت هم دارد، ستون «{STATEMENT_COLUMN_LABELS.direction}» را انتخاب کنید.
        </p>
      )}
      {reading.sideColumn !== null && (
        <div role="alert" className="mx-3 mb-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 leading-6">
          <p>
            معلوم نیست ستون «{table.headers[reading.sideColumn] || `ستون ${formatPersianNumber(reading.sideColumn + 1)}`}» واریز و برداشت هر ردیف را می‌گوید یا بدهکار و بستانکار بودن مانده را، پس بعضی ردیف‌ها کنار گذاشته شد. این ستون کدام را می‌گوید؟
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => setColumn('direction', String(reading.sideColumn))} className={answerClass}>واریز یا برداشت بودن ردیف</button>
            <button type="button" disabled={busy} onClick={() => onColumnsChange(columns, true)} className={answerClass}>بدهکار یا بستانکار بودن مانده</button>
          </div>
        </div>
      )}
      {reading.againstBalance && reading.rows.length > 0 && (
        <p role="alert" className="mx-3 mb-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 leading-6">
          ماندهٔ فایل خلاف واریز و برداشت ردیف‌ها تغییر می‌کند. ببینید ستون واریز و برداشت جابه‌جا انتخاب نشده باشد.
        </p>
      )}

      {skipped.length > 0 && !incomplete && (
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
