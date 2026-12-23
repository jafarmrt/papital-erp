import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { isRecordConflict } from '../../lib/recordVersion';

export interface DocumentDueDateChange {
  /** the version is the one the user chose the day over, not one read since */
  document: Pick<InvoiceListDocument, 'id' | 'version'>;
  /** ISO day; null takes the due day off */
  dueDate: string | null;
}

/**
 * v12 (full review fixes, package 11): sets, moves or takes off the payment due day of a recorded document
 * (`PUT /documents/:id/due-date`). It stays pending until the lists are read again, after a conflict too.
 */
export function useDocumentDueDate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ document, dueDate }: DocumentDueDateChange) => fetchJson<{ dueDate: string | null; version: number | null }>(`/documents/${document.id}/due-date`, {
      method: 'PUT',
      body: JSON.stringify({ dueDate, version: document.version }),
    }),
    onSuccess: () => invalidatePreset(queryClient, 'documentDueDateChange'),
    onError: err => (isRecordConflict(err) ? invalidatePreset(queryClient, 'documentDueDateChange') : undefined),
  });
}
