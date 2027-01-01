import { useState } from 'react';
import { defaultDueDay } from '../../lib/transactions/documentDueDate';

/**
 * v12 evaluation: the payment due day of the invoice form. A final invoice nobody wrote a day on takes the day its customer's
 * payment days give, and follows the date and the buyer until somebody writes or empties the field. A proforma owes nothing
 * yet, so it takes none and says when it will.
 */
export function useInvoiceDueDay({ date, status, paymentDays }: { date: string; status: string; paymentDays: number | null }) {
  /** null until the field is touched; '' when it was emptied by hand */
  const [written, setWritten] = useState<string | null>(null);
  const byCustomer = defaultDueDay(date, paymentDays);
  const dueDate = written ?? (status === 'final' ? byCustomer : '');
  return {
    dueDate,
    written,
    setWritten,
    /** null takes no day; undefined leaves the day to the payment days the server knows of the customer */
    sent: dueDate || (written === null ? undefined : null),
    /** the payment days that gave the shown day, or that will give one when this proforma becomes final */
    filledBy: byCustomer && !dueDate && status !== 'final' ? { days: paymentDays, later: true }
      : byCustomer && written === null && status === 'final' ? { days: paymentDays, later: false } : null,
  };
}

/** The written due day of a saved form draft; one saved before the payment days existed says '' (`dueDate`) for a field nobody touched */
export function savedDueDay(draft: { writtenDueDate?: unknown; dueDate?: unknown }): string | null {
  if (typeof draft.writtenDueDate === 'string') return draft.writtenDueDate;
  return typeof draft.dueDate === 'string' && draft.dueDate ? draft.dueDate : null;
}

export type InvoiceDueDayFill = ReturnType<typeof useInvoiceDueDay>['filledBy'];
