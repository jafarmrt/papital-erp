import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { isRecordConflict } from '../../lib/recordVersion';

export interface DocumentPaperNumberChange {
  /** the version is the one the user wrote the number over, not one read since */
  document: Pick<InvoiceListDocument, 'id' | 'version'>;
  /** null takes the number off */
  paperNumber: string | null;
}

/**
 * v12: writes, changes or takes off the paper invoice number of a recorded sales document (`PUT /documents/:id/paper-number`).
 * It stays pending until the lists are read again, after a conflict too.
 */
export function useDocumentPaperNumber() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ document, paperNumber }: DocumentPaperNumberChange) => fetchJson<{ paperNumber: string | null; version: number | null }>(`/documents/${document.id}/paper-number`, {
      method: 'PUT',
      body: JSON.stringify({ paperNumber, version: document.version }),
    }),
    onSuccess: () => invalidatePreset(queryClient, 'documentPaperNumberChange'),
    onError: err => (isRecordConflict(err) ? invalidatePreset(queryClient, 'documentPaperNumberChange') : undefined),
  });
}
