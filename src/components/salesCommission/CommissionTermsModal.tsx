import { useId, useState } from 'react';
import toast from 'react-hot-toast';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Target, Trash2, X } from 'lucide-react';
import { fetchJson } from '../../api';
import { errorMessageOf } from '../../utils';
import { useCommissionTermsQuery } from '../../hooks/queries/useSalesCommissionQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { useSeededForm } from '../../hooks/useSeededForm';
import { normalizeDecimalString } from '../../lib/numericInput';
import { invalidateDomain } from '../../lib/queryInvalidation';
import { readStateOf } from '../../lib/readState';
import { rowKeyOf, withFreshRowKeys, withRowKey, type KeyedRow } from '../../lib/rowKey';
import { commissionTermsRefusal, sortedCommissionTerms, type CommissionTermView, type CommissionTermsView } from '../../lib/salesCommission/commissionTerms';
import { DecimalInput, refuseInvalidDecimalInputs } from '../common/DecimalInput';
import { DialogLayer } from '../common/DialogLayer';
import { JalaliDateInput } from '../common/JalaliDateInput';
import { ListState, ReadNotice } from '../common/ListState';
import { RialEquivalent } from '../common/RialEquivalent';

type TermRow = CommissionTermView & KeyedRow;
const EMPTY_TERM: CommissionTermView = { effectiveFrom: '', percent: '', monthlyTarget: '', targetBonus: '' };
const FIELD = 'w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 font-mono';
const LABEL = 'block text-[11px] font-bold text-slate-700 mb-1';

const clean = (value: string): string => normalizeDecimalString(value) || '0';
const rowsOf = (view: CommissionTermsView | undefined): TermRow[] => withFreshRowKeys((view?.terms ?? []).map(term => ({ ...term })));

/**
 * v12 evaluation: the commission percent, the monthly target and its bonus of one seller, each row from its start day. A
 * change from a day on is a new row; the rows before it, and the months they cover, stay as they are.
 */
