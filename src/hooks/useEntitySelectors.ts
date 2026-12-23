import { useMemo } from 'react';
import { QUERY_KEYS } from '../lib/queryKeys';
import { useQuery } from '@tanstack/react-query';
import { codeInText } from '../utils/persianNumber';
import { fetchJson } from '../api';
import type { Customer } from '../types';
import { PICK_LIST_URLS } from '../lib/permissions/pickLists';
import { cappedPickListUrl, pickListServerSearchUrl, takePickList } from '../lib/permissions/pickListCap';
import { partyFitsDocument, supplierNameOptions } from '../lib/documents/documentPartyKind';
import { supplierPartyOption } from '../lib/treasury/partyPickOption';

export interface EntitySelectOption<T = string | number> {
  value: T;
  label: string;
  subLabel?: string;
  data?: any;
}

export interface CustomerSelectOptionsConfig {
  onlyActive?: boolean;
  valueField?: 'id' | 'name' | 'code';
}

/**
 * Hook to fetch and format customers for SearchableSelect and form dropdowns.
 * Uses shared React Query cache (staleTime 5m) to prevent duplicate fetch calls.
 */
export function useCustomerSelectOptions(config: CustomerSelectOptionsConfig = {}) {
  const { onlyActive = true, valueField = 'id' } = config;

  const {
    data: customers = [],
    isLoading,
    isFetching,
    error,
    refetch
  } = useQuery<Customer[]>({
    queryKey: QUERY_KEYS.customers.options({ scope: 'selector-list' }),
    // v11 phase 6.1ch (C13): at most the cap; the pickers over a cut list also search on the server (`serverSearchUrl`)
    queryFn: async ({ signal }) => {
      const res = await fetchJson(cappedPickListUrl(PICK_LIST_URLS.customers), { signal });
      const raw = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);
      return takePickList<Customer>(raw);
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const options = useMemo<EntitySelectOption[]>(() => {
    if (!Array.isArray(customers)) return [];

    return customers
      .filter((c) => {
        if (!c) return false;
        if (onlyActive && ((c as any).isDeleted || (c as any).is_deleted)) return false;
        return true;
      })
      .map((c) => {
        const custCode = (c as any).code || String(c.id);
        const val = valueField === 'name' ? c.name : (valueField === 'code' ? custCode : c.id);
        const codePart = (c as any).code ? ` (${codeInText((c as any).code)})` : '';
        const phonePart = c.phone ? ` - ${c.phone}` : '';
        return {
          value: val,
          label: `${c.name}${codePart}`,
          subLabel: phonePart,
          data: c,
        };
      });
  }, [customers, onlyActive, valueField]);

  return {
    options,
    customers,
    isLoading,
    isFetching,
    error,
    refetch,
  };
}

/** v12: the parties that sell to us by their id, for a form that keeps the party and not its name (a purchase cost) */
export function useSupplierPartyOptions() {
  const { customers } = useCustomerSelectOptions();
  const parties = useMemo(() => (Array.isArray(customers) ? customers : []), [customers]);
  const options = useMemo(() => parties.filter(p => partyFitsDocument('receipt', p.partyType)).map(supplierPartyOption), [parties]);
  return {
    options,
    serverSearchUrl: pickListServerSearchUrl(parties, `${PICK_LIST_URLS.customers}?partyType=supplier`),
    optionOf: supplierPartyOption,
    /** the name of the chosen party; a match of the server comes as `raw` */
    nameOf: (id: string, raw?: Customer) => parties.find(p => String(p.id) === id)?.name ?? (raw && String(raw.id) === id ? raw.name : ''),
  };
}

/**
 * Hook to fetch and format suppliers/customers for purchase and split order modals.
 * Replaces duplicate customer list fetches across procurement components (the customer pick list, TD-887).
 */
export function useSupplierSelectOptions() {
  const { customers, isLoading, isFetching, error, refetch } = useCustomerSelectOptions();

  const options = useMemo(() => supplierNameOptions(Array.isArray(customers) ? customers : []), [customers]);
  // v11 phase 6.1ch (C13): the server search of a supplier picker whose party list was cut at the cap
  const serverSearchUrl = pickListServerSearchUrl(Array.isArray(customers) ? customers : [], `${PICK_LIST_URLS.customers}?partyType=supplier`);

  return {
    options,
    serverSearchUrl,
    suppliers: customers,
    isLoading,
    isFetching,
    error,
    refetch,
  };
}
