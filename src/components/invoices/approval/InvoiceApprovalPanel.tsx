import { BadgeCheck, Clock } from 'lucide-react';
import { APPROVE_INVOICE_LABEL, INVOICE_AWAITING_LABEL } from '../../../lib/transactions/invoiceApproval';
import type { InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import { formatPersianDateTime } from '../../../utils';

/** v12 request 23: the badge of an invoice that waits for its own approval, in the list and beside its voucher */
export function InvoiceAwaitingBadge({ title }: { title?: string }) {
  return (
    <span title={title} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-orange-200 bg-orange-100 px-2 py-0.5 text-[11px] font-bold text-orange-900">
      <Clock size={10} aria-hidden="true" /> {INVOICE_AWAITING_LABEL}
    </span>
  );
}

interface InvoiceApprovalPanelProps {
  doc: Pick<InvoiceListDocument, 'awaitingApproval' | 'approvals'>;
  canApprove: boolean;
  disabled: boolean;
  onApprove: () => void;
}

/** Why the invoice waits, with «تأیید فاکتور», and the approvals it had before: who, when and the note */
export function InvoiceApprovalPanel({ doc, canApprove, disabled, onApprove }: InvoiceApprovalPanelProps) {
  const waiting = doc.awaitingApproval;
  const approved = (doc.approvals ?? []).filter(r => r.approvedAt !== null);
  if (!waiting && approved.length === 0) return null;
  return (
    <section aria-label="تأیید فاکتور" className={`space-y-2 rounded-2xl border p-3 text-xs ${waiting ? 'border-orange-200 bg-orange-50' : 'border-slate-200 bg-slate-50'}`}>
      {waiting && (
        <div className="flex flex-wrap items-center gap-2">
          <InvoiceAwaitingBadge />
          <span className="text-slate-700">سند حسابداری این فاکتور تا تأیید خود فاکتور تأیید نمی‌شود.</span>
          {canApprove && (
            <button type="button" onClick={onApprove} disabled={disabled}
              className="ms-auto flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-1.5 font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">
              <BadgeCheck size={14} aria-hidden="true" /> {APPROVE_INVOICE_LABEL}
            </button>
          )}
        </div>
      )}
      {waiting && (
        <p className="text-slate-700">
          {waiting.reason && <>دلیل: <span className="font-bold">{waiting.reason}</span> · </>}
          علامت‌گذار: {waiting.markedByName}، {formatPersianDateTime(waiting.markedAt)}
        </p>
      )}
      {approved.length > 0 && (
        <ul className="space-y-1 text-slate-600">
          {approved.map(r => (
            <li key={r.id}>
              تأیید فاکتور: {r.approvedByName}، {formatPersianDateTime(r.approvedAt)}
              {r.approvalNote && <> · {r.approvalNote}</>}
              {r.reason && <span className="text-slate-500"> (دلیل انتظار: {r.reason})</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
