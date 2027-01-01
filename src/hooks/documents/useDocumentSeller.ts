import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { isRecordConflict } from '../../lib/recordVersion';

export interface DocumentSellerChange {
  /** the version is the one the user chose the seller over, not one read since */
  document: Pick<InvoiceListDocument, 'id' | 'version'>;
  /** null takes the seller off */
  sellerPersonnelId: number | null;
}

/**
 * v12 evaluation: names, changes or takes off the seller of a recorded sales document (`PUT /documents/:id/seller`).
 * It stays pending until the lists are read again, after a conflict too.
 */
export function useDocumentSeller() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ document, sellerPersonnelId }: DocumentSellerChange) => fetchJson<{ sellerPersonnelId: number | null; version: number | null }>(`/documents/${document.id}/seller`, {
      method: 'PUT',
      body: JSON.stringify({ sellerPersonnelId, version: document.version }),
    }),
    onSuccess: () => invalidatePreset(queryClient, 'documentSellerChange'),
    onError: err => (isRecordConflict(err) ? invalidatePreset(queryClient, 'documentSellerChange') : undefined),
  });
}
