import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { BudgetCell, BudgetPast, BudgetReport } from '../../lib/accounting/budget';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { silentMutationError } from '../accounting/accountingQueryConfig';

/** v12: the budget of a year beside the actual figures. Every voucher and receipt moves them, so each opening reads again. */
export function useBudgetReport(year: number, includeDrafts: boolean) {
  return useQuery<BudgetReport>({
    queryKey: QUERY_KEYS.reports.budget(year, includeDrafts),
    queryFn: ({ signal }) => fetchJson<BudgetReport>(`/accounting/budget/${year}?includeDrafts=${includeDrafts}`, { signal }),
    placeholderData: keepPreviousData,
    staleTime: 0,
    retry: false,
  });
}

/** the past months «پر کردن از میانگین ماه‌های گذشته» reads, only once its window is open */
export function useBudgetPast() {
  return useQuery<BudgetPast>({
    queryKey: QUERY_KEYS.reports.budgetPast,
    queryFn: ({ signal }) => fetchJson<BudgetPast>('/accounting/budget/past', { signal }),
    staleTime: 0,
    retry: false,
  });
}

export function useSaveBudget(year: number) {
  const queryClient = useQueryClient();
  return useMutation<{ version: number }, unknown, { version: number; cells: BudgetCell[] }>({
    mutationFn: change => fetchJson<{ version: number }>(`/accounting/budget/${year}`, { method: 'PUT', body: JSON.stringify(change) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QUERY_KEYS.reports.budgets }),
    onError: silentMutationError,
  });
}
