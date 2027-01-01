import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import type { ColleagueExpense } from '../../lib/treasury/colleagueExpense';
import type { CreditPurchase, CreditPurchaseList } from '../../lib/treasury/creditPurchase';
import type { SettlementAllocationInput } from '../../lib/treasury/settlementAllocation';
import { invalidateAfterTreasuryChange } from './accountingInvalidation';
import { ACCOUNTING_LIST_QUERY_OPTIONS, fetchAccountingList, silentMutationError } from './accountingQueryConfig';
import type { ContraAccountOption } from './useTreasuryQueries';

/** v12 request 20: purchases on credit, and goods of a supplier a colleague paid from their own pocket */

/** The accounts such a purchase is recorded on: expense, cost of sales or a fixed asset */
export function usePurchaseAccountsQuery(enabled: boolean) {
  return useQuery<ContraAccountOption[]>({
    queryKey: QUERY_KEYS.accounting.purchaseAccounts(),
    queryFn: ({ signal }) => fetchAccountingList<ContraAccountOption>('/accounting/treasury/purchase-accounts', signal, 'purchase accounts'),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
    enabled,
  });
}

export function useCreditPurchasesQuery(enabled: boolean) {
  return useQuery<CreditPurchaseList>({
    queryKey: QUERY_KEYS.accounting.creditPurchases(),
    queryFn: ({ signal }) => fetchJson<{ data: CreditPurchaseList }>('/accounting/treasury/credit-purchases', { signal }).then(r => r.data),
    enabled,
  });
}

export interface CreditPurchasePayload {
  supplierId: number;
  date?: string;
  reference?: string;
  accountId: number;
  projectId?: number | null;
  costCenterId?: number | null;
  amount: string;
  description?: string;
  attachments?: unknown[];
}

export function useCreditPurchaseMutation() {
  const queryClient = useQueryClient();
  return useMutation<CreditPurchase, unknown, CreditPurchasePayload>({
    mutationFn: payload => fetchJson<CreditPurchase>('/accounting/treasury/credit-purchases', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => { void invalidateAfterTreasuryChange(queryClient); },
    onError: silentMutationError,
  });
}

export function useVoidCreditPurchaseMutation() {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, { id: number; reason: string }>({
    mutationFn: ({ id, reason }) => fetchJson(`/accounting/treasury/credit-purchases/${id}/void`, { method: 'POST', body: JSON.stringify({ reason }) }),
    onSuccess: () => { void invalidateAfterTreasuryChange(queryClient); },
    onError: silentMutationError,
  });
}

export interface ColleaguePurchasePayload {
  personnelId: number;
  supplierId: number;
  date?: string;
  amount: string;
  allocations: SettlementAllocationInput[];
  description?: string;
  attachments?: unknown[];
}

export function useColleaguePurchaseMutation() {
  const queryClient = useQueryClient();
  return useMutation<ColleagueExpense, unknown, ColleaguePurchasePayload>({
    mutationFn: payload => fetchJson<ColleagueExpense>('/accounting/treasury/colleague-purchases', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => { void invalidateAfterTreasuryChange(queryClient); },
    onError: silentMutationError,
  });
}
