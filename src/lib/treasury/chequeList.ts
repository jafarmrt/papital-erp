import type { ChequeStatus } from '../../types/accounting.types';
import { toStorageDate } from '../../utils/calendarDate';
import { CHEQUE_STATUSES } from './chequeTransitions';

/**
 * Full review fixes, package 8: the filters of the cheque list, its address and its «open» group, shared by the cheque
 * page and the count of «کار امروز من» on the dashboard, so the number and the list it opens are the same rows.
 */

/** Cheques still to be collected, spent or paid: neither settled, nor bounced, nor given back */
export const UNSETTLED_CHEQUE_STATUSES = ['received', 'in_treasury', 'in_safe', 'in_collection'] as const satisfies readonly ChequeStatus[];

/** The status filter that holds all of them */
export const UNSETTLED_CHEQUES_FILTER = 'open';
export const UNSETTLED_CHEQUES_LABEL = 'باز (هنوز تعیین تکلیف نشده)';

export interface ChequeListFilters {
  /** `all`, `open` or one status */
  status: string;
  /** ISO day or empty */
  dueFrom: string;
  dueTo: string;
}

export const EMPTY_CHEQUE_FILTERS: ChequeListFilters = { status: 'all', dueFrom: '', dueTo: '' };

export function chequeMatchesStatusFilter(status: string | null | undefined, filter: string): boolean {
  if (filter === 'all') return true;
  if (filter === UNSETTLED_CHEQUES_FILTER) return (UNSETTLED_CHEQUE_STATUSES as readonly string[]).includes(String(status ?? ''));
  return status === filter;
}

/** The address of the cheque list with these filters on; `chequeFiltersFromAddress` reads it back */
export function chequeListAddress(filters: Partial<ChequeListFilters>): string {
  const params = new URLSearchParams();
  if (filters.status && filters.status !== 'all') params.set('status', filters.status);
  if (filters.dueFrom) params.set('dueFrom', filters.dueFrom);
  if (filters.dueTo) params.set('dueTo', filters.dueTo);
  const query = params.toString();
  return query ? `/accounting/cheques?${query}` : '/accounting/cheques';
}

/** The filters the list opens with; a value the list does not know is left out */
export function chequeFiltersFromAddress(params: URLSearchParams): ChequeListFilters {
  const status = params.get('status') ?? '';
  const known = status === UNSETTLED_CHEQUES_FILTER || (CHEQUE_STATUSES as readonly string[]).includes(status);
  return {
    status: known ? status : 'all',
    dueFrom: toStorageDate(params.get('dueFrom')) || '',
    dueTo: toStorageDate(params.get('dueTo')) || '',
  };
}
