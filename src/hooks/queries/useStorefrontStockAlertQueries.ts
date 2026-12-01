import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { StockAlertAdminView } from '../../lib/storefront/storefrontStockAlertContracts';
import { STOREFRONT_KEY } from './useStorefrontQueries';

/** v12 phase 12d: the «خبر موجود شدن» section of «کالاها و تنظیمات سایت» */
export const STOCK_ALERTS_KEY = [...STOREFRONT_KEY, 'stock-alerts'] as const;

export function useStockAlertsQuery() {
  return useQuery<StockAlertAdminView>({
    queryKey: STOCK_ALERTS_KEY,
    queryFn: async () => ((await fetchJson('/storefront/stock-alerts')) as { data: StockAlertAdminView }).data,
    staleTime: 0,
  });
}

/** «خبر موجود شدن روی سایت باشد», sent the state it should take; the section shows it at once */
export function useStockAlertsOnSiteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (enabled: boolean) => ((await fetchJson('/storefront/stock-alerts/site', { method: 'PUT', body: JSON.stringify({ enabled }) })) as { data: { enabled: boolean } }).data,
    onSuccess: (now) => {
      queryClient.setQueryData<StockAlertAdminView>(STOCK_ALERTS_KEY, old => (old ? { ...old, enabled: now.enabled } : old));
    },
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: STOCK_ALERTS_KEY }); },
  });
}
