import { useQuery } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { StatInfo } from '../../types';
import type { MyWorkAnswer, MyWorkRow } from '../../lib/dashboard/myWork';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { READ_ON_EVERY_OPENING } from './readOnEveryOpening';

export interface BIFastMoving {
  id: number;
  name: string;
  code: string;
  unit: string;
  total_qty: number;
  current_stock: number;
}

export interface BIDeadStock {
  id: number;
  name: string;
  code: string;
  unit: string;
  current_stock: number;
  weighted_average_cost: number;
}


/** v8.0.54 (TD-316): گردش یک ماه شمسی (`month` = `YYYY/MM`) */
export interface BITrend {
  month: string;
  type: 'in' | 'out';
  total: number;
}

export interface BIDashboardStats {
  fastMoving: BIFastMoving[];
  slowMoving: BIDeadStock[];
  deadStock: BIDeadStock[];
  totalValuation: number;
  locations: Record<string, number>;
  /** v9.0.96 (TD-496): items with stock per warehouse code; quantities of different units are never added */
  locationItemCounts?: Record<string, number>;
  warehouses: { id: number; name: string; code: string; is_active: number }[];
  monthlyTrends: BITrend[];
  fastDays?: number;
  slowDays?: number;
  deadDays?: number;
}

export function useDashboardStatsQuery() {
  return useQuery<StatInfo>({
    queryKey: QUERY_KEYS.dashboard.general(),
    queryFn: () => fetchJson('/stats'),
    staleTime: 1000 * 30, // 30s
  });
}

export function useDashboardBIStatsQuery() {
  return useQuery<BIDashboardStats>({
    queryKey: QUERY_KEYS.dashboard.bi(),
    queryFn: () => fetchJson('/dashboard-bi-stats'),
    staleTime: 1000 * 30, // 30s
  });
}

/**
 * Package 8: «کار امروز من»; read on every opening of the dashboard and on every return to its window (it holds no form), so
 * finished work and yesterday's due dates are not shown as waiting
 */
export function useMyWorkQuery(enabled: boolean) {
  return useQuery<MyWorkRow[]>({
    queryKey: QUERY_KEYS.dashboard.myWork(),
    queryFn: async ({ signal }) => {
      const answer = await fetchJson<Partial<MyWorkAnswer> | null>('/dashboard/my-work', { signal });
      return Array.isArray(answer?.rows) ? answer.rows : [];
    },
    ...READ_ON_EVERY_OPENING,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    enabled,
  });
}
