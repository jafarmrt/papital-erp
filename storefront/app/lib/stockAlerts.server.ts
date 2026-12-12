import {
  STOCK_ALERT_ASKED_AT_MAX, STOCK_ALERT_ASKED_AT_PATTERN, type StockAlertChannel, type StorefrontStockAlertWaiting,
} from '@erp/storefront/storefrontStockAlertContracts';
import { accountCall, cookieOf, secure, sessionOf, type ApiAnswer } from './account.server';
import { publicSettings } from './api.server';
import { clearPendingWishCookie, isProductSlug } from './wishlist.server';

/**
 * v12 phase 12d (start plan V12_SITE_NEXT_START_PLAN.md §9.5): «موجود شد خبرم کن» on this server.
 *
 * - The button and «منتظر موجود شدن» are there only while the shop's switch is on and the site takes orders, as every
 *   account page (`stockAlertsOn`).
 * - A guest's button keeps the product in a cookie of its own for ten minutes (`sf_alert`, `__Host-sf_alert` on https;
 *   httpOnly, set only by a form of this site), and the sign-in leads to «منتظر موجود شدن», which asks for it once the
 *   buyer is signed in. A sign-in headed elsewhere drops it (`dropPendingChoices`).
 */
export async function stockAlertsOn(): Promise<boolean> {
  const settings = await publicSettings();
  return settings.stockAlerts === true && settings.ordering === true;
}

/**
 * Site review fix 2: whether a buyer with no proven phone or email can prove one now (false in «ورود و خرید بدون کد
 * تأیید», when no code is sent). An older ERP does not say, and is read as yes, as before.
 */
export const alertsReachable = (settings: { stockAlertsReachable?: boolean }): boolean => settings.stockAlertsReachable !== false;

const PENDING_MAX_AGE = 600;
const pendingCookie = () => (secure() ? '__Host-sf_alert' : 'sf_alert');
export const pendingAlertOf = (request: Request): string => {
  const slug = cookieOf(request, pendingCookie());
  return isProductSlug(slug) ? slug : '';
};
export const pendingAlertCookie = (slug: string) => `${pendingCookie()}=${slug}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${PENDING_MAX_AGE}${secure()}`;
export const clearPendingAlertCookie = () => `${pendingCookie()}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure()}`;

/** When a request gone from the site was made, as the shop said it (with its address it names that one alone) */
export const isAskedAt = (value: unknown): value is string => typeof value === 'string' && value.length >= 1 && value.length <= STOCK_ALERT_ASKED_AT_MAX && STOCK_ALERT_ASKED_AT_PATTERN.test(value);

const CHANNELS: readonly StockAlertChannel[] = ['', 'sms', 'email'];
const channelOf = (value: unknown): StockAlertChannel => (CHANNELS.includes(value as StockAlertChannel) ? value as StockAlertChannel : '');

/**
 * What the product page needs: whether this buyer waits for it, whether a message can reach them, and (site review fix 2)
 * whether a buyer no message reaches can prove a phone or an email now
 */
export interface AlertState {
  signedIn: boolean;
  waiting: boolean;
  channel: StockAlertChannel;
  reachable: boolean;
}

/**
 * For a product out of stock: the buyer's state, or null when the button is not shown (the switch off, or the ERP could
 * not answer just then). A guest sees the button, which leads to the sign-in.
 */
export async function alertStateFor(request: Request, slug: string, reachable = true): Promise<AlertState | null> {
  if (!sessionOf(request)) return { signedIn: false, waiting: false, channel: '', reachable };
  const answer = await accountCall<StorefrontStockAlertWaiting>(request, 'GET', '/account/stock-alerts/waiting');
  if (answer.status === 401) return { signedIn: false, waiting: false, channel: '', reachable };
  if (answer.status !== 200 || !answer.data) return null;
  return { signedIn: true, waiting: (answer.data.slugs ?? []).includes(slug), channel: channelOf(answer.data.channel), reachable };
}

/** Asks for one product or cancels it; `askedAt`: the request gone from the site that was made then */
export async function changeAlert(request: Request, slug: string, ask: boolean, askedAt = ''): Promise<ApiAnswer<StorefrontStockAlertWaiting>> {
  const path = `/account/stock-alerts/${slug}${!ask && askedAt ? `?asked=${encodeURIComponent(askedAt)}` : ''}`;
  return accountCall<StorefrontStockAlertWaiting>(request, ask ? 'POST' : 'DELETE', path, ask ? {} : undefined);
}

/**
 * A sign-in (or a new account) that is not on its way to «علاقه‌مندی‌های من» drops a product still waiting: on a shared
 * browser it was another visitor's heart. v12 phase 12d: so does one not on its way to «منتظر موجود شدن» for a product
 * a guest's «موجود شد خبرم کن» left waiting. Added to the headers of every answer that sets the session cookie.
 */
export function dropPendingChoices(headers: Headers, next: string): Headers {
  const path = next.split(/[?#]/)[0];
  if (path !== '/account/wishlist') headers.append('Set-Cookie', clearPendingWishCookie());
  if (path !== '/account/stock-alerts') headers.append('Set-Cookie', clearPendingAlertCookie());
  return headers;
}
