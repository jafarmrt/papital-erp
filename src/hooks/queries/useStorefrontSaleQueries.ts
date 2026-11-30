import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { SaleInput, SaleRow, SalesView } from '../../lib/storefront/storefrontSaleContracts';
import { STOREFRONT_KEY } from './useStorefrontQueries';

/** v12 phase 11a: the «حراج‌ها» section of «کالاها و تنظیمات سایت» */
export const SALES_KEY = [...STOREFRONT_KEY, 'sales'] as const;

export function useSalesQuery() {
  return useQuery<SalesView>({
    queryKey: SALES_KEY,
    queryFn: async () => ((await fetchJson('/storefront/sales')) as { data: SalesView }).data,
    staleTime: 0,
  });
}

export function useSaveSaleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, version, input }: { id: number | null; version: number; input: SaleInput }) => (
      (await fetchJson(id === null ? '/storefront/sales' : `/storefront/sales/${id}`, {
        method: id === null ? 'POST' : 'PUT',
        body: JSON.stringify(id === null ? input : { ...input, version }),
      })) as { data: SaleRow }).data,
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: SALES_KEY }); },
  });
}

export function useDeleteSaleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, version }: { id: number; version: number }) => fetchJson(`/storefront/sales/${id}?version=${version}`, { method: 'DELETE' }),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: SALES_KEY }); },
  });
}
