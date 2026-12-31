import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { OpeningCorrectionInput, OpeningCorrectionPreview, OpeningCorrectionSheet } from '../../lib/documents/openingCorrection';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { QUERY_KEYS } from '../../lib/queryKeys';

/** v12: the opening rows of an item with their prices now, the preview of a correction and its record */
export function useOpeningCorrection(itemId: number) {
  const queryClient = useQueryClient();
  const url = `/items/${itemId}/opening-corrections`;
  const sheet = useQuery({
    queryKey: [...QUERY_KEYS.items.detail(itemId), 'opening-corrections'],
    queryFn: ({ signal }) => fetchJson<OpeningCorrectionSheet>(url, { signal }),
    // read once per opening: another answer under the open form would drop what the user typed
    staleTime: Infinity,
    gcTime: 0,
  });
  const preview = useMutation<OpeningCorrectionPreview, unknown, OpeningCorrectionInput>({
    mutationFn: input => fetchJson(`${url}/preview`, { method: 'POST', body: JSON.stringify(input) }),
  });
  const record = useMutation<unknown, unknown, OpeningCorrectionInput>({
    mutationFn: input => fetchJson(url, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => { void invalidatePreset(queryClient, 'documentChange'); },
  });
  return { sheet, preview, record };
}
