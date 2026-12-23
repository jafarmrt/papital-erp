import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { inventoryValueSearch, type InventoryValueParams, type InventoryValueReport } from '../../lib/reports/inventoryValueReport';

/**
 * v12: the tab «ارزش انبار» of «گزارش‌های مدیریتی» (`GET /reports/inventory-value`). The stock, the values, the total and the
 * paging are the server's; after a change of the day or a filter the page before stays until the new one arrives.
 */

const INVENTORY_VALUE_STALE_MS = 30_000;

export function inventoryValueUrl(params: Partial<InventoryValueParams> & { export?: boolean }): string {
  return `/reports/inventory-value?${inventoryValueSearch(params)}`;
}

export function useInventoryValueReport(params: InventoryValueParams) {
  return useQuery<InventoryValueReport>({
    queryKey: QUERY_KEYS.reports.inventoryValue(params),
    queryFn: ({ signal }) => fetchJson<InventoryValueReport>(inventoryValueUrl(params), { signal }),
    placeholderData: keepPreviousData,
    staleTime: INVENTORY_VALUE_STALE_MS,
    retry: false,
  });
}

/** every row of the list, for the Excel file and the print */
export function fetchInventoryValueRows(params: InventoryValueParams): Promise<InventoryValueReport> {
  const rest: Partial<InventoryValueParams> = { ...params };
  delete rest.page;
  delete rest.limit;
  return fetchJson<InventoryValueReport>(inventoryValueUrl({ ...rest, export: true }));
}
