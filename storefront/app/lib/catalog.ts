/** Catalog constants the pages and the server share (the sort names are the Storefront API's) */
export const CATALOG_SORTS = ['default', 'newest', 'price_asc', 'price_desc'] as const;
export type CatalogSort = typeof CATALOG_SORTS[number];
export const CATALOG_PAGE_SIZE = 24;

export function parseSort(value: string | null): CatalogSort {
  return (CATALOG_SORTS as readonly string[]).includes(value ?? '') ? value as CatalogSort : 'default';
}

export function parsePage(value: string | null): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 100_000 ? n : 1;
}

/**
 * v12 phase 10 (launch pack, start plan §7.4 «سئو پیش از سوئیچ»): the address a search engine is told is a list's own,
 * its path and its category only. The order, the page number and the search words make no page of their own, so every
 * such view of a list points to the one list (a category is a list of its own, so it stays).
 */
export function canonicalListPath(pathname: string, category: string): string {
  return category ? `${pathname}?${new URLSearchParams({ category }).toString()}` : pathname;
}
