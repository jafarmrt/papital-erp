import React from 'react';
import { formatPersianNumber } from '../../utils';
import type { ItemImportPreviewRow } from '../../lib/items/itemImportPreview';
import { ItemImportRowOutcome } from './ItemImportRowOutcome';
import { ItemImportSummary } from './ItemImportSummary';
import { isBlockedRow, previewRowProblems } from './useItemImportPreview';
import type { PreviewFilterMode, PreviewRow } from './types';

interface ExcelPreviewStepProps extends Omit<React.ComponentProps<typeof ItemImportSummary>, 'totalRows'> {
  previewRows: PreviewRow[];
  filteredPreviewRows: PreviewRow[];
  /** the server's answer for each row, by its 0-based index */
  serverRows: ReadonlyMap<number, ItemImportPreviewRow>;
  searchQuery: string;
  filterMode: PreviewFilterMode;
  onSearchChange: (query: string) => void;
  onFilterModeChange: (mode: PreviewFilterMode) => void;
  onCellEdit: (index: number, field: 'code' | 'name' | 'category', value: string) => void;
}

const CELL_INPUT = 'w-full text-xs font-bold px-2.5 py-1.5 rounded-lg border transition-all';
const PLAIN_INPUT = 'border-slate-300 focus:border-blue-500 focus:bg-white';

export const ExcelPreviewStep: React.FC<ExcelPreviewStepProps> = ({
  previewRows, filteredPreviewRows, serverRows, searchQuery, filterMode, onSearchChange, onFilterModeChange, onCellEdit, ...summary
}) => {
  const filters: Array<{ mode: PreviewFilterMode; label: string; count: number }> = [
    { mode: 'all', label: 'همه', count: previewRows.length },
    { mode: 'changes', label: 'فقط تغییرها', count: summary.counts.writing },
    { mode: 'issues', label: 'فقط خطاها', count: summary.problemCount },
  ];
  return (
    <div className="space-y-4">
      <ItemImportSummary totalRows={previewRows.length} {...summary} />

      <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
        <input
          type="text"
          placeholder="جست‌وجو در نام، کد یا دسته‌بندی..."
          value={searchQuery}
          onChange={e => onSearchChange(e.target.value)}
          className="flex-1 min-w-[200px] text-xs px-3 py-2 border rounded-xl bg-white focus:outline-none focus:border-blue-500"
        />
        <div className="flex border rounded-xl overflow-hidden text-xs shrink-0">
          {filters.map(f => (
            <button
              key={f.mode}
              type="button"
              aria-pressed={filterMode === f.mode}
              onClick={() => onFilterModeChange(f.mode)}
              className={`px-3 py-1.5 font-bold transition-colors cursor-pointer ${filterMode === f.mode ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-100'}`}
            >
              {f.label} ({formatPersianNumber(f.count)})
            </button>
          ))}
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-[380px] overflow-y-auto">
        <table className="w-full text-xs text-right">
          <thead className="bg-slate-900 text-slate-200 sticky top-0 z-10">
            <tr>
              <th className="p-2.5 font-bold w-12 text-center">ردیف</th>
              <th className="p-2.5 font-bold min-w-[180px]">نام محصول (قابل ویرایش)</th>
              <th className="p-2.5 font-bold min-w-[140px]">کد کالا (قابل ویرایش)</th>
              <th className="p-2.5 font-bold min-w-[110px]">دسته‌بندی</th>
              <th className="p-2.5 font-bold min-w-[280px]">چه عوض می‌شود</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filteredPreviewRows.length === 0 && (
              <tr>
                <td colSpan={5} className="p-8 text-center text-slate-500">ردیفی با این جست‌وجو و پالایش نیست.</td>
              </tr>
            )}
            {filteredPreviewRows.map((r) => {
              const server = serverRows.get(r.index);
              const problems = previewRowProblems(r, server);
              const nameTaken = r.isDuplicateInBatch || r.isDuplicateInDb;
              return (
                <tr key={r.index} className={`hover:bg-slate-50 transition-colors align-top ${problems.length > 0 ? 'bg-red-50/40' : ''}`}>
                  <td className="p-2.5 text-center text-slate-500">{formatPersianNumber(r.index + 2)}</td>
                  <td className="p-2">
                    <input
                      type="text"
                      aria-label={`نام ردیف ${formatPersianNumber(r.index + 2)}`}
                      value={r.name}
                      onChange={e => onCellEdit(r.index, 'name', e.target.value)}
                      className={`${CELL_INPUT} ${nameTaken ? 'border-red-400 bg-red-100/50 text-red-900 focus:ring-2 focus:ring-red-500' : PLAIN_INPUT}`}
                      placeholder="نام کالا..."
                    />
                  </td>
                  <td className="p-2">
                    <input
                      type="text"
                      dir="ltr"
                      aria-label={`کد ردیف ${formatPersianNumber(r.index + 2)}`}
                      value={r.code}
                      onChange={e => onCellEdit(r.index, 'code', e.target.value)}
                      className={`${CELL_INPUT} font-mono ${r.hasPrefixMismatch ? 'border-amber-400 bg-amber-100/50 text-amber-900 focus:ring-2 focus:ring-amber-500' : PLAIN_INPUT}`}
                      placeholder="کد کالا..."
                    />
                  </td>
                  <td className="p-2.5 font-medium text-slate-700">{r.category || <span className="text-slate-400 italic">در فایل نیست</span>}</td>
                  <td className="p-2.5">
                    <ItemImportRowOutcome server={server} problems={problems} blocked={isBlockedRow(r)} asking={!summary.preview && !summary.previewError} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
