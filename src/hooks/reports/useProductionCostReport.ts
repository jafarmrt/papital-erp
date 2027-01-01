import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { productionCostSearch, type ProductionCostParams, type ProductionCostReport } from '../../lib/reports/productionCostReport';

const PRODUCTION_COST_STALE_MS = 30_000;

/** v12: the tab «هزینهٔ تولید» (`GET /reports/production-cost`); the figures come whole from the server, and Excel writes the same answer */
export function useProductionCostReport(params: ProductionCostParams) {
  return useQuery<ProductionCostReport>({
    queryKey: QUERY_KEYS.reports.productionCost(params),
    queryFn: ({ signal }) => fetchJson<ProductionCostReport>(`/reports/production-cost?${productionCostSearch(params)}`, { signal }),
    placeholderData: keepPreviousData,
    staleTime: PRODUCTION_COST_STALE_MS,
    retry: false,
  });
}
