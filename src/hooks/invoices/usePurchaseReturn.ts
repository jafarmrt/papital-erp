import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { PurchaseReturnSheet } from '../../lib/documents/purchaseReturn';
import type { returnBody } from '../../lib/documents/purchaseReturnForm';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { QUERY_KEYS } from '../../lib/queryKeys';

/** v12: what of a receipt can go back to its supplier, and the record of a return */
export function usePurchaseReturn(documentId: number) {
  const queryClient = useQueryClient();
  const sheet = useQuery({
    queryKey: [...QUERY_KEYS.documents.detail(documentId), 'purchase-return'],
    queryFn: ({ signal }) => fetchJson<PurchaseReturnSheet>(`/documents/${documentId}/purchase-return`, { signal }),
    // read once per opening: another answer under the open form would drop what the user typed
    staleTime: Infinity,
    gcTime: 0,
  });
  const record = useMutation<{ refNumber?: string | number }, unknown, ReturnType<typeof returnBody>>({
    mutationFn: body => fetchJson('/documents', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { void invalidatePreset(queryClient, 'documentChange'); },
  });
  return { sheet, record };
}
