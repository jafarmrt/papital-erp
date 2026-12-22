import React, { useMemo, useState } from 'react';
import { AlertCircle, Building2, Check, HelpCircle, Minus, RefreshCw, Search, Truck } from 'lucide-react';
import { formatPersianNumber } from '../../utils';
import { formatPersianPhone } from '../../utils/cardValidation';
import type { PartyImportDecision } from '../../lib/customers/partyImportPlan';
import { isWritingRow, partyDecisionLabel, type PlannedSheetRow } from '../../lib/customers/partyExcelRows';
import { partyTypeCellLabel } from '../../lib/customers/partyTypeCell';
import { searchMatches } from '../../lib/search/searchText';

/** The state a row is shown and counted in */
export type PartyRowState = 'create' | 'update' | 'unchanged' | 'ask' | 'error';

export function partyRowState(row: PlannedSheetRow): PartyRowState {
  if (row.plan.action === 'update' && !isWritingRow(row)) return 'unchanged';
  return row.plan.action;
}

const MATCHED_BY = { id: 'با شناسه', name: 'با نام', decision: 'به تصمیم شما' } as const;

const STATE_BADGES: Record<PartyRowState, { label: string; tone: string; icon: React.ReactNode }> = {
  create: { label: 'ثبت جدید', tone: 'bg-emerald-100 text-emerald-800', icon: <Check size={11} /> },
  update: { label: 'به‌روزرسانی', tone: 'bg-sky-100 text-sky-800', icon: <RefreshCw size={11} /> },
  unchanged: { label: 'بدون تغییر', tone: 'bg-slate-100 text-slate-600', icon: <Minus size={11} /> },
  ask: { label: 'نیازمند تصمیم', tone: 'bg-amber-100 text-amber-800', icon: <HelpCircle size={12} /> },
  error: { label: 'خطا', tone: 'bg-rose-100 text-rose-700', icon: <AlertCircle size={12} /> },
};

const TILES: Array<{ state: PartyRowState | 'all'; label: string; tone: string }> = [
  { state: 'all', label: 'کل سطرهای فایل', tone: 'bg-slate-50 border-slate-200 text-slate-800' },
  { state: 'create', label: 'آماده ثبت جدید', tone: 'bg-emerald-50 border-emerald-200 text-emerald-700' },
  { state: 'update', label: 'آماده به‌روزرسانی', tone: 'bg-sky-50 border-sky-200 text-sky-700' },
  { state: 'ask', label: 'نیازمند تصمیم شما', tone: 'bg-amber-50 border-amber-200 text-amber-800' },
  { state: 'error', label: 'خطا یا نیازمند اصلاح', tone: 'bg-rose-50 border-rose-200 text-rose-700' },
];

