import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { AccountingLockChange, AccountingLockState } from '../../lib/accounting/accountingLock';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { ACCOUNTING_LIST_QUERY_OPTIONS, silentMutationError } from './accountingQueryConfig';

/** v12: the lock date of the accounts, as it stands now */
export function useAccountingLock() {
  return useQuery<AccountingLockState>({
    queryKey: QUERY_KEYS.accounting.lock(),
    queryFn: ({ signal }) => fetchJson<AccountingLockState>('/accounting/lock', { signal }),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
  });
}

/** Moves the lock date, or takes it off with a null day */
export function useChangeAccountingLock() {
  const queryClient = useQueryClient();
  return useMutation<AccountingLockState, unknown, AccountingLockChange>({
    mutationFn: (change) => fetchJson<AccountingLockState>('/accounting/lock', { method: 'PUT', body: JSON.stringify(change) }),
    // also after a refusal: another user may have moved it meanwhile
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.accounting.lock() }); },
    onError: silentMutationError,
  });
}
