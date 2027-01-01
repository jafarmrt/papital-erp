import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { SalesCorrectionInput, SalesCorrectionPreview, SalesCorrectionSheet } from '../../lib/documents/salesCorrection';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { QUERY_KEYS } from '../../lib/queryKeys';

/** v12 request 9: the lines of a sales invoice with their prices now, the preview of a correction and its record */
export function useSalesCorrection(documentId: number) {
  const queryClient = useQueryClient();
  const url = `/documents/${documentId}/sales-corrections`;
  const sheet = useQuery({
    queryKey: [...QUERY_KEYS.documents.detail(documentId), 'sales-corrections'],
    queryFn: ({ signal }) => fetchJson<SalesCorrectionSheet>(url, { signal }),
    // read once per opening: another answer under the open form would drop what the user typed
    staleTime: Infinity,
    gcTime: 0,
  });
  const preview = useMutation<SalesCorrectionPreview, unknown, SalesCorrectionInput>({
    mutationFn: input => fetchJson(`${url}/preview`, { method: 'POST', body: JSON.stringify(input) }),
  });
  const record = useMutation<unknown, unknown, SalesCorrectionInput>({
    mutationFn: input => fetchJson(url, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => { void invalidatePreset(queryClient, 'documentChange'); },
  });
  return { sheet, preview, record };
}
