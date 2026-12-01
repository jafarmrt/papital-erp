/**
 * v12 phase 12b (start plan V12_SITE_NEXT_START_PLAN.md §9.3): sharing a product, a «صفحهٔ ویژه» or a news item. The link
 * is the page's own clean address, with nothing after it. WhatsApp and Telegram are their own plain share addresses: no
 * script or button of theirs is loaded, so the page's security policy stays as it is.
 */
export type ShareWay = 'native' | 'copy' | 'whatsapp' | 'telegram';
export type ShareKind = 'product' | 'campaign' | 'news';

/** The page's address to share: the site's address and the page's path, no query and no «#» */
export function shareUrl(siteUrl: string, path: string): string {
  const clean = path.split(/[?#]/)[0] || '/';
  return `${siteUrl.replace(/\/+$/, '')}${clean.startsWith('/') ? clean : `/${clean}`}`;
}

/** WhatsApp's share address: the title and the link as the message, to whomever the buyer picks */
export const whatsappShareLink = (title: string, url: string): string => `https://wa.me/?text=${encodeURIComponent(`${title}\n${url}`)}`;

/** Telegram's share address */
export const telegramShareLink = (title: string, url: string): string =>
  `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`;

interface StatsWindow { gtag?: unknown; _paq?: unknown }

/**
 * Tells the statistics service of a share: how (the phone's own window, a copy, WhatsApp, Telegram), what (a product, a
 * page, a news item) and its id (a product's code, a page's or an item's address name). Nothing of the buyer. GA4 gets
 * its recommended `share` event; Matomo an event «share». Nothing is sent where no service's script ran.
 */
export function tellShare(win: StatsWindow, way: ShareWay, kind: ShareKind, id: string): void {
  if (typeof win.gtag === 'function') (win.gtag as (...args: unknown[]) => void)('event', 'share', { method: way, content_type: kind, item_id: id });
  const queue = win._paq as { push?: unknown } | undefined;
  if (queue && typeof queue.push === 'function') (queue.push as (command: unknown[]) => unknown).call(queue, ['trackEvent', 'share', way, `${kind}:${id}`]);
}
