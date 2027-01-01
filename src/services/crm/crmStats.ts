import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { crmActivities, crmLeads } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import { sortCurrencyTotals, sumByCurrency, type CrmStats, type CurrencyTotal } from '../../lib/crm/leadCurrencyTotals.js';
import { countDueFollowups, countOwnOpenFollowups } from './crmFollowups.js';
import { leadFilterConditions, type LeadFilterQuery } from './crmLeadFilter.js';
import { leadSales } from './crmLeadView.js';

const currencySql = sql<string>`UPPER(COALESCE(NULLIF(btrim(${crmLeads.currency}), ''), 'IRR'))`;

async function totalsByCurrency(where: SQL | undefined): Promise<CurrencyTotal[]> {
  const rows = await orm.select({
    currency: currencySql,
    count: sql<string>`count(*)::text`,
    value: sql<string>`COALESCE(SUM(${crmLeads.estimatedValue}), 0)::text`,
  }).from(crmLeads).where(where).groupBy(currencySql);
  return sortCurrencyTotals(rows.map(r => ({ currency: String(r.currency), count: Number(r.count), value: fin(r.value).toNumber() })));
}

const countOf = (totals: CurrencyTotal[]) => totals.reduce((n, t) => n + t.count, 0);

/** The won files per currency: what the final invoice of each says, else its estimate */
async function wonTotals(where: SQL, seesDocuments: boolean): Promise<CurrencyTotal[]> {
  const won = await orm.select({
    id: crmLeads.id, stage: crmLeads.stage, currency: crmLeads.currency, estimatedValue: crmLeads.estimatedValue,
    hasProforma: crmLeads.hasProforma, proformaId: crmLeads.proformaId,
  }).from(crmLeads).where(and(where, eq(crmLeads.stage, 'won')));
  const sales = seesDocuments ? await leadSales(orm, won) : null;
  return sumByCurrency(won.map(l => {
    const sale = sales?.get(l.id);
    return { currency: l.currency, estimatedValue: l.estimatedValue ?? 0, saleAmount: sale?.amount ?? null, saleCurrency: sale?.currency ?? null };
  }));
}

export interface CrmStatsReader {
  userId: number;
  /** may see everyone's follow-ups (`crm.manage`) */
  seesEveryone: boolean;
  /** may read a document, so the amount of an invoice too */
  seesDocuments: boolean;
}

/**
 * v9.0.11 (TD-422، تصمیم مالک محصول ت۷): آمار ارتباط با مشتری؛ ارزش پرونده‌ها فقط به تفکیک ارز. پیش‌تر
 * `totalPipelineValue`، `wonTotalValue` و ارزش هر مرحله مبلغ همه ارزها را با هم جمع می‌زدند (پرونده ۱٬۰۰۰ دلاری و
 * ۲٬۰۰۰٬۰۰۰ ریالی = ۲٬۰۰۱٬۰۰۰ «ریال»).
 *
 * v12: the due follow-ups are everyone's for a reader who may see them (`crm.manage`), else the reader's own; the open ones are
 * the number of the tab «پیگیری‌های من», so always the reader's own.
 *
 * v12 evaluation: the figures are of the files under the page's search conditions (`leadFilterConditions`), and the due
 * follow-ups then of those files. The tab's number has no condition, as its list has none.
 */
export async function getCrmStats(reader: CrmStatsReader, query: LeadFilterQuery = {}): Promise<CrmStats> {
  const { where, filtered } = await leadFilterConditions(query);
  const pipelineByCurrency = await totalsByCurrency(and(where, eq(crmLeads.status, 'active')));
  const wonByCurrency = await wonTotals(where, reader.seesDocuments);

  // v9.0.14 (TD-428): همان شرط فهرست «پیگیری‌های باز» (`crmFollowups.ts`)
  const ofTheseFiles = filtered ? inArray(crmActivities.leadId, orm.select({ id: crmLeads.id }).from(crmLeads).where(where)) : undefined;
  const pendingFollowupsCount = await countDueFollowups(reader.seesEveryone ? undefined : reader.userId, ofTheseFiles);
  const openFollowupsCount = await countOwnOpenFollowups(reader.userId);

  const stageRows = await orm.select({
    stage: crmLeads.stage,
    currency: currencySql,
    count: sql<string>`count(*)::text`,
    value: sql<string>`COALESCE(SUM(${crmLeads.estimatedValue}), 0)::text`,
  }).from(crmLeads).where(where).groupBy(crmLeads.stage, currencySql);
  const stageCounts: CrmStats['stageCounts'] = {};
  for (const row of stageRows) {
    if (!row.stage || row.stage === 'won') continue;
    const stage = stageCounts[row.stage] ?? { count: 0, byCurrency: [] };
    stage.count += Number(row.count);
    stage.byCurrency = sortCurrencyTotals([...stage.byCurrency, { currency: String(row.currency), count: Number(row.count), value: fin(row.value).toNumber() }]);
    stageCounts[row.stage] = stage;
  }
  if (wonByCurrency.length > 0) stageCounts.won = { count: countOf(wonByCurrency), byCurrency: wonByCurrency };

  return {
    filtered,
    activeLeadsCount: countOf(pipelineByCurrency),
    pipelineByCurrency,
    wonLeadsCount: countOf(wonByCurrency),
    wonByCurrency,
    pendingFollowupsCount,
    pendingFollowupsScope: reader.seesEveryone ? 'all' : 'mine',
    openFollowupsCount,
    stageCounts,
  };
}
