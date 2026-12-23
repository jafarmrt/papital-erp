import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { isRecordConflict } from '../../lib/recordVersion';

export interface DocumentProjectLink {
  /** the version is the one the user chose the project over, not one read since */
  document: Pick<InvoiceListDocument, 'id' | 'version'>;
  /** null takes the document off its project */
  projectId: number | null;
}

/**
 * v12 (full review fixes, package 11): puts a recorded sales document on a production project or takes it off
 * (`PUT /documents/:id/project`). It stays pending until the lists are read again, after a conflict too, so a row that has
 * moved is not offered a second time.
 */
export function useDocumentProjectLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ document, projectId }: DocumentProjectLink) => fetchJson<{ projectId: number | null; version: number | null }>(`/documents/${document.id}/project`, {
      method: 'PUT',
      body: JSON.stringify({ projectId, version: document.version }),
    }),
    onSuccess: () => invalidatePreset(queryClient, 'documentProjectChange'),
    onError: err => (isRecordConflict(err) ? invalidatePreset(queryClient, 'documentProjectChange') : undefined),
  });
}
