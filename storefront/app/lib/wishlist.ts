import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useNavigation } from 'react-router';
import { RECENTLY_VIEWED_MAX } from '@erp/storefront/storefrontWishlistContracts';
import type { StorefrontImage } from '@erp/storefront/storefrontContracts';

/**
 * v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): the browser's side of «علاقه‌مندی‌ها» and «اخیراً
 * دیده‌اید».
 *
 * - Which products the signed-in buyer keeps is never in a page itself (a page may be kept by a browser or anything
 *   between, and is the same for everyone): once the page's script runs it asks this site once
 *   (`/account/wishlist/saved`), and every heart on the page shows it. A heart's own answer replaces it.
 * - «اخیراً دیده‌اید» lives in this browser only (`localStorage`), and nothing of it goes to the shop: the last
 *   `RECENTLY_VIEWED_MAX` products seen, the newest first, each only as much as its small card needs. A storage the
 *   browser refuses (a private window, a full disk) keeps nothing, and the page is the same without it.
 */
let saved: ReadonlySet<string> | null = null;
// every change of the store is a new generation: an ask still on its way when the store changed (a heart's answer, a
// sign-out) is left out when it comes back, so an older list never replaces a newer one
let generation = 0;
let asking: number | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const tell = () => { for (const listener of listeners) listener(); };

/** The products kept, as one of the site's answers says (only what it holds is taken: address names) */
export function setSaved(slugs: unknown): void {
  if (!Array.isArray(slugs)) return;
  generation += 1;
  saved = new Set(slugs.filter((slug): slug is string => typeof slug === 'string' && slug.length <= 120));
  tell();
}

/** Nothing known any more (the buyer signed out or in): the next heart asks afresh */
function forgetSaved(): void {
  generation += 1;
  asking = null;
  if (saved !== null) { saved = null; tell(); }
}

/**
 * The kept products of the signed-in buyer, or null while not known (before the script, a guest, a failed ask). Asked
 * once a page load; forgotten when the buyer signs out, so the next buyer of the same browser is asked afresh.
 */
export function useSaved(active: boolean): ReadonlySet<string> | null {
  const value = useSyncExternalStore(subscribe, () => saved, () => null);
  const unknown = value === null;
  useEffect(() => {
    if (!active) {
      forgetSaved();
      return;
    }
    if (saved !== null || asking !== null) return;
    const mine = generation;
    asking = mine;
    fetch('/account/wishlist/saved', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then(res => (res.ok ? res.json() as Promise<{ slugs?: unknown }> : null))
      .then((answer) => { if (answer && generation === mine) setSaved(answer.slugs); })
      .catch(() => undefined)
      .finally(() => { if (asking === mine) asking = null; });
    // asked again whenever the store was forgotten (another buyer signed in) while this heart stayed on the page
  }, [active, unknown]);
  return active ? value : null;
}

const SESSION_FORMS = /^\/account\/(sign-in|sign-up|sign-out|set-password|forgot-password)\/?$/;

/**
 * The root's watch over the session: whenever the buyer signs in or out (another buyer may follow in the same tab, even
 * straight from one account to another through the sign-in page), what was known of the kept products is forgotten,
 * whether or not a heart is on the page just then; and once signed out, «اخیراً دیده‌اید» too, so the next person at a
 * shared browser does not see what the buyer looked at. `signedIn` is null while the root has no data (the shop could
 * not answer): that is no sign-out.
 */
export function useSavedFollowsSession(signedIn: boolean | null): void {
  const before = useRef(signedIn);
  const navigation = useNavigation();
  const sending = navigation.state !== 'idle' && String(navigation.formMethod ?? '').toUpperCase() === 'POST'
    && SESSION_FORMS.test((navigation.formAction ?? '').split(/[?#]/)[0]);
  const wasSending = useRef(false);
  // a layout effect: it runs before the page's hearts ask (their effects come after every layout effect), so what they
  // learn of the new session is never forgotten after them. Forgotten when such a form is sent (no heart of the next page
  // is drawn with the last buyer's products) and again once it is done (what a heart asked meanwhile, with the old
  // session, goes too)
  useLayoutEffect(() => {
    if (sending !== wasSending.current) {
      wasSending.current = sending;
      forgetSaved();
    }
    if (signedIn === null || before.current === signedIn) return;
    const wasIn = before.current;
    before.current = signedIn;
    forgetSaved();
    if (!signedIn && wasIn) forgetRecent();
  }, [signedIn, sending]);
}

/** One product of «اخیراً دیده‌اید»: enough for its small card, never a price (a price kept here would grow old) */
export interface RecentProduct {
  slug: string;
  name: string;
  cover: Pick<StorefrontImage, 'sha256' | 'alt' | 'width' | 'height'> | null;
}

const RECENT_KEY = 'sf_recent';
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SHA = /^[0-9a-f]{64}$/;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const size = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 20_000 ? value : null);

/** What the browser kept, as the site trusts it: anything else (an old shape, a hand's change) is left out */
export function recentOf(raw: string | null): RecentProduct[] {
  let list: unknown;
  try {
    list = JSON.parse(raw ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: RecentProduct[] = [];
  for (const row of list) {
    if (!isRecord(row) || typeof row.slug !== 'string' || !SLUG.test(row.slug) || row.slug.length > 120 || seen.has(row.slug)) continue;
    if (typeof row.name !== 'string' || !row.name.trim()) continue;
    const cover = isRecord(row.cover) && typeof row.cover.sha256 === 'string' && SHA.test(row.cover.sha256)
      ? { sha256: row.cover.sha256, alt: typeof row.cover.alt === 'string' ? row.cover.alt.slice(0, 200) : '', width: size(row.cover.width), height: size(row.cover.height) }
      : null;
    seen.add(row.slug);
    out.push({ slug: row.slug, name: row.name.slice(0, 200), cover });
    if (out.length >= RECENTLY_VIEWED_MAX) break;
  }
  return out;
}

const storage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export function readRecent(): RecentProduct[] {
  try {
    return recentOf(storage()?.getItem(RECENT_KEY) ?? null);
  } catch {
    return [];
  }
}

/** A product seen now goes first; the oldest beyond the limit go */
export function rememberSeen(product: RecentProduct): void {
  const next = [product, ...readRecent().filter(p => p.slug !== product.slug)].slice(0, RECENTLY_VIEWED_MAX);
  try {
    storage()?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // a browser that keeps nothing (a private window, a full disk): the row is simply not there
  }
}

export function forgetRecent(): void {
  try {
    storage()?.removeItem(RECENT_KEY);
  } catch {
    // nothing kept, nothing to forget
  }
}
