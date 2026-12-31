import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { Combine } from 'lucide-react';
import toast from 'react-hot-toast';
import { useRecordConversion } from '../../../hooks/documents/useRecordConversion';
import { useWarehousesQuery, type WarehouseItem } from '../../../hooks/queries/useSettingsQueries';
import { useNextDocumentRefQuery } from '../../../hooks/queries/useStockWindowQueries';
import { useOpeningRead } from '../../../hooks/queries/readOnEveryOpening';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { refNumberToSend } from '../../../lib/documents/documentRefRules';
import { CONVERSION_TITLE, CONVERSION_TYPE } from '../../../lib/documents/itemConversion';
import { conversionBlock, conversionBody, emptyConversion, withOwnShares, type ConversionDraft } from '../../../lib/documents/itemConversionForm';
import { readStateOf } from '../../../lib/readState';
import { codeInText, errorMessageOf, getTodayIsoDate } from '../../../utils';
import { FinancialAmountInput } from '../../common/FinancialAmountInput';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { ReadGate } from '../../common/ListState';
import { Modal } from '../../common/Modal';
import { ConversionLines } from './ConversionLines';

const FIELD = 'w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:outline-none focus:border-cyan-500 disabled:opacity-60';
const LABEL = 'block text-xs font-bold text-slate-700 mb-1';

/**
 * v12: «تبدیل کالا». Goods of the stock are consumed and other goods are made of them, in one document: the made goods take the
 * cost of the consumed ones, with an extra cost when there is one, by quantity or by the shares the user writes.
 */
export function ItemConversionModal({ onClose }: { onClose: () => void }) {
  const warehouses = useWarehousesQuery({ enabled: true, readOnEveryOpening: true });
  const read = readStateOf(warehouses);
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<(() => void) | null>(null);
  return (
    <Modal isOpen onClose={() => { if (!busy) (closeRef.current ?? onClose)(); }} closeDisabled={busy} closeOnBackdropClick={false} size="2xl" icon={<Combine size={20} />} title={CONVERSION_TITLE}>
      <ReadGate read={read} failedTitle="فهرست انبارها خوانده نشد">
        {warehouses.data && <ConversionForm warehouses={warehouses.data} onClose={onClose} closeRef={closeRef} onBusy={setBusy} />}
      </ReadGate>
    </Modal>
  );
}

interface ConversionFormProps {
  warehouses: WarehouseItem[];
  onClose: () => void;
  /** the window's own closing goes through the form, which asks before typed goods are lost */
  closeRef: React.RefObject<(() => void) | null>;
  onBusy: (busy: boolean) => void;
}

function ConversionForm({ warehouses, onClose, closeRef, onBusy }: ConversionFormProps) {
  const fieldId = useId();
  const record = useRecordConversion();
  const [draft, setDraft] = useState<ConversionDraft>(() => {
    const start = emptyConversion(getTodayIsoDate());
    const location = warehouses[0]?.code ?? '';
    return { ...start, consumed: start.consumed.map(l => ({ ...l, location })), made: start.made.map(l => ({ ...l, location })) };
  });
  const [error, setError] = useState('');
  // the next number of the server fills the field; an untouched one is sent as «auto»
  const [suggested, setSuggested] = useState('');
  const nextRef = useOpeningRead(useNextDocumentRefQuery(CONVERSION_TYPE, true), true).data ?? '';
  const followNextRef = useEffectEvent((next: string) => {
    if (!next) return;
    if (draft.refNumber === suggested) setDraft(current => ({ ...current, refNumber: next }));
    setSuggested(next);
  });
  useEffect(() => { followNextRef(nextRef); }, [nextRef]);
  const typedRef = draft.refNumber === suggested ? '' : draft.refNumber;
  const close = useAskBeforeClose(onClose, { ...draft, refNumber: typedRef }, { closeRef });
  const sending = useRef(false);
  const busy = record.isPending;
  const change = (next: ConversionDraft) => { setDraft(next); setError(''); };

  const submit = async () => {
    if (sending.current) return;
    const block = conversionBlock(draft);
    if (block) { setError(block); return; }
    sending.current = true;
    onBusy(true);
    setError('');
    try {
      const { refNumber } = await record.mutateAsync(conversionBody(draft, refNumberToSend(CONVERSION_TYPE, draft.refNumber, suggested)));
      toast.success(`تبدیل کالا با شمارهٔ ${codeInText(refNumber)} ثبت شد`);
      onClose();
    } catch (err) {
      setError(errorMessageOf(err) || 'تبدیل کالا ثبت نشد.');
    } finally {
      sending.current = false;
      onBusy(false);
    }
  };

  return (
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <p className="text-xs leading-6 text-slate-600">
        کالاهای مصرف‌شده از انبار کم و کالاهای ساخته‌شده به آن افزوده می‌شوند. بهای کالاهای مصرف‌شده خودکار حساب می‌شود و روی کالاهای ساخته‌شده می‌نشیند.
      </p>
      <ConversionLines side="out" draft={draft} warehouses={warehouses} disabled={busy} onChange={change} />
      <ConversionLines side="in" draft={draft} warehouses={warehouses} disabled={busy} onChange={change} />
      {draft.made.length > 1 && (
        <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
          <input type="checkbox" checked={draft.ownShares} disabled={busy} onChange={e => change(withOwnShares(draft, e.target.checked))} />
          سهم بهای هر کالای ساخته‌شده را خودم می‌نویسم (وگرنه به نسبت تعداد پخش می‌شود)
        </label>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={`${fieldId}-date`} className={LABEL}>تاریخ تبدیل</label>
          <JalaliDateInput id={`${fieldId}-date`} value={draft.date} disabled={busy} onChange={date => change({ ...draft, date })} className={FIELD} />
        </div>
        <div>
          <label htmlFor={`${fieldId}-ref`} className={LABEL}>شمارهٔ سند</label>
          <input id={`${fieldId}-ref`} value={draft.refNumber} maxLength={60} disabled={busy} onChange={e => change({ ...draft, refNumber: e.target.value })} className={FIELD} />
        </div>
        <div>
          <label htmlFor={`${fieldId}-extra`} className={LABEL}>هزینهٔ جانبی (اختیاری)</label>
          <FinancialAmountInput id={`${fieldId}-extra`} value={draft.extraCost || ''} currency="IRR" variant="compact" disabled={busy} onChange={extraCost => change({ ...draft, extraCost })} />
        </div>
      </div>
      <div>
        <label htmlFor={`${fieldId}-notes`} className={LABEL}>توضیح</label>
        <input id={`${fieldId}-notes`} value={draft.notes} maxLength={2000} disabled={busy} onChange={e => change({ ...draft, notes: e.target.value })} className={FIELD} />
      </div>
      {error && <p role="alert" className="text-xs font-bold leading-6 text-rose-600">{error}</p>}

      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={close} disabled={busy} className="px-4 py-2 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl cursor-pointer disabled:opacity-50">انصراف</button>
        <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-bold bg-cyan-700 hover:bg-cyan-800 text-white rounded-xl cursor-pointer disabled:opacity-50">
          {busy ? 'در حال ثبت...' : 'ثبت تبدیل'}
        </button>
      </div>
    </form>
  );
}