function PartyTypeBadge({ row }: { row: PlannedSheetRow }) {
  const type = row.row.partyType;
  const existing = row.plan.action === 'update' || (row.plan.action === 'ask' && row.plan.party.sheetRow === undefined);
  const tone = type === 'supplier' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : type === 'both' ? 'bg-purple-50 text-purple-700 border-purple-200'
      : type === undefined && existing ? 'bg-slate-50 text-slate-600 border-slate-200' : 'bg-blue-50 text-blue-700 border-blue-200';
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border ${tone}`}>
      {type === 'supplier' ? <Truck size={10} /> : <Building2 size={10} />}
      {partyTypeCellLabel(type, existing)}
    </span>
  );
}

/** What the row will do, in words: the party it goes to and why, every «from … to …», the question or the error */
function RowEffect({ row, onDecide }: { row: PlannedSheetRow; onDecide: (row: PlannedSheetRow, decision: PartyImportDecision | '') => void }) {
  const { plan, question } = row;
  return (
    <div className="space-y-1 text-[11px] leading-relaxed">
      {question && (
        <>
          <p className="text-amber-800">{question.message}</p>
          <select
            aria-label={`تصمیم برای ردیف ${formatPersianNumber(row.sheetRow)}`}
            value={row.row.decision ?? ''}
            onChange={e => onDecide(row, e.target.value as PartyImportDecision | '')}
            className="w-full max-w-xs px-2 py-1 bg-white border border-amber-300 rounded-lg text-[11px] text-slate-700"
          >
            <option value="">فعلاً ثبت نشود</option>
            {question.choices.map(choice => <option key={choice} value={choice}>{partyDecisionLabel(question.by, choice)}</option>)}
          </select>
        </>
      )}
      {plan.action === 'error' && <p className="text-rose-600">{plan.message}</p>}
      {plan.action === 'create' && (plan.note ? <p className="text-slate-600">{plan.note}</p> : <p className="text-emerald-700">طرف حساب تازه ساخته می‌شود.</p>)}
      {plan.action === 'update' && (
        <>
          <p className="text-slate-600">طرف حساب «{plan.party.name}» ({MATCHED_BY[plan.by]})</p>
          <ul className="space-y-0.5">
            {plan.changes.map(change => (
              <li key={change.label} className="text-slate-700">
                <span className="text-slate-500">{change.label}: </span>
                از «{change.from || 'خالی'}» به «<b>{change.to}</b>»
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Step 2 of the party Excel window: what each row of the file will do before anything is written */
export function CustomerImportPreviewStep({ rows, onDecide, onDecideAll }: {
  rows: PlannedSheetRow[];
  onDecide: (row: PlannedSheetRow, decision: PartyImportDecision | '') => void;
  onDecideAll: (decision: PartyImportDecision) => void;
}) {
  const [shown, setShown] = useState<PartyRowState | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const counts = useMemo(() => {
    const byState: Record<PartyRowState | 'all', number> = { all: rows.length, create: 0, update: 0, unchanged: 0, ask: 0, error: 0 };
    for (const row of rows) byState[partyRowState(row)]++;
    return byState;
  }, [rows]);
  const visible = useMemo(() => rows.filter(r =>
    (shown === 'all' || partyRowState(r) === shown || (shown === 'ask' && r.question !== null))
    && searchMatches(searchQuery, r.row.name, r.row.phone, r.row.contactName, r.row.city)), [rows, shown, searchQuery]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {TILES.map(tile => (
          <button
            key={tile.state} type="button" aria-pressed={shown === tile.state} onClick={() => setShown(tile.state)}
            className={`p-3 border rounded-xl text-center cursor-pointer ${tile.tone} ${shown === tile.state ? 'ring-2 ring-blue-400' : ''}`}
          >
            <span className="text-[11px] block mb-0.5">{tile.label}</span>
            <span className="text-base font-black">{formatPersianNumber(counts[tile.state])}</span>
          </button>
        ))}
      </div>

      {counts.ask > 0 && (
        <div role="status" className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-2">
          <p>
            {formatPersianNumber(counts.ask)} ردیف شاید همان طرف حسابی باشد که از پیش هست. برای هر کدام بگویید همان است یا نه؛ ردیفی که تصمیمی ندارد ثبت نمی‌شود.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onDecideAll('same')} className="px-2.5 py-1 bg-white border border-amber-300 rounded-lg font-bold cursor-pointer">همه همان طرف حساب‌اند</button>
            <button type="button" onClick={() => onDecideAll('separate')} className="px-2.5 py-1 bg-white border border-amber-300 rounded-lg font-bold cursor-pointer">همه طرف حساب دیگری‌اند</button>
          </div>
        </div>
      )}

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <p className="text-[11px] text-slate-500">
          خانه خالی در فایل چیزی را پاک نمی‌کند.{counts.unchanged > 0 && ` ${formatPersianNumber(counts.unchanged)} ردیف با اطلاعات کنونی یکی است و نوشته نمی‌شود.`}
        </p>
        <div className="relative sm:w-72">
          <input
            type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="جست‌وجو در سطرهای پیش‌نمایش" placeholder="جست‌وجو در سطرهای پیش‌نمایش..."
            className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-hidden"
          />
          <Search size={14} className="absolute left-2.5 top-2.5 text-slate-500" />
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-2xs">
        <div className="overflow-x-auto max-h-[360px]">
          <table className="w-full text-right border-collapse text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10 text-slate-600 font-bold">
              <tr>
                <th className="py-2.5 px-3 w-12 text-center">ردیف</th>
                <th className="py-2.5 px-3">وضعیت</th>
                <th className="py-2.5 px-3">نام در فایل</th>
                <th className="py-2.5 px-3">نوع</th>
                <th className="py-2.5 px-3">شماره تماس</th>
                <th className="py-2.5 px-3">چه می‌شود</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.length === 0 && (
                <tr><td colSpan={6} className="py-8 text-center text-slate-500 text-xs">سطری با این شرط‌ها نیست.</td></tr>
              )}
              {visible.map(r => {
                const badge = STATE_BADGES[partyRowState(r)];
                return (
                  <tr key={r.sheetRow} data-testid={`party-row-${r.sheetRow}`} className="hover:bg-slate-50/80 transition-colors align-top">
                    <td className="py-2 px-3 text-center text-slate-500">{formatPersianNumber(r.sheetRow)}</td>
                    <td className="py-2 px-3">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold whitespace-nowrap ${badge.tone}`}>{badge.icon} {badge.label}</span>
                    </td>
                    <td className="py-2 px-3 font-bold text-slate-800">{r.row.name || <span className="text-rose-500 font-normal">نامشخص</span>}</td>
                    <td className="py-2 px-3 text-slate-600"><PartyTypeBadge row={r} /></td>
                    <td className="py-2 px-3 text-slate-600 text-[11px] dir-ltr text-right whitespace-nowrap">{formatPersianPhone(r.row.phone) || '—'}</td>
                    <td className="py-2 px-3 min-w-56"><RowEffect row={r} onDecide={onDecide} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
