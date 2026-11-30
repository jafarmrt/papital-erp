import { createHmac, randomUUID } from 'node:crypto';
import { ORDER_LINE_QUANTITY_MAX } from '@erp/storefront/storefrontOrderRules';
import { STOREFRONT_SLUG_MAX } from '@erp/storefront/storefrontRules';
import { cookieOf, secure } from './account.server';
import { siteEnv } from './site.server';
import type { SaleEvent } from '../components/SaleEvents';

/**
 * v12 phase 10 (launch pack, «آمار فروش»): «افزودن به سبد» is a plain form posted to `/cart`, which then sends the
 * buyer to the cart. So the statistics event is told only for an add that went in, the cart's answer leaves this short
 * cookie (which product and how many went in) and the cart page that reads it next tells the event and drops the cookie;
 * opening the cart again tells nothing. It carries no price: the cart page takes the price it shows.
 *
 * Path `/` because a page read inside the site comes as `/cart.data`, which a `/cart` path would not reach.
 */
const ADDED_COOKIE = 'sf_added';
const ADDED_MAX_AGE = 120;

export interface CartAdd {
  slug: string;
  quantity: number;
}

export const addedCookie = (add: CartAdd) =>
  `${ADDED_COOKIE}=${encodeURIComponent(`${add.slug}~${add.quantity}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ADDED_MAX_AGE}${secure()}`;

export const clearAddedCookie = () => `${ADDED_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure()}`;

/** The add the cookie names, or null when there is none or it is not one this site makes */
export function addedOf(request: Request): CartAdd | null {
  const value = cookieOf(request, ADDED_COOKIE);
  const at = value.lastIndexOf('~');
  if (at <= 0) return null;
  const slug = value.slice(0, at);
  const quantity = Number(value.slice(at + 1));
  if (slug.length > STOREFRONT_SLUG_MAX || /[|~\u0000-\u001f]/.test(slug)) return null;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > ORDER_LINE_QUANTITY_MAX) return null;
  return { slug, quantity };
}


/** A cart row as the cart page has it, for the add's event */
interface CartRowForSale { slug: string; sku: string; name: string; unit: string; gone: boolean }

/** The add the cookie names, as the event the cart page tells once (by its random key), with the cart's own price */
export function addSale(add: CartAdd | null, rows: CartRowForSale[]): { key: string; event: SaleEvent } | null {
  const row = add && rows.find(r => r.slug === add.slug && !r.gone);
  if (!add || !row) return null;
  return { key: randomUUID(), event: { kind: 'add_to_cart', items: [{ id: row.sku || row.slug, name: row.name, price: row.unit, quantity: add.quantity }] } };
}

/**
 * The purchase's `transaction_id`: an HMAC of the order's number under this server's API key. The same order gives the
 * same id on every phone it is opened on (so GA4 can drop a repeated purchase by it), and nobody without the key can tell the
 * number from it or the id of another number.
 */
export function purchaseIdOf(number: string): string {
  const { apiKey } = siteEnv();
  // without a key anyone could make the id of every number, so no purchase is told (no page loads without one anyway)
  if (!apiKey) return '';
  return createHmac('sha256', apiKey).update(`ga4-purchase:${number}`).digest('hex').slice(0, 32);
}
