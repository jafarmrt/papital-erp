import { useId, useState, type FormEvent } from 'react';
import { CalendarClock, RefreshCw, Save, X } from 'lucide-react';
import { formatPersianNumber, getTodayIsoDate } from '../../utils';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { JalaliDateInput } from '../common/JalaliDateInput';
import { PRICE_REASON_MAX } from '../../lib/items/priceTimeline';
import { priceStartHint } from '../../lib/items/priceStartMessages';
import type { PriceSaveUpdate } from '../../lib/items/priceInput';

export interface PriceStart {
  /** ISO day; undefined for today */
  effectiveFrom?: string;
  reason?: string;
}

const FIELD = 'w-full p-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-2 focus:ring-blue-400 focus:outline-none';

/**
 * v12 (request 25): from which day the edited prices hold, and why. The day is today unless the user picks another one, so
 * Enter saves as before.
 */
export function PriceSaveDialog({ updates, saving, onClose, onSave }: {
  updates: PriceSaveUpdate[];
  saving: boolean;
  onClose: () => void;
  onSave: (start: PriceStart) => void;
}) {
  const id = useId();
  const [today] = useState(getTodayIsoDate);
  const [day, setDay] = useState(today);
  const [unreadable, setUnreadable] = useState(false);
  const [reason, setReason] = useState('');
  const close = useAskBeforeClose(onClose, { day, reason });
  const removals = updates.filter(u => 'remove' in u).length;
  const prices = updates.length - removals;
  const hint = priceStartHint(day, today);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!day || saving) return;
    onSave({ ...(day === today ? {} : { effectiveFrom: day }), ...(reason.trim() ? { reason: reason.trim() } : {}) });
  };
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <DialogLayer onClose={close} disabled={saving} />
      <form onSubmit={submit} className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-100 text-right">
        <div className="p-4 border-b flex justify-between items-center gap-2">
          <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2"><CalendarClock size={18} className="text-blue-600" aria-hidden="true" /> ثبت قیمت</h3>
          <button type="button" aria-label="بستن" onClick={close} disabled={saving} className="text-slate-400 hover:text-slate-700 p-1 rounded-lg cursor-pointer"><X size={18} /></button>
        </div>
        <div className="p-4 space-y-4 text-xs text-slate-700">
          <p>
            {prices > 0 && `${formatPersianNumber(prices)} قیمت ثبت می‌شود.`}
            {removals > 0 && ` ${formatPersianNumber(removals)} فهرست که خالی کرده‌اید از این روز قیمت ندارد.`}
          </p>
          <div>
            <label htmlFor={`${id}-from`} className="block font-bold mb-1">از تاریخ</label>
            <JalaliDateInput id={`${id}-from`} value={day} className={FIELD} disabled={saving}
              onChange={(iso) => { setDay(iso); setUnreadable(false); }} onUnreadable={() => { setDay(''); setUnreadable(true); }} />
            {!day && <p role="alert" className="mt-1 text-rose-700">{unreadable ? 'این تاریخ خوانده نشد؛ مانند ۱۴۰۵/۰۷/۰۱ بنویسید.' : 'روز شروع قیمت را بنویسید.'}</p>}
            {hint && <p className="mt-1.5 text-slate-600 leading-5">{hint}</p>}
          </div>
          <div>
            <label htmlFor={`${id}-reason`} className="block font-bold mb-1">دلیل تغییر (اختیاری)</label>
            <input id={`${id}-reason`} type="text" value={reason} maxLength={PRICE_REASON_MAX} disabled={saving} onChange={e => setReason(e.target.value)} className={FIELD} />
          </div>
        </div>
        <div className="p-3 bg-slate-50 border-t rounded-b-2xl flex justify-end gap-2">
          <button type="button" onClick={close} disabled={saving} className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-200 hover:bg-slate-300 text-slate-700 cursor-pointer">انصراف</button>
          <button type="submit" autoFocus disabled={!day || saving}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white flex items-center gap-1.5 cursor-pointer">
            {saving ? <RefreshCw size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} ثبت قیمت
          </button>
        </div>
      </form>
    </div>
  );
}
