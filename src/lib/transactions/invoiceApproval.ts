/**
 * v12 request 23: a final sales invoice whose price is not sure yet carries the mark «منتظر تأیید». The mark changes no amount,
 * stock or voucher row; its voucher waits until the invoice itself is approved. The contract of the document answers and of the
 * window that marks and approves.
 */
export const INVOICE_AWAITING_LABEL = 'منتظر تأیید';
export const MARK_AWAITING_LABEL = 'علامت «منتظر تأیید»';
export const APPROVE_INVOICE_LABEL = 'تأیید فاکتور';

/** «منتظر تأیید» of the list's status filter is no status of a document: the server finds them (`?awaitingApproval=true`) */
export const AWAITING_APPROVAL_FILTER = 'awaiting_approval';

/** the longest reason of a mark, and note of an approval */
export const INVOICE_APPROVAL_TEXT_MAX = 500;

/** one time an invoice was marked; `approvedAt` is null on the mark that still waits */
export interface InvoiceApprovalRecord {
  id: number;
  reason: string;
  markedByName: string;
  markedAt: string;
  approvedByName: string;
  approvedAt: string | null;
  approvalNote: string;
}

/** Only a final sales invoice takes the mark */
export function takesInvoiceApproval(doc: { type?: string | null; status?: string | null }): boolean {
  return doc.type === 'invoice' && doc.status === 'final';
}
