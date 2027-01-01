/**
 * v10.0.218 (OBS-R1-74): مرتب‌سازی فهرست کالا در سرور. پیش‌تر صفحه فقط ردیف‌های صفحه جاری را مرتب می‌کرد؛ اکنون ستون و جهت
 * به `GET /items` فرستاده می‌شود و پایگاه‌داده همه کالاهای پالایش را مرتب می‌کند. کلیدی بیرون از این فهرست نادیده گرفته
 * می‌شود و ترتیب پیش‌فرض (تازه‌ترین کالا) می‌ماند. این فایل مشترک سرور و صفحه کالاهاست.
 */
export const ITEM_LIST_SORT_KEYS = ['category', 'code', 'name', 'reorder_point', 'weighted_average_cost', 'current_stock'] as const;
export type ItemListSortKey = typeof ITEM_LIST_SORT_KEYS[number];
export type SortDirection = 'asc' | 'desc';

export interface ItemListSort {
  key: ItemListSortKey;
  direction: SortDirection;
}

export function parseItemListSort(key: unknown, direction: unknown): ItemListSort | null {
  if (typeof key !== 'string' || !(ITEM_LIST_SORT_KEYS as readonly string[]).includes(key)) return null;
  return { key: key as ItemListSortKey, direction: direction === 'desc' ? 'desc' : 'asc' };
}

/**
 * v12: the stock filter of the item list: items with stock, without any, or at their reorder point or under it (the ones
 * `ItemListStats.lowStock` counts). A word outside this list filters nothing.
 */
export const ITEM_STOCK_FILTERS = ['in_stock', 'out_of_stock', 'low_stock'] as const;
export type ItemStockFilter = typeof ITEM_STOCK_FILTERS[number];

export const ITEM_STOCK_FILTER_LABELS: Record<ItemStockFilter, string> = {
  in_stock: 'موجود',
  out_of_stock: 'ناموجود',
  low_stock: 'زیر نقطه سفارش',
};

/** What narrows the item list beside its search; an empty category is every one */
export interface ItemListFilter {
  category: string;
  stock?: ItemStockFilter;
}

export const NO_ITEM_LIST_FILTER: ItemListFilter = { category: '' };

export function parseItemStockFilter(value: unknown): ItemStockFilter | undefined {
  return ITEM_STOCK_FILTERS.find(f => f === value);
}

/** آمار فهرست کالا که سرور روی همه کالاهای پالایش (نه فقط صفحه) می‌شمارد */
export interface ItemListStats {
  /** کالاهای دارای نقطه سفارش که موجودی‌شان به آن رسیده یا کمتر است */
  lowStock: number;
}
