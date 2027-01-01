import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { CostCenterReport, CostCenterRows, CostCenterRowsChoice, ImportedCostCenter } from '../../lib/accounting/costCenters';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { silentMutationError } from '../accounting/accountingQueryConfig';

/** v12: the expenses of a year by cost centre; every voucher moves them, so each opening reads again */
export function useCostCenterReport(year: number, includeDrafts: boolean) {
  return useQuery<CostCenterReport>({
    queryKey: QUERY_KEYS.reports.costCenterReport(year, includeDrafts),
    queryFn: ({ signal }) => fetchJson<CostCenterReport>(`/accounting/cost-centers/report/${year}?includeDrafts=${includeDrafts}`, { signal }),
    placeholderData: keepPreviousData,
    staleTime: 0,
    retry: false,
  });
}

/** the voucher rows behind one figure of the report */
export function useCostCenterRows(choice: CostCenterRowsChoice) {
  return useQuery<CostCenterRows>({
    queryKey: QUERY_KEYS.reports.costCenterRows(choice),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ year: String(choice.year), includeDrafts: String(choice.includeDrafts), page: String(choice.page) });
      if (choice.month !== null) params.set('month', String(choice.month));
      if (choice.centerId !== null) params.set('centerId', String(choice.centerId));
      if (choice.accountId !== null) params.set('accountId', String(choice.accountId));
      return fetchJson<CostCenterRows>(`/accounting/cost-centers/rows?${params}`, { signal });
    },
    placeholderData: keepPreviousData,
    staleTime: 0,
    retry: false,
  });
}

export function useImportedCostCenters() {
  return useQuery<ImportedCostCenter[]>({
    queryKey: QUERY_KEYS.reports.importedCostCenters,
    queryFn: async ({ signal }) => (await fetchJson<{ names: ImportedCostCenter[] }>('/accounting/cost-centers/imported', { signal })).names,
    staleTime: 0,
    retry: false,
  });
}

/** the centre of rows that are in the books already: the report, its rows and the vouchers on other pages are read again */
function useRowsMutation<T>(path: string) {
  const queryClient = useQueryClient();
  return useMutation<{ changed: number }, unknown, T>({
    mutationFn: change => fetchJson<{ changed: number }>(path, { method: 'POST', body: JSON.stringify(change) }),
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.reports.costCenters }),
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.accounting.all }),
    ]),
    onError: silentMutationError,
  });
}

export const useAssignCostCenter = () => useRowsMutation<{ rowIds: number[]; from: number | null; to: number | null }>('/accounting/cost-centers/rows');
export const useApplyImportedCostCenters = () => useRowsMutation<{ choices: Array<{ text: string; centerId: number }> }>('/accounting/cost-centers/imported');
