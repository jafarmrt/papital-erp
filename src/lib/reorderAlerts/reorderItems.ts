/**
 * صفحه نقطه سفارش: نوع اقلام هشدار و محاسبات خالص صفحه (فیلتر، دسته‌بندی‌ها، جمع ارزش کسری،
 * اقلام مودال سفارش خرید و محصولات پروژه تولید) — همان محاسبات ReorderAlertsPage پیشین.
 */

export interface ReorderItem {
  id: number;
  name: string;
  code: string;
  type: 'product' | 'raw_material';
  unit: string;
  category?: string;
  image?: string;
  thumbnail?: string;
  current_stock: number;
  /** v9.0.404 (TD-843): reserved by sales proformas and finalized projects */
  reserved_qty?: number;
  /** v9.0.404 (TD-843): current_stock − reserved_qty; the alert, the deficit and «بی موجودی» read it */
  free_stock?: number;
  /** v9.0.404 (TD-843): on open purchase documents (draft or proforma); shown only */
  in_transit_qty?: number;
  /** v10.0.255 (TD-1134): unordered quantity on open purchase requisitions; shown only */
  requested_qty?: number;
  reorder_point: number;
  weighted_average_cost: number;
  deficit: number;
  deficit_value: number;
  is_zero_stock: boolean;
  stocks?: Record<string, number>;
  /** v9.0.171 (TD-654): نسخه کالا؛ ویرایش نقطه سفارش آن را همراه کالا می‌فرستد */
  version?: number;
}

/**
 * v12: the body of `PUT /items/:id` from the reorder point window: the fields the server names the item by, its version and
 * the new point; a field left out keeps its value. Before, the whole alert row was sent, and an item without a colour,
 * material or size (null in the row) was refused.
 */
export function reorderPointEditBody(item: ReorderItem, reorderPoint: number) {
  const { name, code, unit, version } = item;
  return { name, code, unit, version, reorder_point: reorderPoint };
}

/** قلم مودال سفارش خرید مواد اولیه (مقدار و قیمت سفارش قابل ویرایش) */
export interface ReorderModalItem {
  id: number;
  name: string;
  code: string;
  unit: string;
  /** v9.0.404 (TD-843): the alert's free stock (stock − reservations) */
  current_stock: number;
  reorder_point: number;
  deficit: number;
  weighted_average_cost: number;
  type: 'product' | 'raw_material';
  orderQty: number;
  unitPrice: number;
  /** v10.0.255 (TD-1134): already on open purchase requisitions */
  requested_qty?: number;
}

/** ردیف محصول پیش‌فرض مودال تعریف پروژه تولید */
export interface ReorderProjectProduct {
  item_id: number;
  item_code: string;
  item_name: string;
  quantity: number;
  unit: string;
}

export type StockStatusFilter = 'all' | 'zero' | 'below_reorder';

/**
 * v9.0.401 (TD-827، یافته B07-11، تصمیم ت۸): هر کالای هشدار یا «بی موجودی» است یا «زیر نقطه سفارش» (موجودی مثبت و حداکثر
 * نقطه سفارش، چون سرور فقط همین‌ها را می‌فرستد) و پالایش وضعیت همین را می‌سنجد. پیش‌تر «زیر آستانه» کالای دارای موجودی را
 * کنار می‌گذاشت و همان کالاهای بی موجودی را نشان می‌داد.
 */
export const STOCK_STATUS_FILTER_LABELS: Record<StockStatusFilter, string> = {
  all: 'همه',
  zero: 'بی موجودی',
  below_reorder: 'زیر نقطه سفارش',
};

/**
 * v9.0.404 (TD-843، تصمیم ت۷ «الف»): موجودی آزاد (موجودی − رزروها) که هشدار با آن سنجیده می‌شود؛ پاسخ پیش از این نسخه
 * فقط موجودی کل دارد
 */
export const freeStockOf = (item: Pick<ReorderItem, 'free_stock' | 'current_stock'>): number =>
  Number(item.free_stock ?? item.current_stock);

export function stockStatusOf(item: Pick<ReorderItem, 'is_zero_stock' | 'current_stock' | 'free_stock'>): Exclude<StockStatusFilter, 'all'> {
  return item.is_zero_stock || !(freeStockOf(item) > 0) ? 'zero' : 'below_reorder';
}

export interface ReorderFilters {
  stockStatusFilter: StockStatusFilter;
  selectedCategory: string;
  search: string;
}

/** پاسخ GET /items/reorder-alerts: فقط آرایه پذیرفته می‌شود (هر پاسخ دیگر = فهرست خالی) */
export function reorderItemsFromResponse(data: unknown): ReorderItem[] {
  return Array.isArray(data) ? (data as ReorderItem[]) : [];
}

export function reorderCategories(items: ReorderItem[]): string[] {
  const set = new Set<string>();
  const safeItems = Array.isArray(items) ? items : [];
  safeItems.forEach(it => {
    if (it.category) set.add(it.category);
  });
  return Array.from(set);
}

export function filterReorderItems(items: ReorderItem[], { stockStatusFilter, selectedCategory, search }: ReorderFilters): ReorderItem[] {
  const safeItems = Array.isArray(items) ? items : [];
  return safeItems.filter(it => {
    // Stock status filter
    if (stockStatusFilter !== 'all' && stockStatusOf(it) !== stockStatusFilter) return false;

    // Category filter
    if (selectedCategory !== 'all' && it.category !== selectedCategory) return false;

    // Search
    if (search.trim()) {
      const query = search.trim().toLowerCase();
      const matchName = it.name.toLowerCase().includes(query);
      const matchCode = it.code.toLowerCase().includes(query);
      const matchCat = (it.category || '').toLowerCase().includes(query);
      if (!matchName && !matchCode && !matchCat) return false;
    }

    return true;
  });
}

export function sumDeficitValue(items: ReorderItem[]): number {
  return items.reduce((sum, i) => sum + i.deficit_value, 0);
}

export function toPurchaseModalItem(item: ReorderItem): ReorderModalItem {
  return {
    id: item.id,
    name: item.name,
    code: item.code,
    unit: item.unit,
    current_stock: freeStockOf(item),
    reorder_point: item.reorder_point,
    deficit: item.deficit,
    weighted_average_cost: item.weighted_average_cost,
    type: item.type,
    orderQty: item.deficit,
    unitPrice: item.weighted_average_cost,
    requested_qty: item.requested_qty ?? 0,
  };
}

export function toProjectProduct(item: ReorderItem): ReorderProjectProduct {
  return {
    item_id: item.id,
    item_code: item.code,
    item_name: item.name,
    quantity: item.deficit,
    unit: item.unit || 'عدد'
  };
}

/** درصد پر شدن نوار موجودی نسبت به نقطه سفارش */
export function stockPercentOf(item: ReorderItem): number {
  return item.reorder_point > 0
    ? Math.max(0, Math.min(100, Math.round((freeStockOf(item) / item.reorder_point) * 100)))
    : 0;
}
