import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { projectProfitSearch, type ProjectProfitParams, type ProjectProfitReport, type ProjectProfitRow } from '../../lib/reports/projectProfitReport';

/**
 * v12: «سود پروژه‌ها» (`GET /reports/project-profit`) and the card of one project (`GET /reports/project-profit/:id`). Work
 * logged, materials issued, vouchers and invoices all move these figures, so every opening reads them again.
 */

export function projectProfitUrl(params: Partial<ProjectProfitParams> & { export?: boolean }): string {
  const query = projectProfitSearch(params);
  return `/reports/project-profit${query ? `?${query}` : ''}`;
}

/** a report with the choice it answers, so rows that stay while the next choice loads are never named after that one */
export interface AnsweredProjectProfit {
  report: ProjectProfitReport;
  params: ProjectProfitParams;
}

export function useProjectProfitReport(params: ProjectProfitParams) {
  return useQuery<AnsweredProjectProfit>({
    queryKey: QUERY_KEYS.reports.projectProfit(params),
    queryFn: async ({ signal }) => ({ report: await fetchJson<ProjectProfitReport>(projectProfitUrl(params), { signal }), params }),
    placeholderData: keepPreviousData,
    staleTime: 0,
    retry: false,
  });
}

/** every row of the list, for the Excel file and the print */
export async function fetchProjectProfitRows(params: ProjectProfitParams): Promise<AnsweredProjectProfit> {
  const { search, state, sort } = params;
  return { report: await fetchJson<ProjectProfitReport>(projectProfitUrl({ search, state, sort, export: true })), params };
}

/** `readAs`: the status and version the page shows, so a save of the project reads its profit again */
export function useProjectProfit(projectId: number, readAs: string) {
  return useQuery<ProjectProfitRow>({
    queryKey: QUERY_KEYS.reports.projectProfitOf(projectId, readAs),
    queryFn: ({ signal }) => fetchJson<ProjectProfitRow>(`/reports/project-profit/${projectId}`, { signal }),
    placeholderData: (previous, query) => (query?.queryKey[2] === projectId ? previous : undefined),
    staleTime: 0,
    retry: false,
  });
}
