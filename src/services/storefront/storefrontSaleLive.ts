import { and, asc, eq, gte, lte } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { storefrontSales } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { isSaleScope, type LiveSale } from '../../lib/storefront/storefrontSaleRules.js';

/**
 * v12 phase 11a/11b (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.3): the sales that lower prices, as pricing reads them.
 * Kept apart from the «حراج‌ها» service, which reads the catalog to count each sale's items, so the catalog can read the
 * sales without the two needing each other.
 */

/** The sales that lower prices on a Tehran day (`YYYY-MM-DD`): on, not removed, and inside their days; in id order */
export async function liveSales(executor: DbExecutor, today: string): Promise<LiveSale[]> {
  const rows = await executor.select().from(storefrontSales).where(and(
    eq(storefrontSales.isDeleted, 0), eq(storefrontSales.isActive, 1), lte(storefrontSales.startsOn, today), gte(storefrontSales.endsOn, today),
  )).orderBy(asc(storefrontSales.id));
  return rows.flatMap(row => (isSaleScope(row.scope)
    ? [{
      id: row.id, percent: row.percent, scope: row.scope, itemIds: row.itemIds ?? [], category: row.category, collection: row.collection,
      groupIds: row.groupIds ?? [], endsOn: row.endsOn,
    }]
    : []));
}

/** The sales live today (the shop's Tehran day), read once for a list of items or a cart */
export async function salesToday(executor: DbExecutor): Promise<LiveSale[]> {
  return liveSales(executor, await businessTodayIsoDate());
}
