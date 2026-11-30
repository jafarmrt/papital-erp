import { useEffect, useRef } from 'react';
import type { BuyerOrder } from '@erp/storefront/storefrontOrderContracts';

/**
 * v12 phase 10 (launch pack, start plan §7.4 «آمار فروش»; owner's decision: Google Analytics for now, Matomo later):
 * three sale events told to GA4, «افزودن به سبد» (`add_to_cart`), «آغاز تسویه» (`begin_checkout`) and «خرید»
 * (`purchase`, the order placed). Each carries only the products (code, name, price, count) and the sums: never a name,
 * phone, email or address, and never the order's number: not in the event, not in the page it is told from
 * (`eventPage`), and the purchase's `transaction_id` cannot be turned back into it.
 *
 * The events go only where GA4's own setup script ran (`AnalyticsScripts`): it alone defines `window.gtag`, so on a
 * preview, a test address, a site with Matomo or a site with no statistics service nothing is sent. Matomo takes no sale
 * events yet (`deploy/storefront/ANALYTICS_SETUP_FA.md`).
 */
export interface SaleItem {
  /** the product's code (its slug when it has none) */
  id: string;
  name: string;
  /** the unit price in rial, as the API's whole-number text; '' = not known here */
  price: string;
  quantity: number;
}

export type SaleEvent =
  | { kind: 'add_to_cart'; items: SaleItem[] }
  | { kind: 'begin_checkout'; items: SaleItem[] }
  /** `value`: the items after the discount, `shipping`: its cost ('' = paid on delivery), both rial text */
  | { kind: 'purchase'; transactionId: string; items: SaleItem[]; value: string; shipping: string };

declare global {
  interface Window { gtag?: unknown }
}

/**
 * GA4's currency list has no Iranian rial (its «Currency reference», checked 2026-11-30), so the amounts go in toman
 * under the dollar's code: with the GA property's own currency left at the US dollar GA converts nothing, and every
 * «$» in its reports reads as toman (`deploy/storefront/ANALYTICS_SETUP_FA.md`).
 */
export const GA4_CURRENCY = 'USD';

/** A rial amount as the toman GA4 is told (a number; a sum of this shop is far inside what a number holds exactly) */
const amount = (rial: string): number | undefined => (/^\d{1,15}$/.test(rial) ? Number(rial) / 10 : undefined);

const gaItem = (item: SaleItem) => {
  const price = amount(item.price);
  return { item_id: item.id, item_name: item.name, quantity: item.quantity, ...(price === undefined ? {} : { price }) };
};

/** The sum of the items' prices, when every item has one (summed in rial, so no toman fraction adds up wrong) */
function itemsValue(items: SaleItem[]): number | undefined {
  if (!items.every(i => /^\d{1,15}$/.test(i.price))) return undefined;
  return amount(items.reduce((sum, i) => sum + BigInt(i.price) * BigInt(i.quantity), 0n).toString());
}

/** The GA4 event name and its parameters (GA4's recommended e-commerce events, amounts in toman) */
export function ga4SaleEvent(event: SaleEvent): [string, Record<string, unknown>] {
  const items = event.items.map(gaItem);
  if (event.kind === 'purchase') {
    const shipping = amount(event.shipping);
    return ['purchase', {
      transaction_id: event.transactionId, currency: GA4_CURRENCY, value: amount(event.value) ?? 0, items,
      ...(shipping === undefined ? {} : { shipping }),
    }];
  }
  const value = itemsValue(event.items);
  return [event.kind, { currency: GA4_CURRENCY, items, ...(value === undefined ? {} : { value }) }];
}

/**
 * An address as an event tells it: never the part after «#» (on «تعیین رمز» it is the link's one-time key), an order's
 * page only as `/orders` and «پیگیری سفارش» without its query (both hold the order's number). Paths are matched without
 * regard to case, as the routes are. '' for what is not an address.
 */
export function reportedPage(address: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return '';
  }
  if (TRACK_PAGE.test(url.pathname)) return `${url.origin}/orders/track`;
  if (ORDER_PAGE.test(url.pathname)) return `${url.origin}/orders`;
  return `${url.origin}${url.pathname}${url.search}`;
}

const TRACK_PAGE = /^\/orders\/track\/?$/i;
const ORDER_PAGE = /^\/orders\/[^/]+/i;
const isOrderPage = (address: string) => {
  try {
    const { pathname } = new URL(address);
    return ORDER_PAGE.test(pathname) && !TRACK_PAGE.test(pathname);
  } catch {
    return false;
  }
};