export function CommissionTermsModal({ personnelId, fullName, onClose }: { personnelId: number; fullName: string; onClose: () => void }) {
  const query = useCommissionTermsQuery(personnelId);
  const opening = useOpeningRead(query, true);
  const view = opening.data;
  const { form: rows, edit: setRows } = useSeededForm<CommissionTermsView, TermRow[]>(view, rowsOf);
  // the version the rows on screen were filled from: a newer read does not pass another one's change as seen
  const [seeded, setSeeded] = useState<CommissionTermsView | undefined>(view);
  const [edited, setEdited] = useState(false);
  if (!edited && seeded !== view) setSeeded(view);
  const [saving, setSaving] = useState(false);
  const queryClient = useQueryClient();
  const close = useAskBeforeClose(onClose, edited ? rows : null, { open: true });

  const change = (next: (rows: TermRow[]) => TermRow[]) => { setEdited(true); setRows(next); };
  const setTerm = (index: number, part: Partial<CommissionTermView>) => change(all => all.map((row, i) => (i === index ? { ...row, ...part } : row)));
  const body = sortedCommissionTerms(rows.map(row => ({
    effectiveFrom: row.effectiveFrom, percent: clean(row.percent), monthlyTarget: clean(row.monthlyTarget), targetBonus: clean(row.targetBonus),
  })));
  const refusal = edited ? commissionTermsRefusal(body) : null;

  const save = async (from: Element) => {
    if (saving || !seeded || refuseInvalidDecimalInputs(from)) return;
    if (refusal) { toast.error(refusal.message); return; }
    setSaving(true);
    try {
      await fetchJson(`/sales-commission/sellers/${personnelId}/terms`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: seeded.version, terms: body }),
      });
      toast.success(`هدف و پورسانت ${fullName} ذخیره شد.`);
      void invalidateDomain(queryClient, 'piecework');
      onClose();
    } catch (err) {
      toast.error(errorMessageOf(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="commission-terms-title" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 z-[60]" dir="rtl">
      <DialogLayer onClose={close} disabled={saving} />
      <div data-decimal-scope="" className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h2 id="commission-terms-title" className="text-sm font-black text-slate-900 flex items-center gap-2"><Target className="w-4 h-4 text-emerald-600" aria-hidden="true" />{`هدف و پورسانت فروش ${fullName}`}</h2>
          <button type="button" onClick={close} disabled={saving} aria-label="بستن" className="p-1.5 hover:bg-slate-200 text-slate-500 rounded-full cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 space-y-3 overflow-y-auto">
          <p className="text-[11px] font-bold text-slate-500 leading-6">
            درصد از پول دریافت‌شدهٔ فاکتورهای این فروشنده حساب می‌شود (پس از تخفیف، بی مالیات و هزینهٔ ارسال). پاداش هدف یک بار در ماهی می‌آید که فروش او به هدف برسد.
            برای تغییر از یک روز به بعد «افزودن درصد و هدف از تاریخ» را بزنید؛ ماه‌های پیش از آن روز همان می‌ماند. برای پایان پورسانت ردیفی با درصد و هدف صفر بیفزایید.
          </p>
          {view && rows.length > 0 && <ReadNotice read={readStateOf(query)} title="این اعداد تازه نشد" />}
          {rows.length === 0 && <ListState read={readStateOf(query)} failedTitle="هدف و پورسانت این فروشنده خوانده نشد" empty="برای این فروشنده درصد یا هدفی ثبت نشده است؛ پورسانت ندارد." />}
          {view && rows.map((row, index) => (
            <TermFields key={rowKeyOf(row, index)} row={row} stored={view.terms.some(term => term.effectiveFrom === row.effectiveFrom)}
              onChange={part => setTerm(index, part)} onRemove={() => change(all => all.filter((_, i) => i !== index))} />
          ))}
          {view && (
            <button type="button" onClick={() => change(all => [...all, withRowKey({ ...(all[all.length - 1] ?? EMPTY_TERM), effectiveFrom: '' })])}
              className="px-3 py-2 rounded-xl border border-dashed border-emerald-300 text-emerald-700 hover:bg-emerald-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
              <Plus size={14} aria-hidden="true" />افزودن درصد و هدف از تاریخ
            </button>
          )}
          {refusal && <p role="alert" className="text-[11px] font-bold text-rose-700">{refusal.message}</p>}
        </div>
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
          <button type="button" onClick={close} disabled={saving} className="px-4 py-2 bg-slate-100 text-slate-600 rounded-xl font-bold text-xs hover:bg-slate-200 cursor-pointer disabled:opacity-50">انصراف</button>
          <button type="button" onClick={e => void save(e.currentTarget)} disabled={saving || !edited || refusal !== null}
            className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold text-xs disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
            {saving ? 'در حال ذخیره...' : 'ذخیره'}
          </button>
        </div>
      </div>
    </div>
  );
}

function TermFields({ row, stored, onChange, onRemove }: { row: TermRow; stored: boolean; onChange: (part: Partial<CommissionTermView>) => void; onRemove: () => void }) {
  const id = useId();
  return (
    <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-start">
        <div>
          <label htmlFor={`${id}-from`} className={LABEL}>از تاریخ</label>
          <JalaliDateInput id={`${id}-from`} value={row.effectiveFrom} onChange={effectiveFrom => onChange({ effectiveFrom })} placeholder="روز شروع" className={FIELD} optional />
        </div>
        <div>
          <label htmlFor={`${id}-percent`} className={LABEL}>درصد پورسانت</label>
          <DecimalInput id={`${id}-percent`} min="0" value={row.percent} onValueChange={percent => onChange({ percent })} className={FIELD} />
        </div>
        <div>
          <label htmlFor={`${id}-target`} className={LABEL}>هدف فروش ماهانه (ریال)</label>
          <DecimalInput id={`${id}-target`} min="0" value={row.monthlyTarget} onValueChange={monthlyTarget => onChange({ monthlyTarget })} className={FIELD} />
          <RialEquivalent value={row.monthlyTarget} />
        </div>
        <div>
          <label htmlFor={`${id}-bonus`} className={LABEL}>پاداش رسیدن به هدف (ریال)</label>
          <DecimalInput id={`${id}-bonus`} min="0" value={row.targetBonus} onValueChange={targetBonus => onChange({ targetBonus })} className={FIELD} />
          <RialEquivalent value={row.targetBonus} />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-slate-500">{stored ? 'تغییر یا حذف این ردیف، پورسانت ماه‌های خودش را هم عوض می‌کند و تفاوت آن در فیش بعدی می‌آید.' : ''}</span>
        <button type="button" onClick={onRemove} className="text-[11px] font-bold text-rose-700 hover:text-rose-800 flex items-center gap-1 cursor-pointer"><Trash2 size={13} aria-hidden="true" />حذف ردیف</button>
      </div>
    </div>
  );
}
