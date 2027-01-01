import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { CostCenter } from '../../lib/accounting/costCenters';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { FIVE_MINUTES, silentMutationError } from './accountingQueryConfig';

/** v12: the cost centres by name, for the forms and the report */
export function useCostCenters() {
  return useQuery<CostCenter[]>({
    queryKey: QUERY_KEYS.accounting.costCenters,
    queryFn: async ({ signal }) => (await fetchJson<{ centers: CostCenter[] }>('/accounting/cost-centers', { signal })).centers,
    staleTime: FIVE_MINUTES,
    retry: false,
  });
}

/** a new centre, or a changed one: its name also stands on the report and on open vouchers */
export function useSaveCostCenter() {
  const queryClient = useQueryClient();
  return useMutation<CostCenter, unknown, { name: string } | { id: number; name: string; isActive: boolean; version: number }>({
    mutationFn: change => {
      if (!('id' in change)) return fetchJson<CostCenter>('/accounting/cost-centers', { method: 'POST', body: JSON.stringify(change) });
      const { id, ...body } = change;
      return fetchJson<CostCenter>(`/accounting/cost-centers/${id}`, { method: 'PUT', body: JSON.stringify(body) });
    },
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.accounting.costCenters }),
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.reports.costCenters }),
    ]),
    onError: silentMutationError,
  });
}