/**
 * The page fields of an event. gtag adds the page's address, title and referrer to every event, and an order's page
 * has the order's number in its address and title (`/orders/<number>`, «سفارش <number>»), so they are told as
 * `reportedPage` gives them, and an order's page by the title «سفارش» alone.
 */
export function eventPage(address: string, title: string, referrer: string): { page_location: string; page_title: string; page_referrer: string } {
  return { page_location: reportedPage(address), page_title: isOrderPage(address) ? 'سفارش' : title, page_referrer: referrer ? reportedPage(referrer) : '' };
}

/** Tells GA4 of the event from `page`; false when GA4's setup script did not run here (no `gtag`) */
export function sendSaleEvent(gtag: unknown, event: SaleEvent, page: ReturnType<typeof eventPage>): boolean {
  if (typeof gtag !== 'function') return false;
  const [name, params] = ga4SaleEvent(event);
  (gtag as (...args: unknown[]) => void)('event', name, { ...params, ...page });
  return true;
}

/**
 * The events already told in this document, by key. It is kept outside the components because a page is drawn anew when
 * its data is read again (after every form on it), and an event must not be told twice for that.
 */
const told = new Set<string>();

type KeptStore = Pick<Storage, 'getItem' | 'setItem'>;

const KEPT = 'sf_sale_events';
const KEPT_MAX = 30;

function keptKeys(store: KeptStore | null): string[] {
  try {
    const value: unknown = JSON.parse(store?.getItem(KEPT) ?? '[]');
    return Array.isArray(value) ? value.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

function keep(store: KeptStore | null, key: string) {
  try {
    store?.setItem(KEPT, JSON.stringify([...keptKeys(store).filter(k => k !== key), key].slice(-KEPT_MAX)));
  } catch {
    // a browser that keeps nothing (storage off or full) may tell the same order again if its page is opened again
  }
}

/**
 * Tells GA4 of `event` once for `key` in this document; with `remember`, also once for `key` in this browser (the key is
 * kept in its own storage, never sent), for an event that must not come again when the same page is opened again (the
 * order placed). True when it was told now.
 */
export function tellOnce(
  event: SaleEvent, key: string, remember: boolean, gtag: unknown, store: KeptStore | null, page: ReturnType<typeof eventPage>,
): boolean {
  if (!key || told.has(key) || (remember && keptKeys(store).includes(key))) return false;
  if (!sendSaleEvent(gtag, event, page)) return false;
  told.add(key);
  if (remember) keep(store, key);
  return true;
}

function browserStore(): KeptStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** `tellOnce` in an effect, so never on the server; a page drawn again with the same key tells nothing */
export function useSaleEvent(event: SaleEvent | null, key: string, remember = false) {
  const latest = useRef(event);
  useEffect(() => {
    latest.current = event;
  });
  useEffect(() => {
    if (latest.current) tellOnce(latest.current, key, remember, window.gtag, browserStore(), eventPage(window.location.href, document.title, document.referrer));
  }, [key, remember]);
}

/** A random key, for a page's one visit */
export const randomKey = (): string =>
  (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);

/**
 * The purchase event of an order just placed: its lines and sums only (`value` is the items after the discount).
 * v12 phase 11b: an item's price is the unit price it was paid at, after its line's sale and code share (GA4's own rule
 * for a discounted item), rounded down to a whole rial; the order page's lines carry the unit before them.
 * `transactionId` is the one the order page's loader made from the order's number with this server's key
 * (`purchaseIdOf`): the same for the same order wherever it is opened, so GA4 drops a repeat, and no way back to the number.
 */
const paidUnit = (line: { unitPrice: string; lineAmount: string; quantity: number }): string =>
  (/^\d+$/.test(line.lineAmount) && Number.isInteger(line.quantity) && line.quantity > 0 ? (BigInt(line.lineAmount) / BigInt(line.quantity)).toString() : line.unitPrice);

export function purchaseEvent(order: Pick<BuyerOrder, 'lines' | 'itemsAmount' | 'discount' | 'shipping'>, transactionId: string): SaleEvent {
  const items = order.lines.map(l => ({ id: l.sku || l.slug, name: l.name, price: paidUnit(l), quantity: l.quantity }));
  const discount = order.discount?.amount ?? '0';
  const value = /^\d+$/.test(order.itemsAmount) && /^\d+$/.test(discount) ? (BigInt(order.itemsAmount) - BigInt(discount)).toString() : '';
  return { kind: 'purchase', transactionId, items, value, shipping: order.shipping.kind === 'cost' ? order.shipping.amount : '' };
}
