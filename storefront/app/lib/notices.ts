import type { StorefrontPublicBar, StorefrontPublicNotices, StorefrontPublicPopup } from '@erp/storefront/storefrontNoticeContracts';
import {
  NOTICE_BAR_TEXT_MAX, NOTICE_COLORS, NOTICE_DELAY_MAX, NOTICE_DELAY_MIN, NOTICE_LINK_LABEL_MAX, NOTICE_POPUP_REST_DAYS, NOTICE_POPUP_TEXT_MAX,
  NOTICE_POPUP_TITLE_MAX, NOTICE_SCOPES, NOTICE_STAMP, type NoticeColor, type NoticeScope,
} from '@erp/storefront/storefrontNoticeRules';
import { cleanText, isBlank, pageImage } from './pages';
import { countdownMomentOf } from './countdown';

/**
 * v12 phase 10g, part 2 (start plan V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): the «نوار اعلان» and the «پاپ‌آپ» of the
 * ERP's «اعلان‌های سایت» as the site may draw them. The site takes nothing on trust: a stamp, a colour or a place it
 * does not know, or a notice with nothing to read, is no notice; every text is drawn as text; a link that is not a
 * path of this site (or, marked outside, an https address) is no link. Any other shape is no notice at all.
 */
export type SiteBar = StorefrontPublicBar;
export type SitePopup = StorefrontPublicPopup;
export type SiteNotices = StorefrontPublicNotices;
export const NO_NOTICES: SiteNotices = { bar: null, popup: null };

/** The cookie a closed bar is remembered by (its stamp), read on the server so a closed bar is not drawn at all */
export const BAR_CLOSED_COOKIE = 'sf_bar_closed';
/** A closed bar stays closed this long, unless the shop changes it (a changed bar has another stamp) */
export const BAR_CLOSED_MAX_AGE = 180 * 24 * 60 * 60;
/** Where a browser remembers when it last showed a pop-up, and which one */
export const POPUP_SEEN_KEY = 'sf_popup_seen';
const DAY_MS = 24 * 60 * 60 * 1000;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
// a control or line-turning character: an address with one is no address (the ERP never sends one)
// eslint-disable-next-line no-control-regex
const UNSAFE_IN_HREF = /[\s\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩\\]/;
const isSitePath = (href: string) => href.startsWith('/') && !href.startsWith('//') && !UNSAFE_IN_HREF.test(href);
const isHttps = (href: string) => {
  if (UNSAFE_IN_HREF.test(href)) return false;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
};

/** A link as the ERP sent it, kept as it came (never decoded): a path of this site, or an https address marked outside */
function link(value: Record<string, unknown>): { href: string; external: boolean } {
  const href = typeof value.href === 'string' ? value.href : '';
  if (href === '' || href.length > 2000) return { href: '', external: false };
  if (value.external === true) return isHttps(href) ? { href, external: true } : { href: '', external: false };
  return isSitePath(href) ? { href, external: false } : { href: '', external: false };
}

/** One line: no line break, no unseen character, its spaces single */
const oneLine = (value: unknown, max: number) => cleanText(value, max).replace(/\s+/g, ' ').trim();

export function siteBar(value: unknown): SiteBar | null {
  if (!isRecord(value) || typeof value.stamp !== 'string' || !NOTICE_STAMP.test(value.stamp)) return null;
  const text = oneLine(value.text, NOTICE_BAR_TEXT_MAX);
  if (isBlank(text)) return null;
  const color: NoticeColor = (NOTICE_COLORS as readonly unknown[]).includes(value.color) ? value.color as NoticeColor : 'brand';
  const to = link(value);
  const linkLabel = to.href ? oneLine(value.linkLabel, NOTICE_LINK_LABEL_MAX) : '';
  // site design piece 10: the end of the bar's last day, when the shop turned its countdown on
  return { stamp: value.stamp, text, color, ...to, linkLabel: isBlank(linkLabel) ? '' : linkLabel, countdownTo: countdownMomentOf(value.countdownTo) };
}

export function sitePopup(value: unknown): SitePopup | null {
  if (!isRecord(value) || typeof value.stamp !== 'string' || !NOTICE_STAMP.test(value.stamp)) return null;
  const title = oneLine(value.title, NOTICE_POPUP_TITLE_MAX);
  // the text keeps its lines and the blank line between paragraphs, nothing else
  const text = cleanText(value.text, NOTICE_POPUP_TEXT_MAX).replace(/\r\n?/g, '\n').split('\n').map(part => part.replace(/[ \t]+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
  if (isBlank(title) && isBlank(text)) return null;
  if (!(NOTICE_SCOPES as readonly unknown[]).includes(value.scope)) return null;
  const delay = typeof value.delaySeconds === 'number' && Number.isInteger(value.delaySeconds) ? value.delaySeconds : NOTICE_DELAY_MIN;
  const to = link(value);
  const buttonLabel = to.href ? oneLine(value.buttonLabel, NOTICE_LINK_LABEL_MAX) : '';
  const code = typeof value.discountCode === 'string' ? value.discountCode : '';
  return {
    stamp: value.stamp, title, text, image: pageImage(value.image),
    ...(buttonLabel && !isBlank(buttonLabel) ? { buttonLabel, ...to } : { buttonLabel: '', href: '', external: false }),
    // the ERP's own shape of a code (`DISCOUNT_CODE_PATTERN`)
    discountCode: /^[A-Z0-9][A-Z0-9-]{2,29}$/.test(code) ? code : '',
    scope: value.scope as NoticeScope,
    // never in the first seconds of a visit, whatever the answer says
    delaySeconds: Math.min(NOTICE_DELAY_MAX, Math.max(NOTICE_DELAY_MIN, delay)),
  };
}

/** The ERP's answer as the pages may use it; any other shape is no notice */
export function siteNotices(value: unknown): SiteNotices {
  if (!isRecord(value)) return NO_NOTICES;
  return { bar: siteBar(value.bar), popup: sitePopup(value.popup) };
}

/** The stamp of a closed bar from the cookie ('' when there is none, or it is of another shape) */
export const closedBarStamp = (cookie: string): string => (NOTICE_STAMP.test(cookie) ? cookie : '');

/**
 * The pages a pop-up never opens on: the cart, the checkout, an order's pages, the account's pages and a preview of a
 * draft (start plan §7.2 «۱۰ز», decision 9). They are known by their route, not by how the address is spelled.
 */
const NO_POPUP_ROUTE = /^routes\/(cart|checkout|order|orderTrack|account[A-Za-z]*|pagePreview)$/;
export const popupAllowedOn = (routeIds: readonly string[], scope: NoticeScope): boolean => (
  !routeIds.some(id => NO_POPUP_ROUTE.test(id)) && (scope === 'all' || routeIds.includes('routes/home'))
);

/** A pop-up's text as paragraphs, each with its lines */
export const popupParagraphs = (text: string): string[][] => text.split(/\n{2,}/).map(part => part.split('\n').filter(line => !isBlank(line))).filter(lines => lines.length > 0);

/** Whether a pop-up may open now: a browser that showed one less than `NOTICE_POPUP_REST_DAYS` days ago shows none */
export function popupRested(seen: string | null, now: number): boolean {
  if (!seen) return true;
  try {
    const at = (JSON.parse(seen) as { at?: unknown }).at;
    if (typeof at !== 'number' || !Number.isFinite(at) || at > now) return true;
    return now - at >= NOTICE_POPUP_REST_DAYS * DAY_MS;
  } catch {
    return true;
  }
}
export const popupSeenValue = (stamp: string, now: number): string => JSON.stringify({ stamp, at: now });
