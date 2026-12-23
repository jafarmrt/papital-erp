import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { PurchaseCostCancelInput, PurchaseCostInput, PurchaseCostPreview, PurchaseCostSheet } from '../../lib/documents/purchaseCost';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { QUERY_KEYS } from '../../lib/queryKeys';

/** v12: the costs of a purchase beside its price, the preview of another one, its record and taking one back */
export function usePurchaseCosts(documentId: number) {
  const queryClient = useQueryClient();
  const url = `/documents/${documentId}/purchase-costs`;
  const sheet = useQuery({
    queryKey: [...QUERY_KEYS.documents.detail(documentId), 'purchase-costs'],
    queryFn: ({ signal }) => fetchJson<PurchaseCostSheet>(url, { signal }),
    // read again only after a record of this window: another answer under the open form would drop what the user typed
    staleTime: Infinity,
    gcTime: 0,
  });
  const changed = () => { void invalidatePreset(queryClient, 'documentChange'); };
  const preview = useMutation<PurchaseCostPreview, unknown, PurchaseCostInput>({
    mutationFn: input => fetchJson(`${url}/preview`, { method: 'POST', body: JSON.stringify(input) }),
  });
  const record = useMutation<unknown, unknown, PurchaseCostInput>({
    mutationFn: input => fetchJson(url, { method: 'POST', body: JSON.stringify(input) }), onSuccess: changed,
  });
  const cancel = useMutation<unknown, unknown, PurchaseCostCancelInput & { costId: number }>({
    mutationFn: ({ costId, ...input }) => fetchJson(`${url}/${costId}/cancel`, { method: 'POST', body: JSON.stringify(input) }), onSuccess: changed,
  });
  return { sheet, preview, record, cancel };
}
