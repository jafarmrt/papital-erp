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

/**
 * v12 phase 12a (start plan V12_SITE_NEXT_START_PLAN.md §9.2): the filters of a product list, in the address of the page
 * (so a filtered list can be sent as a link, and the form works without JavaScript). A price bound is whole tomans
 * (Persian, Arabic or Latin digits, with or without «٬»), sent to the ERP as rials; anything else is no bound.
 */
export interface ListFilters {
  /** whole tomans as Latin digits, '' = no bound */
  min: string;
  max: string;
  stock: boolean;
  sale: boolean;
  color: string;
  material: string;
}
export const NO_FILTERS: ListFilters = { min: '', max: '', stock: false, sale: false, color: '', material: '' };
/** at most 13 digits of toman, so the rials stay inside the ERP's 15 */
const TOMAN_MAX_DIGITS = 13;

/** A typed toman amount as Latin digits ('' when it is not a whole amount) */
export function tomanBound(value: string | null): string {
  const latin = String(value ?? '').trim()
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[٬,،\s]/g, '');
  if (!/^\d+$/.test(latin)) return '';
  const trimmed = latin.replace(/^0+(?=\d)/, '');
  return trimmed.length <= TOMAN_MAX_DIGITS && trimmed !== '0' ? trimmed : '';
}

const text = (value: string | null) => String(value ?? '').trim().slice(0, 100);

export function parseFilters(params: URLSearchParams): ListFilters {
  return {
    min: tomanBound(params.get('min')), max: tomanBound(params.get('max')),
    stock: params.get('stock') === '1', sale: params.get('sale') === '1',
    color: text(params.get('color')), material: text(params.get('material')),
  };
}

/** Whether any filter of 12a is on (the category and the collection are the list's own place, not a filter here) */
export const anyFilter = (f: ListFilters): boolean => Boolean(f.min || f.max || f.stock || f.sale || f.color || f.material);

/** The filters as the page's address writes them, in a fixed order */
export function filterParams(f: ListFilters, into = new URLSearchParams()): URLSearchParams {
  if (f.min) into.set('min', f.min);
  if (f.max) into.set('max', f.max);
  if (f.stock) into.set('stock', '1');
  if (f.sale) into.set('sale', '1');
  if (f.color) into.set('color', f.color);
  if (f.material) into.set('material', f.material);
  return into;
}

/**
 * A group buyer sees their group's prices and never a retail sale (phase 11d), while the list is the shop's (retail):
 * the price and sale filters are not theirs, so they are dropped for them (start plan §9.2)
 */
export const forGroupBuyer = (f: ListFilters): ListFilters => ({ ...f, min: '', max: '', sale: false });

/** A list with any filter but its place, or an order but the default, is no page of its own for a search engine */
export const filteredNoindex = (f: ListFilters, sort: CatalogSort): boolean => anyFilter(f) || sort !== 'default';

/**
 * The title of the row of related products under a product: its first collection's other pieces, else its category's.
 * Site review fix 4a: «دیگر ‹دسته›‌ها» did not read for a category of several words («دیگر گوشواره آویزها»).
 */
export function relatedTitleOf(item: { category: string; collections: readonly string[] }): string {
  return item.collections[0] ? `دیگر قطعه‌های کالکشن ${item.collections[0]}` : `محصولات دیگر دستهٔ ${item.category}`;
}
