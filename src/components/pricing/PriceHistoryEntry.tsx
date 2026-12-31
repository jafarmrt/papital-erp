import { useId, useState } from 'react';
import { CalendarClock, Clock, Pencil, Tag, Trash2 } from 'lucide-react';
import { cn, formatPersianDate, formatPersianDateTime, formatPersianPrice, formatStrategyDisplayTitle } from '../../utils';
import { JalaliDateInput } from '../common/JalaliDateInput';
import { confirmAction } from '../ConfirmDialogHost';
import { priceHistoryRegisteredAt } from '../../lib/items/priceHistory';
import { PRICE_STATUS_LABELS } from '../../lib/items/priceStartMessages';
import type { PriceHistoryRow, PriceHistoryStatus } from '../../lib/items/priceTimeline';

const BADGE: Partial<Record<PriceHistoryStatus, string>> = {
  current: 'bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold',
  upcoming: 'bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold',
  past: 'bg-slate-200 text-slate-700 font-medium',
};
const CLOSED_BADGE = 'bg-rose-100 text-rose-700 font-medium';
const ACTION = 'px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50';

/** One price of «تاریخچه»: its start day, when it was recorded and why, with its corrections (v12, request 25) */
export function PriceHistoryEntry({ row, canEdit, busy, onCorrect, onWithdraw }: {
  row: PriceHistoryRow;
  canEdit: boolean;
  busy: boolean;
  /** resolves to whether the new start day was saved */
  onCorrect: (row: PriceHistoryRow, effectiveFrom: string) => Promise<boolean>;
  onWithdraw: (row: PriceHistoryRow) => Promise<boolean>;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const title = formatStrategyDisplayTitle(row.title);
  const amount = row.isRemoval === 1 ? 'بی قیمت' : formatPersianPrice(row.price, row.currency || 'IRR');
  const open = row.status in BADGE;
  const isCurrent = row.status === 'current';
  const withdraw = async () => {
    if (await confirmAction({
      title: 'برداشتن قیمت',
      message: `«${title}» با شروع از ${formatPersianDate(row.effectiveFrom)} (${amount}) برداشته شود؟ از آن روز قیمت پیش از آن، اگر باشد، به حساب می‌آید. این ردیف با نشان «برداشته شد» در تاریخچه می‌ماند.`,
      confirmText: 'برداشتن',
    })) await onWithdraw(row);
  };
  const correct = async () => {
    if (draft && await onCorrect(row, draft)) setDraft(null);
  };
  return (
    <li className={cn('p-3 rounded-xl border text-xs',
      isCurrent ? 'bg-emerald-50/40 border-emerald-200' : open ? 'bg-slate-50 border-slate-200' : 'bg-rose-50/30 border-rose-100')}>
      <div className="flex flex-wrap justify-between items-start gap-2">
        <div className="space-y-1 min-w-0">
          <div className="font-bold text-slate-800 flex flex-wrap items-center gap-2">
            <Tag size={13} className={isCurrent ? 'text-emerald-600' : 'text-blue-600'} aria-hidden="true" />
            <span>{title}</span>
            <span className={cn('text-[10px] px-2 py-0.5 rounded-full', BADGE[row.status] ?? CLOSED_BADGE)}>{PRICE_STATUS_LABELS[row.status]}</span>
          </div>
          <div className="text-slate-700 flex items-center gap-1"><CalendarClock size={12} aria-hidden="true" /> از تاریخ: <strong>{formatPersianDate(row.effectiveFrom)}</strong></div>
          <div className="text-[11px] text-slate-500 flex items-center gap-1"><Clock size={12} aria-hidden="true" /> زمان ثبت: {formatPersianDateTime(priceHistoryRegisteredAt(row))}</div>
          {row.reason && <div className="text-[11px] text-slate-600 break-words">دلیل: {row.reason}</div>}
        </div>
        <div className={cn('font-mono font-bold px-3 py-1 rounded-xl border shrink-0',
          isCurrent ? 'text-emerald-800 bg-emerald-100/80 border-emerald-300' : 'text-blue-800 bg-blue-50/80 border-blue-200')}>
          {amount}
        </div>
      </div>
      {canEdit && open && (draft === null ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button type="button" disabled={busy} onClick={() => setDraft(row.effectiveFrom)} className={cn(ACTION, 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100')}><Pencil size={12} aria-hidden="true" /> اصلاح تاریخ شروع</button>
          <button type="button" disabled={busy} onClick={() => { void withdraw(); }} className={cn(ACTION, 'bg-white border border-rose-200 text-rose-700 hover:bg-rose-50')}><Trash2 size={12} aria-hidden="true" /> برداشتن</button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-end gap-1.5">
          <div>
            <label htmlFor={`${id}-from`} className="block text-[11px] font-bold text-slate-700 mb-1">تاریخ شروع درست</label>
            <JalaliDateInput id={`${id}-from`} value={draft} onChange={setDraft} onUnreadable={() => setDraft('')} disabled={busy}
              className="w-32 p-1.5 bg-white border border-slate-300 rounded-lg text-xs" containerClassName="w-32" />
          </div>
          <button type="button" disabled={busy || !draft || draft === row.effectiveFrom} onClick={() => { void correct(); }} className={cn(ACTION, 'bg-emerald-700 text-white hover:bg-emerald-800')}>ثبت تاریخ</button>
          <button type="button" disabled={busy} onClick={() => setDraft(null)} className={cn(ACTION, 'bg-slate-200 text-slate-700 hover:bg-slate-300')}>انصراف</button>
        </div>
      ))}
    </li>
  );
}
