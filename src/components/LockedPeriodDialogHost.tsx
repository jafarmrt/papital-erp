import { useEffect, useId, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { useHasPermission } from '../contexts/AuthContext';
import { LOCKED_PERIOD_PERMISSION, LOCK_REASON_MAX } from '../lib/accounting/accountingLock';
import { setLockedPeriodAsker, type LockedPeriodQuestion } from '../lib/accounting/lockedPeriodPrompt';
import { isoToJalaliDate, toPersianDigits } from '../utils';
import { Modal, ModalFooterActions } from './common/Modal';
import { CONFIRM_LAYER_CLASS } from './ConfirmModal';

type OpenQuestion = LockedPeriodQuestion & { resolve: (reason: string | null) => void };

/**
 * v12: the one window that asks why something is recorded on a locked day. It is opened by the request itself, so every form
 * of the app has it; for a user without the permission the form shows the server's message instead.
 */
export function LockedPeriodDialogHost() {
  const mayWrite = useHasPermission(LOCKED_PERIOD_PERMISSION);
  const [question, setQuestion] = useState<OpenQuestion | null>(null);
  const [reason, setReason] = useState('');
  const openRef = useRef<OpenQuestion | null>(null);
  const reasonId = useId();

  useEffect(() => {
    if (!mayWrite) return undefined;
    setLockedPeriodAsker(asked => new Promise(resolve => {
      // one question at a time: a second refused write shows its own message
      if (openRef.current) { resolve(null); return; }
      const next: OpenQuestion = { ...asked, resolve };
      openRef.current = next;
      setQuestion(next);
    }));
    return () => {
      setLockedPeriodAsker(null);
      openRef.current?.resolve(null);
      openRef.current = null;
    };
  }, [mayWrite]);

  // the reason stays in the field: several late vouchers often share one
  const answer = (value: string | null) => {
    openRef.current?.resolve(value);
    openRef.current = null;
    setQuestion(null);
  };
  const text = reason.trim();

  return (
    <Modal
      isOpen={question !== null}
      onClose={() => answer(null)}
      title="این روز قفل است"
      icon={<Lock className="text-amber-500 shrink-0 w-5 h-5" />}
      size="sm"
      layerClassName={CONFIRM_LAYER_CLASS}
      footer={
        <ModalFooterActions
          onCancel={() => answer(null)}
          onConfirm={() => answer(text)}
          confirmText="ثبت با این دلیل"
          confirmVariant="warning"
          isDisabled={!text}
        />
      }
    >
      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
        حساب‌ها تا {toPersianDigits(isoToJalaliDate(question?.lockDate) || '')} قفل است و گزارش آن روزها شاید داده شده باشد. شما
        می‌توانید باز هم ثبت کنید؛ دلیل و نام شما در تاریخچهٔ فعالیت‌ها می‌ماند.
      </p>
      {question?.voucherNumber && (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          از این فهرست، سند شماره «{toPersianDigits(question.voucherNumber)}» در این روزهاست و شاید سندهای دیگری هم باشند؛ دلیل شما
          برای همهٔ آنها ثبت می‌شود. با انصراف هیچ سندی از فهرست تأیید یا قطعی نمی‌شود.
        </p>
      )}
      <label htmlFor={reasonId} className="block mt-3 text-xs font-bold text-slate-700 dark:text-slate-200">دلیل ثبت در روز قفل‌شده</label>
      <textarea
        id={reasonId}
        value={reason}
        onChange={e => setReason(e.target.value)}
        maxLength={LOCK_REASON_MAX}
        rows={2}
        className="mt-1 w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-amber-500 outline-none"
      />
    </Modal>
  );
}
