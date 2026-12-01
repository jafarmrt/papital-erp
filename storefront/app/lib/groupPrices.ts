import type { StorefrontProductCard } from '@erp/storefront/storefrontContracts';
import { saleEndOf, wasPriceOf } from './compareAt';

/**
 * v12 phase 11d (start plan §8.6): the prices of a signed-in buyer's group on every card and product page. The ERP sends
 * them (`GET /account/prices`) with the group's Persian title; the site checks each again and draws nothing it would not
 * trust: a price that is not whole rials is no price, and a struck price, «٪» or last day is kept only as `wasPriceOf`
 * and `saleEndOf` keep them for any card. A group's buyer never sees the retail «قیمت پیش از تخفیف» or a retail sale:
 * their base price is the group's.
 */
export interface GroupPrice {
  price: string;
  compareAtPrice: string | null;
  discountPercent: number | null;
  saleEndsOn: string | null;
}

export interface GroupPrices {
  group: string;
  title: string;
  prices: ReadonlyMap<string, GroupPrice>;
}

const WHOLE = /^[1-9]\d{0,19}$/;
const TITLE_MAX = 120;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The ERP's answer as the site trusts it; null for no group. A row whose price is not whole rials is left out, so its
 * product is one the group does not buy on the site (the ERP never sends one; the cart and the order are priced by the
 * ERP again in any case)
 */
export function groupPricesOf(answer: unknown): GroupPrices | null {
  if (!isRecord(answer) || typeof answer.group !== 'string' || !answer.group || !Array.isArray(answer.prices)) return null;
  const prices = new Map<string, GroupPrice>();
  for (const row of answer.prices) {
    if (!isRecord(row) || typeof row.slug !== 'string' || typeof row.price !== 'string' || !WHOLE.test(row.price)) continue;
    const card = { retailPrice: row.price, compareAtPrice: row.compareAtPrice, discountPercent: row.discountPercent, saleEndsOn: row.saleEndsOn };
    const was = wasPriceOf(card);
    prices.set(row.slug, {
      price: row.price, compareAtPrice: was?.compareAtPrice ?? null, discountPercent: was?.discountPercent ?? null, saleEndsOn: saleEndOf(card),
    });
  }
  const title = typeof answer.title === 'string' ? answer.title.trim().slice(0, TITLE_MAX) : '';
  return { group: answer.group, title, prices };
}

/** «قیمت همکاران عمده»: what a group's price is called beside it */
export const groupPriceLabel = (title: string) => (title ? `قیمت ${title}` : 'قیمت گروه شما');

export type GroupPriced = { groupLabel?: string; notForGroup?: boolean };
type Priced = Pick<StorefrontProductCard, 'slug' | 'retailPrice'> & { compareAtPrice?: string | null; discountPercent?: number | null; saleEndsOn?: string | null };

/**
 * A card or product as the group's buyer sees it: the group's price (with its own sale) and the group's name, or, for a
 * product the group does not buy, «در خرید عمدهٔ شما نیست» beside the shop's price, with no struck price or «٪»
 */
export function groupPriced<T extends Priced>(item: T, buyer: GroupPrices | null): T & GroupPriced {
  if (!buyer) return item;
  const own = buyer.prices.get(item.slug);
  if (!own) return { ...item, compareAtPrice: null, discountPercent: null, saleEndsOn: null, notForGroup: true };
  return {
    ...item, retailPrice: own.price, compareAtPrice: own.compareAtPrice, discountPercent: own.discountPercent, saleEndsOn: own.saleEndsOn,
    groupLabel: groupPriceLabel(buyer.title),
  };
}

export function groupPricedList<T extends Priced>(items: readonly T[], buyer: GroupPrices | null): Array<T & GroupPriced> {
  return buyer ? items.map(item => groupPriced(item, buyer)) : [...items];
}

const productsOf = (section: object): unknown => ('products' in section ? section.products : undefined);
/** site design piece 13: the spots of «خرید از روی عکس», each with the card of its product */
const spotsOf = (section: object): unknown => ('spots' in section ? section.spots : undefined);
const isSpot = (spot: unknown): spot is { product: Priced } => typeof spot === 'object' && spot !== null && 'product' in spot && typeof spot.product === 'object' && spot.product !== null;

/** Whether any section of a page or the home page shows product cards (a products row, a collection's opening, the spots of a photo) */
export const showsProducts = (sections: ReadonlyArray<object>) => sections.some(section => Array.isArray(productsOf(section)) || Array.isArray(spotsOf(section)));

/** The sections of a builder page («صفحه‌های سایت») or the home page, with every product card as the group's buyer sees it */
export function groupPricedSections<S extends object>(sections: readonly S[], buyer: GroupPrices | null): S[] {
  if (!buyer) return [...sections];
  return sections.map((section) => {
    const products = productsOf(section);
    if (Array.isArray(products)) return { ...section, products: groupPricedList(products as Priced[], buyer) };
    const spots = spotsOf(section);
    return Array.isArray(spots) ? { ...section, spots: spots.map(spot => (isSpot(spot) ? { ...spot, product: groupPriced(spot.product, buyer) } : spot)) } : section;
  });
}

export function groupPricedPage<P extends { sections: readonly object[] }>(page: P, buyer: GroupPrices | null): P {
  return buyer ? { ...page, sections: groupPricedSections(page.sections, buyer) } : page;
}
