import { CalendarClock } from 'lucide-react';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { daysBetween, DUE_DATE_LABEL, isOverdue, OVERDUE_LABEL } from '../../lib/transactions/documentDueDate';
import { formatPersianDate, formatPersianNumber, getTodayIsoDate } from '../../utils';

type DueDoc = Pick<InvoiceListDocument, 'type' | 'status' | 'dueDate' | 'remainingAmount'>;

/** v12 (full review fixes, package 11): how many days ago the payment due day of an unpaid document passed; nothing while it is in time */
export function OverdueBadge({ doc }: { doc: DueDoc }) {
  const today = getTodayIsoDate();
  if (!doc.dueDate || !isOverdue(doc, today)) return null;
  return (
    <span className="px-2 py-0.5 rounded-full font-bold text-[11px] bg-rose-100 text-rose-800 border border-rose-200">
      {OVERDUE_LABEL} ({formatPersianNumber(daysBetween(doc.dueDate, today))} روز)
    </span>
  );
}

/** The payment due day of a document in a row of the list; nothing without one */
export function DocumentDueDay({ doc }: { doc: DueDoc }) {
  if (!doc.dueDate) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="inline-flex items-center gap-1 text-slate-600">
        <CalendarClock size={11} aria-hidden="true" />
        {DUE_DATE_LABEL}: <span className="font-mono" dir="ltr">{formatPersianDate(doc.dueDate)}</span>
      </span>
      <OverdueBadge doc={doc} />
    </div>
  );
}
