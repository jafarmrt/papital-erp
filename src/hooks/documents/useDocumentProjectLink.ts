import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { isRecordConflict } from '../../lib/recordVersion';

export interface DocumentProjectLink {
  document: Pick<InvoiceListDocument, 'id' | 'version'>;
  /** null takes the document off its project */
  projectId: number | null;
}

/**
 * v12 (full review fixes, package 11): puts a recorded sales document on a production project or takes it off
 * (`PUT /documents/:id/project`), over the version the screen shows. A conflict reads the lists again, as a save does.
 */
export function useDocumentProjectLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ document, projectId }: DocumentProjectLink) => fetchJson<{ projectId: number | null; version: number | null }>(`/documents/${document.id}/project`, {
      method: 'PUT',
      body: JSON.stringify({ projectId, version: document.version }),
    }),
    onSuccess: () => { void invalidatePreset(queryClient, 'documentChange'); },
    onError: err => { if (isRecordConflict(err)) void invalidatePreset(queryClient, 'documentChange'); },
  });
}
