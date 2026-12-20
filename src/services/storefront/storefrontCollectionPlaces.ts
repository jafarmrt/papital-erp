import { eq, gt } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { storefrontCollections } from '../../db/schema.js';
import { byCollectionPlace } from '../../lib/storefront/storefrontCollectionRules.js';
import { keptCollectionOrder } from './storefrontOnSaleCache.js';

/**
 * Collections piece 12-3 (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12.3): where each collection stands on the site, as
 * «کالکشن‌های سایت» saves it. A collection with «نمایش در سایت» off is never named to a visitor; the others are listed by
 * «ترتیب نمایش». Only the rows that differ from the default are read (a shop has tens of collections).
 */

/** The names whose «نمایش در سایت» is off */
export async function hiddenCollectionNames(executor: DbExecutor): Promise<ReadonlySet<string>> {
  const rows = await executor.select({ name: storefrontCollections.name }).from(storefrontCollections).where(eq(storefrontCollections.showOnSite, 0));
  return new Set(rows.map(row => row.name));
}

/** The order of the site's lists of collections: by «ترتیب نمایش», then those without one by name */
export async function collectionPlaceOrder(executor: DbExecutor): Promise<(a: string, b: string) => number> {
  const rows = await executor.select({ name: storefrontCollections.name, sortOrder: storefrontCollections.sortOrder })
    .from(storefrontCollections).where(gt(storefrontCollections.sortOrder, 0));
  return byCollectionPlace(new Map(rows.map(row => [row.name, row.sortOrder])));
}

/** The same order for the site's public reads, kept a few seconds with the list of items (`storefrontOnSaleCache.ts`) */
export function publicCollectionPlaceOrder(): Promise<(a: string, b: string) => number> {
  return keptCollectionOrder(() => collectionPlaceOrder(orm));
}
