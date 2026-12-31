import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { MAX_PAGE_LIMIT } from '../../lib/pagination';

export interface ActivityLogFilters {
  page?: number;
  limit?: number;
  search?: string;
  user?: string;
  action?: string;
  entity?: string;
  category?: string;
  startDate?: string;
  endDate?: string;
}

/** a name that has written audit rows; `account`: the username of the live account behind it, '' when there is none */
export interface ActivityLogUserOption {
  username: string;
  fullName: string;
  account: string;
}

export interface ActivityLogItem {
  id: number;
  username: string;
  userFullName?: string;
  action: string;
  entity: string;
  entityId?: number | string | null;
  description: string;
  details?: any;
  ipAddress?: string;
  createdAt?: string;
  timestamp?: string;
}

async function fetchActivityLogs(filters: ActivityLogFilters, signal?: AbortSignal) {
  const params = new URLSearchParams();
  params.set('page', String(filters.page ?? 1));
  params.set('limit', String(filters.limit ?? 30));
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.user) params.set('user', filters.user);
  if (filters.action) params.set('action', filters.action);
  if (filters.entity) params.set('entity', filters.entity);
  if (filters.category) params.set('category', filters.category);
  if (filters.startDate) params.set('startDate', filters.startDate);
  if (filters.endDate) params.set('endDate', filters.endDate);

  const res = await fetchJson(`/activity-logs?${params.toString()}`, { signal });
  // V9: گارد استاندارد آرایه — پاسخ صفحه‌بندی‌شده یا آرایه خام
  const rawData = Array.isArray(res?.data)
    ? res.data
    : (Array.isArray(res) ? res : []);
  return {
    logs: rawData as ActivityLogItem[],
    total: Number(res?.total) || 0,
    totalPages: res?.totalPages || 1,
  };
}

export function useActivityLogsQuery(filters: ActivityLogFilters) {
  return useQuery({
    queryKey: QUERY_KEYS.activityLogs.list(filters),
    // OBS-R1-38: a superseded page request is aborted
    queryFn: ({ signal }) => fetchActivityLogs(filters, signal),
    staleTime: 30 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
    placeholderData: (prev: any) => prev,
  });
}

export interface AuditReportRows {
  rows: ActivityLogItem[];
  /** شمار کل ردیف‌های پالایه از سرور؛ وقتی از `rows.length` بیشتر است فقط ردیف‌های اول آمده‌اند */
  total: number;
}

/**
 * v9.0.215 (TD-527): ردیف‌های چاپ و Excel سجل، از یک درخواست بی صفحه‌بندی با همه پالایه‌های صفحه (جست‌وجو هم) و سقف
 * `MAX_PAGE_LIMIT` ردیف؛ شمار کل همان `total` سرور است، نه ردیف‌های صفحه جاری
 */
export async function fetchAuditReportRows(filters: Omit<ActivityLogFilters, 'page' | 'limit'>): Promise<AuditReportRows> {
  const { logs, total } = await fetchActivityLogs({ ...filters, page: 1, limit: MAX_PAGE_LIMIT });
  return { rows: logs, total: Math.max(total, logs.length) };
}

export function useActivityLogFilterOptionsQuery() {
  return useQuery({
    queryKey: QUERY_KEYS.activityLogs.filters(),
    queryFn: async ({ signal }) => {
      const res = await fetchJson('/activity-logs/filters', { signal });
      return {
        users: (Array.isArray(res?.users) ? res.users : []) as ActivityLogUserOption[],
        actions: Array.isArray(res?.actions) ? res.actions : [],
        entities: Array.isArray(res?.entities) ? res.entities : [],
      };
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

export interface AuditLogIntegrityReport {
  healthy: boolean;
  totalLogs: number;
  criticalLogsCount: number;
  earliestTimestamp: string | null;
  latestTimestamp: string | null;
  minRetentionDays: number;
}

export function useAuditLogIntegrityQuery() {
  return useQuery<AuditLogIntegrityReport>({
    queryKey: ['activity-logs', 'integrity'],
    queryFn: async ({ signal }) => {
      return await fetchJson('/activity-logs/integrity', { signal });
    },
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

/** دسترسی imperative به invalidation لاگ‌ها برای فراخوانی پس از ثبت ممیزی یا تنظیمات */
export function useInvalidateActivityLogs() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.activityLogs.all });
    void queryClient.invalidateQueries({ queryKey: ['activity-logs', 'integrity'] });
  };
}

export const PURGE_FAILED_MESSAGE = 'پاک‌سازی سجل انجام نشد؛ دوباره تلاش کنید.';

export interface PurgeActivityLogsResult {
  success?: boolean;
  message?: string;
}

/** OBS-R1-36: the audit purge as a React Query mutation; a success refreshes the integrity card and the log lists */
export function usePurgeActivityLogsMutation() {
  const invalidate = useInvalidateActivityLogs();
  return useMutation({
    mutationFn: async (retentionDays: number): Promise<PurgeActivityLogsResult> => {
      const res = await fetchJson<PurgeActivityLogsResult>('/activity-logs/purge', {
        method: 'POST',
        body: JSON.stringify({ retentionDays }),
      });
      if (!res?.success) throw new Error(res?.message || PURGE_FAILED_MESSAGE);
      return res;
    },
    onSuccess: () => invalidate(),
  });
}
