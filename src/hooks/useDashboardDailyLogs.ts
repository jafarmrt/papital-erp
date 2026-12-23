import { useQuery } from '@tanstack/react-query';
import { fetchJson } from '../api';
import type { DailyWorkLog } from '../types';
import { EMPTY_DAILY_LOG_STATS, type DailyLogStats } from '../lib/dailyLogs/dailyLogStats';
import { QUERY_KEYS } from '../lib/queryKeys';
import { readStateOf, type ReadState } from '../lib/readState';

const listData = (res: unknown): DailyWorkLog[] => {
  const data = (res as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? data : (Array.isArray(res) ? res : []);
};

/**
 * v9.0.262 (TD-639, finding B13-14): the dashboard reads daily logs only for a holder of `daily_logs.view` (`enabled`),
 * with just the requests it shows: the latest visible logs for the calendar, the logs that mention the user for the
 * widget, and the statistics. It never loads the users and projects of the log form and shows no error toast; a user
 * without the permission sends no request at all.
 */
export function useDashboardDailyLogs(enabled: boolean): {
  logs: DailyWorkLog[]; mentionedLogs: DailyWorkLog[]; stats: DailyLogStats; loading: boolean;
  /** the latest logs (the calendar), and the logs that mention the user */
  logsRead: ReadState; mentionedRead: ReadState;
  /** false while the user's own numbers are not read */
  statsKnown: boolean;
} {
  const query = <T,>(name: string, url: string, read: (res: unknown) => T) => ({
    // v10.2 package 11 part 5b (TD-1360): under `daily-logs`, so a save on the daily log page refreshes the dashboard
    queryKey: QUERY_KEYS.dailyLogs.dashboard(name),
    queryFn: async ({ signal }: { signal: AbortSignal }) => read(await fetchJson(url, { signal })),
    enabled,
    staleTime: 60 * 1000,
  });
  const logs = useQuery(query('latest', '/daily-logs?filter_type=all&page=1&limit=50', listData));
  const mentioned = useQuery(query('mentioned', '/daily-logs?filter_type=mentioned&page=1&limit=30', listData));
  const stats = useQuery(query('stats', '/daily-logs/stats', (res) => ({ ...EMPTY_DAILY_LOG_STATS, ...(res as Partial<DailyLogStats>) })));
  return {
    logs: logs.data ?? [],
    mentionedLogs: mentioned.data ?? [],
    logsRead: readStateOf(logs),
    mentionedRead: readStateOf(mentioned),
    statsKnown: stats.data !== undefined,
    stats: stats.data ?? EMPTY_DAILY_LOG_STATS,
    loading: enabled && (logs.isLoading || mentioned.isLoading || stats.isLoading),
  };
}
