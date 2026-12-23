import { useId, useRef, useState } from 'react';
import { Undo2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useChequeMutations } from '../../../hooks/accounting/useChequeQueries';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { CHEQUE_UNDO_REASON_MIN, clearingToUndo } from '../../../lib/treasury/chequeClearingUndo';
import { chequeStatusLabel } from '../../../lib/treasury/chequeTransitions';
import type { Cheque } from '../../../types';
import { errorMessageOf, formatPersianDate, toPersianDigits } from '../../../utils';
import { DialogLayer } from '../../common/DialogLayer';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';

/**
 * v12 (full review fixes, package 7): «لغو وصول» of a cheque that was marked cleared by mistake. The window says what
 * changes before it asks for the reason; the server checks the rest (the bank match, the fiscal year, the balance).
 */
export function ChequeUndoClearingModal({ cheque, onClose }: { cheque: Cheque; onClose: () => void }) {
  const fieldId = useId();
  const rial = useRialDisplay();
  const { undoChequeClearing } = useChequeMutations();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const sending = useRef(false);
  const busy = undoChequeClearing.isPending;
  const undo = clearingToUndo(cheque.statusHistory, cheque.type);

  const submit = async () => {
    if (sending.current) return;
    if (reason.trim().length < CHEQUE_UNDO_REASON_MIN) {
      setError('دلیل لغو وصول را بنویسید (دست‌کم ۳ حرف).');
      return;
    }
    sending.current = true;
    try {
      await undoChequeClearing.mutateAsync({ id: cheque.id, reason: reason.trim(), version: cheque.version ?? 0 });
      toast.success('وصول چک لغو شد');
      onClose();
    } catch (err) {
      setError(errorMessageOf(err) || 'لغو وصول انجام نشد');
    } finally {
      sending.current = false;
    }
  };

  const close = useAskBeforeClose(onClose, reason);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby={`${fieldId}-title`} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <DialogLayer onClose={close} disabled={busy} />
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-700">
        <h3 id={`${fieldId}-title`} className="font-bold text-rose-700 dark:text-rose-300 text-base mb-2 flex items-center gap-2">
          <Undo2 size={18} />
          لغو وصول چک {toPersianDigits(cheque.chequeNumber)}
        </h3>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-6">
          این کار برای چکی است که اشتباهی «وصول شده» ثبت شده است. اگر بانک چک را واقعاً پرداخته، وصول را لغو نکنید.
        </p>
        <ul className="mt-3 mb-4 list-disc pr-5 space-y-1 text-xs text-slate-600 dark:text-slate-300 leading-6">
          <li>
            {cheque.type === 'paid' ? 'مبلغ به مانده' : 'مبلغ از مانده'} «{cheque.bankAccountTitle || '—'}» {cheque.type === 'paid' ? 'برمی‌گردد' : 'کم می‌شود'}: {rial.money(Number(cheque.amount) || 0, cheque.currency)}
          </li>
          <li>سند حسابداری وصول، اگر هنوز پیش‌نویس است حذف می‌شود و اگر تأیید شده سند برگشتی به تاریخ امروز می‌گیرد.</li>
          {undo && <li>چک به «{chequeStatusLabel(undo.previous)}» برمی‌گردد و می‌توانید آن را با تاریخ و حساب درست دوباره وصول کنید.</li>}
          {undo?.clearing.date && <li>تاریخ وصول ثبت‌شده: {formatPersianDate(undo.clearing.date)}</li>}
        </ul>
        <label htmlFor={`${fieldId}-reason`} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
          دلیل لغو وصول <span className="text-rose-500">*</span>
        </label>
        <textarea
          id={`${fieldId}-reason`}
          value={reason}
          onChange={e => { setReason(e.target.value); setError(''); }}
          rows={3}
          maxLength={500}
          disabled={busy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fieldId}-error` : undefined}
          placeholder="مثال: چک دیگری وصول شده بود"
          className="w-full px-3 py-2 border border-slate-200 dark:border-slate-600 rounded-xl text-xs bg-slate-50 dark:bg-slate-700 text-slate-900 dark:text-white focus:outline-none focus:border-rose-400 resize-none"
        />
        {error && <p id={`${fieldId}-error`} role="alert" className="mt-1 text-[11px] font-bold leading-5 text-rose-600 dark:text-rose-400">{error}</p>}
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" onClick={close} disabled={busy}
            className="px-4 py-2 text-xs font-bold border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50">
            انصراف
          </button>
          <button type="button" onClick={() => void submit()} disabled={busy}
            className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition-colors cursor-pointer disabled:opacity-50">
            {busy ? 'در حال لغو...' : 'لغو وصول'}
          </button>
        </div>
      </div>
    </div>
  );
}
