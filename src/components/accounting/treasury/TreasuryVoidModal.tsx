import React, { useEffect, useState, useId } from 'react';
import { AlertTriangle } from 'lucide-react';
import { formatPersianPrice } from '../../../utils';
import { ApiError } from '../../../api';
import type { TreasuryTransaction } from '../../../types';
import { DialogLayer } from '../../common/DialogLayer';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { amountDecimalsOf } from '../../../lib/currencyScale';

interface TreasuryVoidModalProps {
  target: TreasuryTransaction | null;
  onClose: () => void;
  onConfirm: (id: number, reason: string, confirmMatched?: boolean) => Promise<void>;
  /** لایه نمایش؛ بالای پنجره‌ای دیگر (مثلاً پنجره پرداخت فیش، v8.0.31) بالاتر از z-50 */
  zIndexClassName?: string;
}

export const TreasuryVoidModal: React.FC<TreasuryVoidModalProps> = ({
  target,
  onClose,
  onConfirm,
  zIndexClassName = 'z-50',
}) => {
  const fieldId = useId();
  const [voidReason, setVoidReason] = useState('');
  const [isVoiding, setIsVoiding] = useState(false);
  const [reasonError, setReasonError] = useState('');
  // v12: the row, or the other side of its transfer, is matched with the bank's statement: the list says so, or the server
  const [matchedByServer, setMatchedByServer] = useState(false);
  const [confirmMatched, setConfirmMatched] = useState(false);
  const isMatched = target?.reconciled === 1 || matchedByServer;

  useEffect(() => {
    setVoidReason('');
    setReasonError('');
    setMatchedByServer(false);
    setConfirmMatched(false);
  }, [target?.id]);

  const close = useAskBeforeClose(() => { setVoidReason(''); setReasonError(''); onClose(); }, voidReason, { open: target !== null });
  if (!target) return null;

  const handleConfirm = async () => {
    if (!voidReason.trim()) {
      setReasonError('لطفاً دلیل ابطال تراکنش را وارد کنید.');
      return;
    }
    setIsVoiding(true);
    try {
      await onConfirm(target.id, voidReason.trim(), isMatched ? confirmMatched : undefined);
      setVoidReason('');
      onClose();
    } catch (err) {
      // Handled in parent
      if (err instanceof ApiError && err.code === 'TREASURY_ROW_MATCHED') setMatchedByServer(true);
    } finally {
      setIsVoiding(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" className={`fixed inset-0 ${zIndexClassName} flex items-center justify-center bg-black/50 p-4`}>
      <DialogLayer onClose={close} disabled={isVoiding} />
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-700">
        <h3 className="font-bold text-rose-700 dark:text-rose-300 text-base mb-1 flex items-center gap-2">
          <AlertTriangle size={18} />
          ابطال تراکنش خزانه
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-6">
          تراکنش «<span className="font-mono font-bold">{target.transactionNumber}</span>» به مبلغ{' '}
          <span className="font-bold">{formatPersianPrice(target.amount, undefined, amountDecimalsOf(target.currency))}</span> ابطال می‌شود؛ یک تراکنش معکوس
          با شماره سری جدید و سند معکوس حسابداری ثبت و مانده «{target.bankAccountTitle || '—'}» اصلاح خواهد شد.
          رکورد اصلی حذف نمی‌شود و با وضعیت «ابطال‌شده» در تاریخچه می‌ماند.
        </p>
        <label htmlFor={`${fieldId}-void-reason`} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
          دلیل ابطال <span className="text-rose-500">*</span>
        </label>
        <textarea
          id={`${fieldId}-void-reason`}
          value={voidReason}
          onChange={(e) => { setVoidReason(e.target.value); setReasonError(''); }}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? 'treasury-void-reason-error' : undefined}
          rows={3}
          placeholder="مثال: اشتباه در مبلغ — ثبت مجدد با مبلغ صحیح"
          className="w-full px-3 py-2 border border-slate-200 dark:border-slate-600 rounded-xl text-xs bg-slate-50 dark:bg-slate-700 focus:outline-none focus:border-rose-400 resize-none"
          disabled={isVoiding}
        />
        {reasonError && (
          <p id="treasury-void-reason-error" role="alert" className="mt-1 text-[11px] font-bold text-rose-600 dark:text-rose-400">
            {reasonError}
          </p>
        )}
        {isMatched && (
          <label className="mt-3 p-2.5 flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] leading-5 text-amber-900 dark:text-amber-100 cursor-pointer">
            <input type="checkbox" checked={confirmMatched} disabled={isVoiding} onChange={e => setConfirmMatched(e.target.checked)} className="mt-1" />
            <span>
              این پول در صورت‌حساب بانک دیده شده است. با ابطال، ماندهٔ برنامه از ماندهٔ بانک دور می‌شود، مگر اینکه تراکنش درست را دوباره ثبت کنید.
              این را می‌دانم؛ ابطال شود و تطبیق آن هم برداشته شود.
            </span>
          </label>
        )}
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={close}
            disabled={isVoiding}
            className="px-4 py-2 text-xs font-bold border border-slate-200 dark:border-slate-600 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
          >
            انصراف
          </button>
          <button
            onClick={handleConfirm}
            disabled={isVoiding || (isMatched && !confirmMatched)}
            className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition-colors cursor-pointer disabled:opacity-50"
          >
            {isVoiding ? 'در حال ابطال...' : 'ابطال با سند معکوس'}
          </button>
        </div>
      </div>
    </div>
  );
};
