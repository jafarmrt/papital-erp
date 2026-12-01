import { createHash } from 'node:crypto';
import type { StorefrontWishlistSaved } from '@erp/storefront/storefrontWishlistContracts';
import { accountCall, cookieOf, secure, sessionOf, type ApiAnswer } from './account.server';
import { publicSettings } from './api.server';

/**
 * v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌ها» on this server.
 *
 * - The hearts, «علاقه‌مندی‌های من» and «اخیراً دیده‌اید» are there only while the shop's switch is on, and the first
 *   two (an account's own) only while the site takes orders, as every account page (`wishlistOn`).
 * - A guest's heart keeps the product in a cookie of its own for ten minutes (`sf_wish`, `__Host-sf_wish` on https; httpOnly, set only by a form of
 *   this site), and the sign-in leads to «علاقه‌مندی‌های من», which adds it once the buyer is signed in.
 * - Which products a buyer keeps (for the hearts) is kept a minute in this process, by a hash of the session (never the
 *   session itself); a change made through this server replaces it at once.
 */
export async function wishlistOn(): Promise<{ hearts: boolean; recent: boolean }> {
  const settings = await publicSettings();
  return { hearts: settings.wishlist === true && settings.ordering === true, recent: settings.wishlist === true };
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isProductSlug = (value: unknown): value is string => typeof value === 'string' && value.length <= 120 && SLUG.test(value);

// on the live https site the cookie's name starts `__Host-`: only this very site can set it (no other site under the
// same domain, no plain-http answer), so nothing but this site's own heart puts a product in waiting
const PENDING_MAX_AGE = 600;
const pendingCookie = () => (secure() ? '__Host-sf_wish' : 'sf_wish');
export const pendingWishOf = (request: Request): string => {
  const slug = cookieOf(request, pendingCookie());
  return isProductSlug(slug) ? slug : '';
};
export const pendingWishCookie = (slug: string) => `${pendingCookie()}=${slug}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${PENDING_MAX_AGE}${secure()}`;
export const clearPendingWishCookie = () => `${pendingCookie()}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure()}`;

const KEPT_MS = 60_000;
const KEPT_MAX = 500;
const kept = new Map<string, { at: number; slugs: string[] }>();
const keyOf = (request: Request) => createHash('sha256').update(sessionOf(request)).digest('hex');

function keep(request: Request, slugs: string[]): void {
  const key = keyOf(request);
  kept.delete(key);
  if (kept.size >= KEPT_MAX) kept.delete(kept.keys().next().value as string);
  kept.set(key, { at: Date.now(), slugs });
}

const slugsOf = (answer: ApiAnswer<StorefrontWishlistSaved>): string[] => (answer.data?.slugs ?? []).filter(isProductSlug);

/** The signed-in buyer's kept products; [] for a guest, a session that ended or an ERP that could not answer */
export async function savedSlugs(request: Request): Promise<string[]> {
  if (!sessionOf(request)) return [];
  const hit = kept.get(keyOf(request));
  if (hit && Date.now() - hit.at < KEPT_MS) return hit.slugs;
  const answer = await accountCall<StorefrontWishlistSaved>(request, 'GET', '/account/wishlist/saved');
  const slugs = slugsOf(answer);
  if (answer.status === 200) keep(request, slugs);
  return slugs;
}

/** Keeps or drops one product; the answer's list replaces the one kept here */
export async function changeWish(request: Request, slug: string, keepIt: boolean): Promise<ApiAnswer<StorefrontWishlistSaved>> {
  const answer = await accountCall<StorefrontWishlistSaved>(request, keepIt ? 'POST' : 'DELETE', `/account/wishlist/${slug}`, keepIt ? {} : undefined);
  if (answer.status === 200) keep(request, slugsOf(answer));
  else kept.delete(keyOf(request));
  return answer;
}
