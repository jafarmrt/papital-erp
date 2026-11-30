import { discountPercentOf } from './storefrontCompareAt.js';

/**
 * v12 phase 11a (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.2 and §8.3): the rules of «حراج‌ها», the timed sales of the
 * site, shared by the server and the ERP screen. A sale takes a whole percent off the base price of the items in its
 * scope (chosen items, a category, a collection or every item on the site), from its first Tehran day to the end of its
 * last; it reaches guests and retail accounts, and the buyer groups chosen on it. It is rebuilt from its known fields on
 * every save and starts off.
 *
 * The price: the base price less the percent, rounded down to a whole toman (10 rials), so a buyer never pays more than
 * the percent promised; a sale that would leave nothing (or nothing off) does not apply. Of several sales on one item the
 * one that gives the lower price applies (on a tie, the older sale, the smaller id).
 */
export const SALE_SCOPES = ['items', 'category', 'collection', 'all'] as const;
export type SaleScope = typeof SALE_SCOPES[number];
export const SALE_SCOPE_TITLES: Readonly<Record<SaleScope, string>> = {
  items: 'کالاهای برگزیده', category: 'یک دسته', collection: 'یک کالکشن', all: 'همهٔ کالاهای سایت',
};
export const isSaleScope = (value: unknown): value is SaleScope => SALE_SCOPES.includes(value as SaleScope);

export const SALE_PERCENT_MIN = 1;
export const SALE_PERCENT_MAX = 90;
export const SALE_TITLE_MAX = 120;
export const SALE_NAME_MAX = 120;
export const SALE_ITEMS_MAX = 200;
export const SALE_GROUPS_MAX = 100;
/** sales are few; a cap keeps the list (and every price read) whole */
export const SALES_MAX = 200;
/** the sale price is rounded down to a whole toman */
export const SALE_ROUND_RIALS = 10n;

export interface SaleValues {
  /** what the colleague and a special page call it */
  title: string;
  /** whole percent off, 1 to 90 */
  percent: number;
  scope: SaleScope;
  /** the chosen items (scope `items`), once each in the order chosen; [] for any other scope */
  itemIds: number[];
  /** the category (scope `category`); '' for any other scope */
  category: string;
  /** the collection (scope `collection`); '' for any other scope */
  collection: string;
  /** buyer groups whose buyers get the sale too, ascending; [] = guests and retail accounts only */
  groupIds: number[];
  /** the first day, a Tehran calendar day `YYYY-MM-DD` */
  startsOn: string;
  /** the last day (to the end of that Tehran day) */
  endsOn: string;
  isActive: boolean;
}

