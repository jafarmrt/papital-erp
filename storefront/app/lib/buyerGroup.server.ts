import { createHash } from 'node:crypto';
import type { StorefrontGroupPrices } from '@erp/storefront/storefrontBuyerContracts';
import { accountCall, sessionOf } from './account.server';
import { publicSettings } from './api.server';
import { groupPricesOf, type GroupPrices } from './groupPrices';

/**
 * v12 phase 10 (launch pack): the buyer group of the signed-in buyer and the products it prices, for the product page's
 * count (`lineLimit`). The ERP builds the group's whole price list for each ask, so a session's answer is kept a minute
 * in this process (by a hash of the session, never the session itself): a buyer opening one product after another asks
 * once. A guest, a buyer of no group (the ERP answers 403) and a session that ended (401) are «no group». Any other
 * answer (too many asks, an ERP that could not answer) is no group now and is asked again next time. The cart reads the prices
 * themselves fresh, as before.
 *
 * v12 phase 11d (start plan §8.6): the same answer prices every card and product page for the group's buyer
 * (`groupPrices.ts`), with the group's title; a page drawn with them is sent `private, no-store` (`GROUP_PAGE_HEADERS`).
 */
export interface BuyerGroup extends GroupPrices {
  /** the products the group may buy at its price */
  slugs: ReadonlySet<string>;
}

const NONE: BuyerGroup = { group: '', title: '', prices: new Map(), slugs: new Set() };
const KEPT_MS = 60_000;
const KEPT_MAX = 500;
const kept = new Map<string, { at: number; value: BuyerGroup }>();

export async function buyerGroup(request: Request): Promise<BuyerGroup> {
  const session = sessionOf(request);
  if (!session) return NONE;
  const key = createHash('sha256').update(session).digest('hex');
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < KEPT_MS) return hit.value;
  const answer = await accountCall<StorefrontGroupPrices>(request, 'GET', '/account/prices');
  const prices = groupPricesOf(answer.data);
  const value: BuyerGroup = prices ? { ...prices, slugs: new Set(prices.prices.keys()) } : NONE;
  // only a clear answer is kept: a group (200), a buyer of none (403) or a session that ended (401); a refusal for too many
  // asks (429) or an ERP that could not answer is asked again next time
  if ([200, 401, 403].includes(answer.status)) {
    kept.delete(key);
    if (kept.size >= KEPT_MAX) kept.delete(kept.keys().next().value as string);
    kept.set(key, { at: Date.now(), value });
  }
  return value;
}

/**
 * v12 phase 11d: the group whose prices a page shows, only while the site takes orders and a buyer is signed in (a guest
 * is never asked); null for none. The settings are kept a minute, so the check costs no ask of the ERP.
 */
export async function pricingGroup(request: Request): Promise<BuyerGroup | null> {
  if (!sessionOf(request)) return null;
  const settings = await publicSettings();
  if (!settings.ordering) return null;
  const buyer = await buyerGroup(request);
  return buyer.group ? buyer : null;
}

/** A page drawn with a group's prices is the buyer's own: never kept by a browser or anything between (§8.6) */
export const GROUP_PAGE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

/** The route's `headers`: what the loader asked for (a group's page), else what the route sends to everyone */
export function pageHeaders(loaderHeaders: Headers, otherwise: Record<string, string> = {}): Record<string, string> {
  const control = loaderHeaders.get('Cache-Control');
  return control ? { ...otherwise, 'Cache-Control': control } : otherwise;
}
