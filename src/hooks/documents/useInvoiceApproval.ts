import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { isRecordConflict } from '../../lib/recordVersion';

export interface InvoiceApprovalRequest {
  /** the version is the one the user looked at when the window was opened */
  document: Pick<InvoiceListDocument, 'id' | 'version'>;
  /** true puts the mark «منتظر تأیید» on the invoice, false approves it */
  awaiting: boolean;
  /** why it waits, or the approver's note */
  text: string;
}

/** v12 request 23: marks a final sales invoice «منتظر تأیید» or approves it (`PUT /documents/:id/approval`) */
export function useInvoiceApproval() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ document, awaiting, text }: InvoiceApprovalRequest) => fetchJson<{ awaiting: boolean; version: number }>(`/documents/${document.id}/approval`, {
      method: 'PUT',
      body: JSON.stringify({ awaiting, text: text.trim(), version: document.version }),
    }),
    onSuccess: () => invalidatePreset(queryClient, 'invoiceApprovalChange'),
    onError: err => (isRecordConflict(err) ? invalidatePreset(queryClient, 'invoiceApprovalChange') : undefined),
  });
}
