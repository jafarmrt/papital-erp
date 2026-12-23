import { CalendarClock } from 'lucide-react';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { daysBetween, DUE_DATE_LABEL, isOverdue, OVERDUE_LABEL } from '../../lib/transactions/documentDueDate';
import { formatPersianDate, formatPersianNumber, getTodayIsoDate } from '../../utils';

/** v12 (full review fixes, package 11): the payment due day of a document, and since when it is overdue; nothing without one */
export function DocumentDueDay({ doc }: { doc: Pick<InvoiceListDocument, 'type' | 'status' | 'dueDate' | 'remainingAmount'> }) {
  if (!doc.dueDate) return null;
  const today = getTodayIsoDate();
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="inline-flex items-center gap-1 text-slate-600">
        <CalendarClock size={11} aria-hidden="true" />
        {DUE_DATE_LABEL}: <span className="font-mono" dir="ltr">{formatPersianDate(doc.dueDate)}</span>
      </span>
      {isOverdue(doc, today) && (
        <span className="px-2 py-0.5 rounded-full font-bold bg-rose-100 text-rose-800 border border-rose-200">
          {OVERDUE_LABEL} ({formatPersianNumber(daysBetween(doc.dueDate, today))} روز)
        </span>
      )}
    </div>
  );
}
