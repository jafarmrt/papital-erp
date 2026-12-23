import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { PurchaseCorrectionInput, PurchaseCorrectionPreview, PurchaseCorrectionSheet } from '../../lib/documents/purchaseCorrection';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { QUERY_KEYS } from '../../lib/queryKeys';

/** v12: the lines of a receipt with their prices now, the preview of a correction and its record */
export function usePriceCorrection(documentId: number) {
  const queryClient = useQueryClient();
  const url = `/documents/${documentId}/price-corrections`;
  const sheet = useQuery({
    queryKey: [...QUERY_KEYS.documents.detail(documentId), 'price-corrections'],
    queryFn: ({ signal }) => fetchJson<PurchaseCorrectionSheet>(url, { signal }),
    // read once per opening: another answer under the open form would drop what the user typed
    staleTime: Infinity,
    gcTime: 0,
  });
  const preview = useMutation<PurchaseCorrectionPreview, unknown, PurchaseCorrectionInput>({
    mutationFn: input => fetchJson(`${url}/preview`, { method: 'POST', body: JSON.stringify(input) }),
  });
  const record = useMutation<unknown, unknown, PurchaseCorrectionInput>({
    mutationFn: input => fetchJson(url, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => { void invalidatePreset(queryClient, 'documentChange'); },
  });
  return { sheet, preview, record };
}
