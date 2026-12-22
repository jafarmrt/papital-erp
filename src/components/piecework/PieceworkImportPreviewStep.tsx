import React, { useState } from 'react';
import { AlertTriangle, Check, Info, Loader2 } from 'lucide-react';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { replaceNeedsWholeFile, taskImportCounts, type TaskImportChange, type TaskImportField, type TaskImportPlanRow, type TaskImportRemoval } from '../../lib/piecework/taskImport';
import type { RialDisplay } from '../../lib/rialDisplay';
import { searchMatches } from '../../lib/search/searchText';
import { formatPersianCode, formatPersianNumber } from '../../utils';
import { ImportChangeLine } from '../common/ImportChangeLine';
import type { PieceworkTaskFile } from './pieceworkExcelUtils';
import type { PieceworkImportMode, PieceworkTaskImport } from './usePieceworkTaskImport';

const ACTIONS: Record<TaskImportPlanRow['action'], { text: string; className: string }> = {
  create: { text: 'عنوان تازه', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  update: { text: 'تغییر می‌کند', className: 'bg-blue-50 text-blue-800 border-blue-200' },
  none: { text: 'بی‌تغییر', className: 'bg-slate-50 text-slate-600 border-slate-200' },
  refused: { text: 'ثبت نمی‌شود', className: 'bg-red-50 text-red-800 border-red-200' },
};

const FIELD_LABELS: Record<TaskImportField, string> = { title: 'عنوان', category: 'دسته‌بندی', defaultRate: 'نرخ پایه', unit: 'واحد', description: 'توضیحات' };

const MODES: ReadonlyArray<{ mode: PieceworkImportMode; title: string; text: string; on: string; dot: string }> = [
  {
    mode: 'upsert', title: 'افزودن و به‌روزرسانی (پیشنهادی)', on: 'bg-white border-blue-500 ring-2 ring-blue-500/20', dot: 'bg-blue-600 text-white',
    text: 'عنوان تازه افزوده می‌شود و عنوان هم‌کد یا هم‌نام عوض می‌شود. خانهٔ خالی یعنی «بی‌تغییر».',
  },
  {
    mode: 'replace', title: 'جایگزینی کامل', on: 'bg-rose-50/50 border-rose-500 ring-2 ring-rose-500/20', dot: 'bg-rose-600 text-white',
    text: 'مانند بالا، و عنوانی که در فایل نیست از فهرست حذف می‌شود. نرخ شخصی همکاران برای عنوان‌های فایل می‌ماند.',
  },
];

function ModeSwitch({ mode, onChange, disabled }: { mode: PieceworkImportMode; onChange: (mode: PieceworkImportMode) => void; disabled: boolean }) {
  return (
    <div role="radiogroup" aria-label="شیوهٔ ثبت فایل" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {MODES.map(m => (
        <button key={m.mode} type="button" role="radio" aria-checked={mode === m.mode} disabled={disabled} onClick={() => onChange(m.mode)}
          className={`p-3 rounded-xl border text-right transition-all flex items-start gap-3 cursor-pointer ${mode === m.mode ? m.on : 'bg-white/60 border-slate-200 hover:bg-white'}`}>
          <span className={`p-1 rounded-full mt-0.5 ${mode === m.mode ? m.dot : 'bg-slate-200 text-transparent'}`}><Check size={12} /></span>
          <span>
            <span className="text-xs font-black text-slate-900 block">{m.title}</span>
            <span className="text-xs text-slate-600 leading-relaxed">{m.text}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function RemovedTasks({ removed }: { removed: readonly TaskImportRemoval[] }) {
  return (
    <details open={removed.length <= 10} className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-900">
      <summary className="font-black cursor-pointer">{formatPersianNumber(removed.length)} عنوان در فایل نیست و از فهرست حذف می‌شود</summary>
      <ul className="mt-2 space-y-1 max-h-40 overflow-y-auto">
        {removed.map(t => (
          <li key={t.id}>
            <span className="font-bold">{t.title}</span> ({formatPersianCode(t.code)})
            {t.personalRates > 0 && <span className="font-bold">، با نرخ شخصی {formatPersianNumber(t.personalRates)} همکار</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

const valueText = (change: TaskImportChange, value: string, rial: RialDisplay) =>
  change.field === 'defaultRate' ? rial.amount(value) : value || 'خالی';

function PlanRow({ row, sheetRow, rial }: { row: TaskImportPlanRow; sheetRow: number; rial: RialDisplay }) {
  const action = ACTIONS[row.action];
  // the title of a new task already stands in its own column
  const changes = row.changes.filter(c => c.field !== 'title' || c.from !== null);
  return (
    <tr className={row.action === 'refused' ? 'bg-rose-50/60' : 'hover:bg-slate-50/70'}>
      <td className="p-2.5 text-center text-slate-500 align-top">{formatPersianNumber(sheetRow)}</td>
      <td className="p-2.5 text-slate-600 align-top">{row.code ? formatPersianCode(row.code) : row.action === 'create' && 'خودکار'}</td>
      <td className="p-2.5 text-slate-900 font-bold align-top">{row.title || 'بی عنوان'}</td>
      <td className="p-2.5 align-top space-y-1">
        <span className={`inline-block font-bold px-2 py-0.5 rounded-md border ${action.className}`}>{action.text}</span>
        {changes.length > 0 && (
          <ul className="space-y-0.5">
            {changes.map(c => (
              <ImportChangeLine key={c.field} label={FIELD_LABELS[c.field]} from={c.from === null ? null : valueText(c, c.from, rial)} to={valueText(c, c.to, rial)}
                className={c.field === 'defaultRate' && c.from !== null ? 'text-amber-900 font-bold' : undefined} />
            ))}
          </ul>
        )}
        {row.error && <div className="flex items-start gap-1 font-bold text-red-800"><AlertTriangle size={12} className="shrink-0 mt-0.5" />{row.error}</div>}
        {row.notes.map(note => <div key={note} className="flex items-start gap-1 text-slate-600"><Info size={12} className="shrink-0 mt-0.5" />{note}</div>)}
      </td>
    </tr>
  );
}

function Counts({ taskImport }: { taskImport: PieceworkTaskImport }) {
  const counts = taskImportCounts(taskImport.preview);
  const tiles: Array<[string, number]> = [
    ['عنوان تازه', counts.created], ['تغییرکرده', counts.updated], ['با نرخ تازه', counts.rateChanged], ['بی‌تغییر', counts.unchanged], ['ردیف با خطا', counts.refused],
  ];
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3">
      {tiles.map(([label, count]) => (
        <div key={label} className="p-3 bg-slate-50 border border-slate-200 rounded-2xl text-center">
          <dt className="text-xs text-slate-600 font-bold">{label}</dt>
          <dd className="text-base font-black text-slate-800 mt-0.5">{taskImport.preview ? formatPersianNumber(count) : '…'}</dd>
        </div>
      ))}
    </dl>
  );
}

interface PieceworkImportPreviewStepProps {
  file: PieceworkTaskFile;
  taskImport: PieceworkTaskImport;
}

/** v12 full review, package 5: what the task Excel file does («از … به …») and which tasks a full replacement removes, before anything is saved */
export const PieceworkImportPreviewStep: React.FC<PieceworkImportPreviewStepProps> = ({ file, taskImport }) => {
  const rial = useRialDisplay();
  const [query, setQuery] = useState('');
  const { preview, previewError, mode } = taskImport;
  const rows = (preview?.rows ?? []).filter(r => searchMatches(query, r.title, r.code, r.changes.map(c => c.to).join(' ')));
  return (
    <div className="space-y-4">
      <ModeSwitch mode={mode} onChange={taskImport.setMode} disabled={taskImport.isSaving} />
      <Counts taskImport={taskImport} />
      {previewError && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800 flex items-center justify-between gap-3">
          <span>پیش‌نمایش تغییرها گرفته نشد: {previewError}</span>
          <button type="button" onClick={taskImport.askAgain} className="font-bold underline shrink-0 cursor-pointer">دوباره بیازمایید</button>
        </div>
      )}
      {!preview && !previewError && (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-600"><Loader2 size={16} className="animate-spin" /> در حال سنجش فایل با سامانه…</div>
      )}
      {preview && replaceNeedsWholeFile(mode, preview.rows) && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs font-bold text-red-800">
          فایل ردیف نادرست دارد، پس معلوم نیست کدام عنوان‌ها باید حذف شوند. برای جایگزینی کامل، اول آن ردیف‌ها را در فایل درست کنید.
        </div>
      )}
      {preview && preview.removed.length > 0 && <RemovedTasks removed={preview.removed} />}
      {preview && (
        <>
          <input type="text" aria-label="جست‌وجو در ردیف‌های پیش‌نمایش" placeholder="جست‌وجو در ردیف‌های پیش‌نمایش…" value={query} onChange={e => setQuery(e.target.value)}
            className="w-full sm:w-72 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-blue-500" />
          <div className="border border-slate-200 rounded-2xl max-h-80 overflow-y-auto">
            <table className="w-full text-right text-xs border-collapse">
              <thead className="bg-slate-100 text-slate-700 font-black sticky top-0 border-b border-slate-200">
                <tr>
                  <th className="p-2.5 w-12 text-center">ردیف</th>
                  <th className="p-2.5 w-24">کد</th>
                  <th className="p-2.5">عنوان کار</th>
                  <th className="p-2.5">چه عوض می‌شود</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(r => <PlanRow key={r.row} row={r} sheetRow={file.rowNumbers[r.row - 1] ?? r.row} rial={rial} />)}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
