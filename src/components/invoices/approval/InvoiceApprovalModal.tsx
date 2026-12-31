import { useId, useState } from 'react';
import { BadgeCheck, Clock } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { useInvoiceApproval } from '../../../hooks/documents/useInvoiceApproval';
import { APPROVE_INVOICE_LABEL, INVOICE_APPROVAL_TEXT_MAX, MARK_AWAITING_LABEL } from '../../../lib/transactions/invoiceApproval';
import type { InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import { isRecordConflict } from '../../../lib/recordVersion';
import { errorMessageOf, formatPersianCode } from '../../../utils';
import { Modal } from '../../common/Modal';

interface InvoiceApprovalModalProps {
  /** a marked invoice is approved here, another one is marked */
  document: Pick<InvoiceListDocument, 'id' | 'version' | 'ref_number' | 'awaitingApproval'>;
  onClose: () => void;
  /** the change is recorded and the lists are read again */
  onDone: () => void;
  /** a colleague changed the invoice since it was read: the owner of `document` reads it again */
  onConflict?: () => void;
}

/** v12 request 23: puts the mark «منتظر تأیید» on a final sales invoice with its reason, or approves a marked one with a note */
export function InvoiceApprovalModal({ document: doc, onClose, onDone, onConflict }: InvoiceApprovalModalProps) {
  const fieldId = useId();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  /** the window keeps its question while the list behind it is read again */
  const [approving] = useState(Boolean(doc.awaitingApproval));
  const change = useInvoiceApproval();
  const busy = change.isPending;
  const close = useAskBeforeClose(onClose, text);
  const title = approving ? APPROVE_INVOICE_LABEL : MARK_AWAITING_LABEL;

  const save = async () => {
    if (busy) return;
    setError('');
    try {
      await change.mutateAsync({ document: doc, awaiting: !approving, text });
      toast.success(approving ? 'فاکتور تأیید شد. سند حسابداری‌اش حالا تأییدپذیر است.' : 'فاکتور «منتظر تأیید» شد.');
      onDone();
    } catch (err) {
      if (isRecordConflict(err)) onConflict?.();
      setError(errorMessageOf(err) || 'ثبت نشد. دوباره امتحان کنید.');
    }
  };

  return (
    <Modal isOpen onClose={() => { if (!busy) close(); }} closeDisabled={busy} closeOnBackdropClick={false} layerClassName="z-[60]"
      icon={approving ? <BadgeCheck size={20} /> : <Clock size={20} />} title={`${title} ${formatPersianCode(doc.ref_number)}`}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save(); }}>
        <p className="text-xs leading-6 text-slate-600">
          {approving
            ? 'با تأیید فاکتور، سند حسابداری آن پیش‌نویس می‌ماند و از این پس می‌شود تأییدش کرد. هیچ مبلغی عوض نمی‌شود.'
            : 'فاکتور و موجودی و بدهی مشتری همان می‌ماند. فقط سند حسابداری آن تا وقتی خود فاکتور را تأیید نکرده‌اید تأیید نمی‌شود.'}
        </p>
        <div>
          <label htmlFor={`${fieldId}-text`} className="mb-1 block text-xs font-bold text-slate-700">{approving ? 'توضیح (اختیاری)' : 'دلیل (اختیاری)'}</label>
          <textarea id={`${fieldId}-text`} rows={3} value={text} maxLength={INVOICE_APPROVAL_TEXT_MAX} disabled={busy}
            placeholder={approving ? undefined : 'مثال: نرخ یورو هنوز قطعی نیست'} onChange={e => { setText(e.target.value); setError(''); }}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-indigo-400 focus:outline-none" />
        </div>
        {error && <p role="alert" className="text-xs font-bold leading-6 text-rose-600">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={close} disabled={busy}
            className="cursor-pointer rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">انصراف</button>
          <button type="submit" disabled={busy}
            className="cursor-pointer rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50">{busy ? 'در حال ثبت...' : title}</button>
        </div>
      </form>
    </Modal>
  );
}
