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
 * v12 phase 10 (launch pack, start plan §7.4 «سئو پیش از سوئیچ»): the address a search engine is told for a list. The
 * order makes no page of its own, so it is dropped; a category is a list of its own and a later page holds other
 * products (search engines are asked not to point those to the first page), so both stay, in a fixed order. A search's
 * page is kept out of search engines (`noindex`, `listNoindex`) and keeps its words here only so it points to itself.
 */
export function canonicalListPath(pathname: string, list: { category: string; q: string; page: number }): string {
  const query = new URLSearchParams();
  if (list.category.trim()) query.set('category', list.category.trim());
  if (list.q) query.set('q', list.q);
  if (list.page > 1) query.set('page', String(list.page));
  const text = query.toString();
  return text ? `${pathname}?${text}` : pathname;
}

/** A page of search results is no page for a search engine */
export const listNoindex = (q: string): boolean => q !== '';
