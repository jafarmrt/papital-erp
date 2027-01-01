import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { DraftNumberingPreview } from '../../lib/accounting/draftNumbering';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { invalidateAfterVoucherChange } from './accountingInvalidation';

const URL = '/accounting/vouchers/draft-numbering';

/** v12: the plan of the draft numbering, read when its window opens, and the run of exactly that plan */
export function useDraftNumbering() {
  const queryClient = useQueryClient();
  const preview = useQuery<DraftNumberingPreview>({
    queryKey: [...QUERY_KEYS.accounting.all, 'draft-numbering'],
    queryFn: ({ signal }) => fetchJson<DraftNumberingPreview>(URL, { signal }),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const run = useMutation<{ moved: number }, unknown, string>({
    mutationFn: fingerprint => fetchJson(URL, { method: 'POST', body: JSON.stringify({ fingerprint }) }),
    onSuccess: () => { void invalidateAfterVoucherChange(queryClient); },
  });
  return { preview, run };
}
