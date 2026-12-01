import { and, asc, desc, eq, not, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { items } from '../../db/schema.js';
import { foldedLike, foldedSearchPattern } from '../../lib/search/searchSql.js';
import type { CollectionProductList, CollectionProductRow } from '../../lib/storefront/storefrontCollectionContracts.js';
import { featuredImageOf } from '../media/mediaProducts.service.js';
import { ValidationError } from '../../errors/customErrors.js';
import { NO_SALES, catalogItems } from './storefrontCatalog.service.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';

/**
 * Collections in bulk (owner request 2026-12-01, V12_SITE_NEXT_START_PLAN.md §12): what «کالکشن‌های سایت» shows of a
 * collection's products, under `site_content.view` like the rest of the screen. The products of one collection (every
 * live product that carries the name exactly, on the site or not), and a search among the products not in it yet to
 * add. Each row says whether the product is on the site now. Only what the screen already shows of a product: its code,
 * name, category and picture (no price, cost or stock). The change itself is the media library's
 * (`changeCollectionMembers`), since the name lives on the item's product card.
 */

/** a collection's products listed at most; the shop's largest collection holds tens */
export const COLLECTION_PRODUCTS_MAX = 1000;
/** the rows one search answers */
export const COLLECTION_SEARCH_MAX = 30;

const liveProduct = and(eq(items.isDeleted, 0), eq(items.type, 'product'))!;
const carries = (name: string) => sql`${name} = ANY(${items.collections})`;
const columns = { itemId: items.id, code: items.code, name: items.name, category: items.category, image: items.image, thumbnail: items.thumbnail, collections: items.collections };
type Picked = { itemId: number; code: string; name: string; category: string | null; image: string | null; thumbnail: string | null; collections: string[] | null };

/**
 * The name to read, spaces folded: a read takes any name the products carry (review of 12-1: one written before the
 * bulk rules, too long or holding «،», must still be seen), only a change applies the full rule
 */
function readName(raw: string): string {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) throw new ValidationError('نام کالکشن را بنویسید.', { field: 'name' }, 'COLLECTION_NAME_REQUIRED');
  return name;
}

async function onSiteIds(executor: DbExecutor): Promise<Set<number>> {
  return new Set((await catalogItems(executor, await storefrontSettingValues(executor), NO_SALES)).map(item => item.itemId));
}

function rowOf(row: Picked, onSite: ReadonlySet<number>): CollectionProductRow {
  return {
    itemId: row.itemId, code: row.code, name: row.name, category: row.category ?? '', picture: featuredImageOf(row),
    onSite: onSite.has(row.itemId), collectionCount: (row.collections ?? []).length,
  };
}

/** `GET /api/storefront/collections/products?name=`: the products of one collection, by code */
export async function collectionProducts(executor: DbExecutor, rawName: string): Promise<CollectionProductList> {
  const name = readName(rawName);
  const rows = await executor.select(columns).from(items).where(and(liveProduct, carries(name)))
    .orderBy(asc(items.code), asc(items.id)).limit(COLLECTION_PRODUCTS_MAX + 1);
  const onSite = await onSiteIds(executor);
  return { name, data: rows.slice(0, COLLECTION_PRODUCTS_MAX).map(row => rowOf(row, onSite)), more: rows.length > COLLECTION_PRODUCTS_MAX };
}

/**
 * `GET /api/storefront/collections/product-search?name=&q=`: products not in the collection yet whose code or name holds
 * the words searched (the ERP's one search rule); with nothing searched, the newest products
 */
export async function collectionProductSearch(executor: DbExecutor, rawName: string, q: string): Promise<CollectionProductList> {
  const name = readName(rawName);
  const pattern = foldedSearchPattern(q);
  const where = and(liveProduct, not(carries(name)), pattern ? sql`(${foldedLike(items.code, pattern)} OR ${foldedLike(items.name, pattern)})` : undefined);
  const rows = await executor.select(columns).from(items).where(where)
    .orderBy(...(pattern ? [asc(items.code), asc(items.id)] : [desc(items.id)])).limit(COLLECTION_SEARCH_MAX + 1);
  const onSite = await onSiteIds(executor);
  return { name, data: rows.slice(0, COLLECTION_SEARCH_MAX).map(row => rowOf(row, onSite)), more: rows.length > COLLECTION_SEARCH_MAX };
}