export interface SaleProblem {
  field: keyof SaleValues;
  message: string;
  code: string;
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const isSaleDay = (day: string): boolean => DAY_PATTERN.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`))
  && new Date(Date.parse(`${day}T00:00:00Z`)).toISOString().slice(0, 10) === day;
const faNumber = (n: number) => n.toLocaleString('fa-IR');
// a control character, and the characters that turn the direction of a line over (as every rule file of the site)
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

const uniqueIds = (list: unknown): number[] => {
  const out: number[] = [];
  for (const id of Array.isArray(list) ? list : []) if (!out.includes(Number(id))) out.push(Number(id));
  return out;
};

/** The sale as it is kept: texts trimmed, only the fields of its scope, items once each, groups once each and ascending */
export function normalizedSale(input: SaleValues): SaleValues {
  const scope = isSaleScope(input.scope) ? input.scope : 'items';
  return {
    title: String(input.title ?? '').trim(),
    percent: Number(input.percent),
    scope,
    itemIds: scope === 'items' ? uniqueIds(input.itemIds) : [],
    category: scope === 'category' ? String(input.category ?? '').trim() : '',
    collection: scope === 'collection' ? String(input.collection ?? '').trim() : '',
    groupIds: uniqueIds(input.groupIds).sort((a, b) => a - b),
    startsOn: String(input.startsOn ?? '').trim(),
    endsOn: String(input.endsOn ?? '').trim(),
    isActive: Boolean(input.isActive),
  };
}

/** The first reason a (normalized) sale cannot be saved; null when it can (its items, groups and names are checked next) */
export function saleProblem(v: SaleValues): SaleProblem | null {
  const problem = (field: keyof SaleValues, message: string, code: string): SaleProblem => ({ field, message, code });
  if (!v.title) return problem('title', 'نام حراج لازم است.', 'STOREFRONT_SALE_TITLE_INVALID');
  if (v.title.length > SALE_TITLE_MAX || UNSAFE.test(v.title)) {
    return problem('title', `نام حراج یک خط و حداکثر ${faNumber(SALE_TITLE_MAX)} نویسه است.`, 'STOREFRONT_SALE_TITLE_INVALID');
  }
  if (!Number.isInteger(v.percent) || v.percent < SALE_PERCENT_MIN || v.percent > SALE_PERCENT_MAX) {
    return problem('percent', `درصد حراج باید عدد درست ${faNumber(SALE_PERCENT_MIN)} تا ${faNumber(SALE_PERCENT_MAX)} باشد.`, 'STOREFRONT_SALE_PERCENT_INVALID');
  }
  if (v.scope === 'items') {
    if (v.itemIds.length === 0) return problem('itemIds', 'دست‌کم یک کالا برای این حراج انتخاب کنید.', 'STOREFRONT_SALE_ITEMS_REQUIRED');
    if (v.itemIds.length > SALE_ITEMS_MAX) return problem('itemIds', `یک حراج حداکثر ${faNumber(SALE_ITEMS_MAX)} کالای برگزیده دارد.`, 'STOREFRONT_SALE_ITEMS_TOO_MANY');
    if (v.itemIds.some(id => !Number.isInteger(id) || id < 1)) return problem('itemIds', 'کالای انتخاب‌شده شناخته نیست.', 'STOREFRONT_SALE_ITEMS_REQUIRED');
  }
  if (v.scope === 'category' && (!v.category || v.category.length > SALE_NAME_MAX)) {
    return problem('category', 'دستهٔ این حراج را انتخاب کنید.', 'STOREFRONT_SALE_CATEGORY_REQUIRED');
  }
  if (v.scope === 'collection' && (!v.collection || v.collection.length > SALE_NAME_MAX)) {
    return problem('collection', 'کالکشن این حراج را انتخاب کنید.', 'STOREFRONT_SALE_COLLECTION_REQUIRED');
  }
  if (v.groupIds.length > SALE_GROUPS_MAX || v.groupIds.some(id => !Number.isInteger(id) || id < 1)) {
    return problem('groupIds', 'گروه خریدار انتخاب‌شده شناخته نیست.', 'STOREFRONT_SALE_GROUP_INVALID');
  }
  if (!isSaleDay(v.startsOn)) return problem('startsOn', 'روز آغاز حراج را انتخاب کنید.', 'STOREFRONT_SALE_DATE_INVALID');
  // a sale with no end is a price of its own: that is «قیمت پیش از تخفیف» on the item
  if (!isSaleDay(v.endsOn)) return problem('endsOn', 'روز پایان حراج را انتخاب کنید؛ تخفیف بی‌پایان را با «قیمت پیش از تخفیف» کالا بگذارید.', 'STOREFRONT_SALE_DATE_INVALID');
  if (v.endsOn < v.startsOn) return problem('endsOn', 'روز پایان نباید پیش از روز آغاز باشد.', 'STOREFRONT_SALE_DATE_INVALID');
  return null;
}

export const SALE_STATUSES = ['off', 'scheduled', 'live', 'ended'] as const;
export type SaleStatus = typeof SALE_STATUSES[number];
export const SALE_STATUS_TITLES: Readonly<Record<SaleStatus, string>> = {
  off: 'خاموش', scheduled: 'در انتظار روز آغاز', live: 'در جریان', ended: 'پایان‌یافته',
};

/** Where a sale stands on a Tehran day (`YYYY-MM-DD`): it lowers prices only while «live» */
export function saleStatus(sale: { isActive: boolean; startsOn: string; endsOn: string }, today: string): SaleStatus {
  if (!sale.isActive) return 'off';
  if (today < sale.startsOn) return 'scheduled';
  if (today > sale.endsOn) return 'ended';
  return 'live';
}

/** The price after a sale's percent, whole rials rounded down to a whole toman; null when nothing would be left or taken off */
export function salePriceOf(basePrice: string, percent: number): string | null {
  if (!/^[1-9]\d{0,19}$/.test(basePrice) || !Number.isInteger(percent) || percent < SALE_PERCENT_MIN || percent > SALE_PERCENT_MAX) return null;
  const base = BigInt(basePrice);
  const exact = (base * BigInt(100 - percent)) / 100n;
  const price = exact - (exact % SALE_ROUND_RIALS);
  return price > 0n && price < base ? price.toString() : null;
}

/** What a sale needs of an item to know whether it covers it */
export interface SaleItem {
  itemId: number;
  category: string;
  collections: readonly string[];
}

/** A live sale as pricing reads it */
export interface LiveSale {
  id: number;
  percent: number;
  scope: SaleScope;
  itemIds: readonly number[];
  category: string;
  collection: string;
  groupIds: readonly number[];
  endsOn: string;
}

export function saleCovers(sale: Pick<LiveSale, 'scope' | 'itemIds' | 'category' | 'collection'>, item: SaleItem): boolean {
  if (sale.scope === 'all') return true;
  if (sale.scope === 'items') return sale.itemIds.includes(item.itemId);
  if (sale.scope === 'category') return sale.category !== '' && item.category === sale.category;
  return sale.collection !== '' && item.collections.includes(sale.collection);
}

/** The sale an item gets: its price, the price it is struck from, the «٪» and the last day */
export interface SalePrice {
  saleId: number;
  price: string;
  basePrice: string;
  percent: number;
  endsOn: string;
}

/**
 * The sale an item gets at a base price, for a buyer of `groupId` (null = a guest or a retail account), among the sales
 * live today: the one with the lower price (a tie goes to the smaller id); null when none applies. The «٪» shown is the
 * one the rounded price really gives (`discountPercentOf`, §8.3 item 3): since the price is rounded down it is never less
 * than the sale's own, and on a small price it may be more.
 */
export function bestSaleOf(sales: readonly LiveSale[], item: SaleItem, basePrice: string, groupId: number | null): SalePrice | null {
  let best: SalePrice | null = null;
  for (const sale of sales) {
    if (groupId !== null && !sale.groupIds.includes(groupId)) continue;
    if (!saleCovers(sale, item)) continue;
    const price = salePriceOf(basePrice, sale.percent);
    if (price === null) continue;
    if (best === null || BigInt(price) < BigInt(best.price) || (price === best.price && sale.id < best.saleId)) {
      best = { saleId: sale.id, price, basePrice, percent: discountPercentOf(basePrice, price) ?? sale.percent, endsOn: sale.endsOn };
    }
  }
  return best;
}
