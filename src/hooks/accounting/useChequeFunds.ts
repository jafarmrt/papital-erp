import { useQuery } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../lib/queryKeys';
import type { ChequeFundsRow } from '../../lib/treasury/chequeFunds';
import { ACCOUNTING_LIST_QUERY_OPTIONS, fetchAccountingList } from './accountingQueryConfig';

/** Package 11: under the treasury's key, so a receipt, payment or cheque step reads the balances again */
export function useChequeFunds() {
  return useQuery<ChequeFundsRow[]>({
    queryKey: QUERY_KEYS.accounting.chequeFunds(),
    queryFn: ({ signal }) => fetchAccountingList<ChequeFundsRow>('/accounting/cheques/funds', signal, 'cheque funds'),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
  });
}
