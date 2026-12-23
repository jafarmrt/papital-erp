import type { StorefrontCatalogFilters, StorefrontFacet } from './storefrontContracts.js';
import { searchRank, type SearchTexts } from './storefrontSearch.js';

/**
 * v12 phase 12a (start plan V12_SITE_NEXT_START_PLAN.md §9.2): the filters of the site's product lists, apart from the
 * search, the collection and the category the list already had: a range of the price the list shows (with a sale),
 * «only in stock», «only on sale», a colour and a material. Pure, so the ERP and its tests share one rule; the site
 * only sends the filters and draws the counts the ERP answers.
 *
 * Counts follow the usual rule of a shop's filters: each choice is counted under every other filter of the list but its
 * own group's, so a visitor sees how many products a choice leaves before taking it, and a choice that leaves none can
 * be shown as disabled.
 */

/** A price bound is whole rials, at most 15 digits (a sum no item reaches); the site sends whole tomans × 10 */
export const CATALOG_PRICE_PATTERN = /^\d{1,15}$/;

export interface CatalogFilterQuery {
  collection: string;
  category: string;
  /** the search box's words (`searchWords`); null = no search, and a search without a word finds nothing */
  words: readonly string[] | null;
  /** whole rials, '' = no bound */
  minPrice: string;
  maxPrice: string;
  inStock: boolean;
  onSale: boolean;
  color: string;
  material: string;
}

export interface CatalogFilterItem {
  itemId: number;
  category: string;
  collections: readonly string[];
  /** what the list shows and sorts by: the retail price after the retail sale, whole rials */
  retailPrice: string;
  sale: unknown | null;
  color: string;
  material: string;
  /** the texts the search box reads (`searchTextsOf`); read only while there is a search */
  searchTexts: SearchTexts;
}

/** The groups a count leaves out, one at a time */
type Group = 'collection' | 'category' | 'price' | 'inStock' | 'onSale' | 'color' | 'material';

const big = (rials: string) => BigInt(rials);

/** The bounds as the list reads them: a swapped pair is read the right way round, an empty one is no bound */
export function priceBounds(minPrice: string, maxPrice: string): { min: bigint | null; max: bigint | null } {
  let min = CATALOG_PRICE_PATTERN.test(minPrice) ? big(minPrice) : null;
  let max = CATALOG_PRICE_PATTERN.test(maxPrice) ? big(maxPrice) : null;
  if (min !== null && max !== null && min > max) [min, max] = [max, min];
  return { min, max };
}

function matches(item: CatalogFilterItem, query: CatalogFilterQuery, inStock: (itemId: number) => boolean, skip: Group | null): boolean {
  if (query.words !== null && searchRank(item.searchTexts, query.words) === null) return false;
  if (skip !== 'collection' && query.collection && !item.collections.includes(query.collection)) return false;
  if (skip !== 'category' && query.category && item.category !== query.category) return false;
  // a colour or a material is read without the spaces around it (an import can keep «آبی »), as its choice is counted
  if (skip !== 'color' && query.color.trim() && item.color.trim() !== query.color.trim()) return false;
  if (skip !== 'material' && query.material.trim() && item.material.trim() !== query.material.trim()) return false;
  if (skip !== 'onSale' && query.onSale && item.sale === null) return false;
  if (skip !== 'inStock' && query.inStock && !inStock(item.itemId)) return false;
  if (skip !== 'price') {
    const { min, max } = priceBounds(query.minPrice, query.maxPrice);
    const price = big(item.retailPrice);
    if (min !== null && price < min) return false;
    if (max !== null && price > max) return false;
  }
  return true;
}

/** The items of the list under every filter, in the order given */
export function filteredItems<T extends CatalogFilterItem>(list: readonly T[], query: CatalogFilterQuery, inStock: (itemId: number) => boolean): T[] {
  return list.filter(item => matches(item, query, inStock, null));
}

function facet(values: string[]): StorefrontFacet[] {
  const counts = new Map<string, number>();
  for (const raw of values) {
    const value = raw.trim();
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, 'fa'));
}

/** Every choice of the list's filters with the number of products it leaves (see the note at the top) */
export function catalogFilterCounts(list: readonly CatalogFilterItem[], query: CatalogFilterQuery, inStock: (itemId: number) => boolean): StorefrontCatalogFilters {
  const under = (skip: Group) => list.filter(item => matches(item, query, inStock, skip));
  const priced = under('price').map(item => big(item.retailPrice));
  const lowest = priced.reduce<bigint | null>((low, p) => (low === null || p < low ? p : low), null);
  const highest = priced.reduce<bigint | null>((high, p) => (high === null || p > high ? p : high), null);
  return {
    collections: facet(under('collection').flatMap(item => [...item.collections])),
    categories: facet(under('category').map(item => item.category)),
    colors: facet(under('color').map(item => item.color)),
    materials: facet(under('material').map(item => item.material)),
    inStock: under('inStock').filter(item => inStock(item.itemId)).length,
    onSale: under('onSale').filter(item => item.sale !== null).length,
    price: lowest !== null && highest !== null ? { min: lowest.toString(), max: highest.toString() } : null,
  };
}

/** Whether a read names any filter of 12a (the list then reads the stock of every item, not only the page's) */
export const needsAllStock = (query: Pick<CatalogFilterQuery, 'inStock'>, withCounts: boolean): boolean => query.inStock || withCounts;
