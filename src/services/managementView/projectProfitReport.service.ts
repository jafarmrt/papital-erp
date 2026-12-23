import { NotFoundError } from '../../errors/customErrors.js';
import { fin, FinancialMath, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { ProjectProfitParams, ProjectProfitReport, ProjectProfitRow, ProjectProfitSort } from '../../lib/reports/projectProfitReport.js';
import { searchMatches } from '../../lib/search/searchText.js';
import { readProjectProfitFacts } from './projectProfitFacts.js';
import { plannedProductIds, projectProfitRows } from './projectProfitFigures.js';

/**
 * v12: «سود پروژه‌ها», one project (`GET /reports/project-profit/:id`) or the list of them. Projects share the stock of
 * an item, so both work out the figures of a project from the same whole Kardex of its items, and the card and the list agree.
 */

export type ProjectProfitRequest = Omit<ProjectProfitParams, 'limit'> & {
  /** none: every row (Excel and print) */
  limit: number | null;
};

const str = (value: FinancialDecimal): string => value.round(4).toString();

const byNewest = (a: ProjectProfitRow, b: ProjectProfitRow) => b.projectId - a.projectId;
const ORDER: Record<ProjectProfitSort, (a: ProjectProfitRow, b: ProjectProfitRow) => number> = {
  newest: byNewest,
  cost: (a, b) => fin(b.cost.withWages).compareTo(a.cost.withWages) || byNewest(a, b),
  // projects without a profit come after every loss
  profit: (a, b) => {
    if (!a.profit || !b.profit) return Number(b.profit !== null) - Number(a.profit !== null) || byNewest(a, b);
    return fin(b.profit.withWages).compareTo(a.profit.withWages) || byNewest(a, b);
  },
};

export async function projectProfit(projectId: number): Promise<ProjectProfitRow> {
  const [row] = projectProfitRows(await readProjectProfitFacts(projectId, plannedProductIds));
  if (!row) throw new NotFoundError('پروژه مورد نظر یافت نشد', undefined, 'PROJECT_NOT_FOUND');
  return row;
}

export async function projectProfitReport(params: ProjectProfitRequest): Promise<ProjectProfitReport> {
  const rows = projectProfitRows(await readProjectProfitFacts(null, plannedProductIds))
    .filter(row => (params.state === null || row.finished === (params.state === 'finished'))
      && searchMatches(params.search, row.projectCode, row.title, row.customerName, ...row.products.flatMap(product => [product.code, product.name])))
    .sort(ORDER[params.sort]);
  const total = (pick: (row: ProjectProfitRow) => string | null | undefined) => str(FinancialMath.sum(rows.map(row => fin(pick(row) ?? 0))));

  const limit = params.limit ?? Math.max(1, rows.length);
  // a page past the end is the last one, so a list that got shorter never shows an empty page
  const page = Math.min(params.limit === null ? 1 : params.page, Math.max(1, Math.ceil(rows.length / limit)));
  return {
    rows: rows.slice((page - 1) * limit, page * limit),
    total: rows.length,
    page,
    limit,
    totals: {
      projects: rows.length,
      withProfit: rows.filter(row => row.profit !== null).length,
      cost: { withoutWages: total(row => row.cost.withoutWages), withWages: total(row => row.cost.withWages) },
      wages: total(row => row.cost.wages),
      sales: total(row => row.sales.total),
      estimatedSales: total(row => row.sales.estimated),
      profit: { withoutWages: total(row => row.profit?.withoutWages), withWages: total(row => row.profit?.withWages) },
    },
  };
}
