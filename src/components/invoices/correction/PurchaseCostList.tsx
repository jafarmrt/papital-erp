import { useId, useState } from 'react';
import toast from 'react-hot-toast';
import { useShownRial } from '../../../contexts/RialDisplayContext';
import type { usePurchaseCosts } from '../../../hooks/invoices/usePurchaseCosts';
import type { PurchaseCostRecord, PurchaseCostSheet } from '../../../lib/documents/purchaseCost';
import { COST_REASON_MIN } from '../../../lib/documents/purchaseCostForm';
import { docAmountFormatOf } from '../../../lib/invoices/invoiceListDocuments';
import { errorMessageOf, formatPersianDate, formatPersianNumber } from '../../../utils';
import { VOUCHER_STATUS } from './PriceCorrectionHistory';

interface PurchaseCostListProps {
  sheet: PurchaseCostSheet;
  cancel: ReturnType<typeof usePurchaseCosts>['cancel'];
  busy: boolean;
  /** the reason being typed; the window holds it, because it asks before throwing it away */
  reason: string;
  onReasonChange: (reason: string) => void;
}

/** The costs of the purchase so far, the newest first; a standing one can be taken back with a reason */
export function PurchaseCostList({ sheet, cancel, busy, reason, onReasonChange }: PurchaseCostListProps) {
  const fieldId = useId();
  const rial = useShownRial();
  const [asked, setAsked] = useState<number | null>(null);
  const [error, setError] = useState('');
  if (sheet.costs.length === 0) return null;

  const ask = (id: number | null) => { setAsked(id); onReasonChange(''); setError(''); };
  const takeBack = async (cost: PurchaseCostRecord) => {
    if (reason.trim().length < COST_REASON_MIN) { setError('دلیل لغو را بنویسید (دست‌کم ۳ حرف).'); return; }
    setError('');
    try {
      await cancel.mutateAsync({ costId: cost.id, version: sheet.version, reason: reason.trim() });
      toast.success('هزینه لغو شد');
      ask(null);
    } catch (err) {
      setError(errorMessageOf(err) || 'لغو هزینه انجام نشد.');
    }
  };

  return (
    <section aria-label="هزینه‌های ثبت‌شده" className="text-xs">
      <h4 className="font-black text-slate-700 mb-2">هزینه‌های ثبت‌شدهٔ این سند</h4>
      <ul className="space-y-2">
        {sheet.costs.map(cost => {
          const amounts = docAmountFormatOf(cost.currency, rial);
          return (
            <li key={cost.id} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 leading-6 text-slate-600">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className={`font-bold text-slate-800 ${cost.canceled ? 'line-through' : ''}`}>{cost.title}، {amounts.number(cost.amount)} {amounts.label}</span>
                  <span className="block">طلب «{cost.partyName}»، {formatPersianDate(cost.date)}، ثبت {cost.createdByName}{cost.note && `: ${cost.note}`}</span>
                  {cost.voucherNumber !== null && (
                    <span className="block text-[11px]">سند حسابداری {formatPersianNumber(cost.voucherNumber)} ({VOUCHER_STATUS[cost.voucherStatus ?? ''] ?? 'ثبت‌شده'})</span>
                  )}
                  {cost.canceled && <span className="block font-bold text-rose-700">{cost.canceledByName} این هزینه را در {formatPersianDate(cost.canceledDate ?? '')} لغو کرد: {cost.canceledReason}{cost.cancelVoucherNumber !== null && ` (سند حسابداری ${formatPersianNumber(cost.cancelVoucherNumber)})`}</span>}
                </div>
                {!cost.canceled && asked !== cost.id && (
                  <button type="button" disabled={busy} onClick={() => ask(cost.id)} className="font-bold text-rose-700 hover:underline cursor-pointer disabled:opacity-50">
                    لغو این هزینه<span className="sr-only"> {cost.title}</span>
                  </button>
                )}
              </div>
              {asked === cost.id && (
                <div className="mt-2 space-y-2 border-t border-slate-200 pt-2">
                  <p>سهم این هزینه از بهای کالاها و طلب «{cost.partyName}» با تاریخ امروز برمی‌گردد. اگر مبلغش را پرداخته‌اید، طلب شما از او می‌شود.</p>
                  <label htmlFor={`${fieldId}-reason`} className="block font-bold text-slate-700">دلیل لغو <span className="text-rose-500">*</span></label>
                  <input id={`${fieldId}-reason`} value={reason} maxLength={500} disabled={busy} onChange={e => { onReasonChange(e.target.value); setError(''); }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-indigo-400" />
                  {error && <p role="alert" className="font-bold text-rose-600">{error}</p>}
                  <div className="flex justify-end gap-2">
                    <button type="button" disabled={busy} onClick={() => ask(null)} className="px-3 py-1.5 font-bold border border-slate-200 rounded-xl bg-white cursor-pointer disabled:opacity-50">نه، بماند</button>
                    <button type="button" disabled={busy} onClick={() => void takeBack(cost)} className="px-3 py-1.5 font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl cursor-pointer disabled:opacity-50">
                      {cancel.isPending ? 'در حال لغو...' : 'بله، لغو شود'}
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
