import { normalizeDiscountCode } from './storefrontDiscountRules.js';
import { formParagraphs, isWritten } from './storefrontFormRules.js';
import { checkedSiteLink, type SiteLink } from './storefrontSiteLinks.js';

/**
 * v12 phase 10g (start plan V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): the rules of «اعلان‌های سایت», shared by the
 * server, the ERP screen and the site. Two kinds: a «نوار اعلان» (one line above every page) and a «پاپ‌آپ» (a small
 * window, some seconds after the page opens). A notice is rebuilt from its known fields on every save; what belongs to
 * a pop-up alone is emptied on a bar. It is on the site only while it is switched on and today is inside its days, and
 * of each kind the site shows one: the one whose days began last.
 */
export const NOTICE_KINDS = ['bar', 'popup'] as const;
export type NoticeKind = typeof NOTICE_KINDS[number];
export const NOTICE_KIND_TITLES: Readonly<Record<NoticeKind, string>> = { bar: 'نوار اعلان', popup: 'پاپ‌آپ' };

/** the colours of a bar: the site's own palette, each with words that are read on it */
export const NOTICE_COLORS = ['brand', 'dark', 'cream'] as const;
export type NoticeColor = typeof NOTICE_COLORS[number];
/**
 * Brand book 3.3: the site draws a `brand` bar in lapis like `dark` (milk-white words), and `cream` as a light tile-white
 * bar with ink words, so the ERP offers the two bars the site has (`NOTICE_COLOR_CHOICES`) and shows a saved `brand` as
 * «لاجوردی»
 */
export const NOTICE_COLOR_TITLES: Readonly<Record<NoticeColor, string>> = { brand: 'لاجوردی', dark: 'لاجوردی', cream: 'روشن' };
export const NOTICE_COLOR_CHOICES = ['dark', 'cream'] as const satisfies readonly NoticeColor[];
/** the choice a saved bar colour is shown as */
export const noticeColorChoice = (color: NoticeColor): typeof NOTICE_COLOR_CHOICES[number] => (color === 'brand' ? 'dark' : color);

export const NOTICE_SCOPES = ['all', 'home'] as const;
export type NoticeScope = typeof NOTICE_SCOPES[number];
export const NOTICE_SCOPE_TITLES: Readonly<Record<NoticeScope, string>> = { all: 'همهٔ صفحه‌ها', home: 'فقط صفحهٔ اصلی' };

export const NOTICES_MAX = 30;
export const NOTICE_BAR_TEXT_MAX = 120;
export const NOTICE_POPUP_TITLE_MAX = 80;
export const NOTICE_POPUP_TEXT_MAX = 400;
export const NOTICE_LINK_LABEL_MAX = 40;
/** a pop-up never opens in the first seconds of a visit (start plan, proposal 4) */
export const NOTICE_DELAY_MIN = 5;
export const NOTICE_DELAY_MAX = 120;
export const NOTICE_DELAY_DEFAULT = 8;
/** the days a visitor who has seen a pop-up sees no pop-up again */
export const NOTICE_POPUP_REST_DAYS = 7;
/** the shape of the stamp a notice goes out with (the site remembers by it what a visitor closed); it holds no row id */
export const NOTICE_STAMP = /^[0-9a-f]{24}$/;

export interface NoticeValues {
  kind: NoticeKind;
  /** a pop-up's title ('' on a bar) */
  title: string;
  /** the bar's one line, or the pop-up's text (plain lines) */
  text: string;
  /** the bar's colour (a pop-up keeps the first) */
  color: NoticeColor;
  /** where the bar's words, or the pop-up's button, lead (null = nowhere) */
  link: SiteLink | null;
  /** the words of the link: the pop-up's button; on a bar, words after the line ('' = the line itself is the link) */
  linkLabel: string;
  /** a pop-up's image of the library */
  imageAssetId: number | null;
  /** a pop-up may show a discount code instead of a button; it is shown only while the code can be used */
  discountCode: string;
  scope: NoticeScope;
  delaySeconds: number;
  /** the first and the last day (Tehran, `YYYY-MM-DD`, both inclusive); '' = open */
  startsOn: string;
  endsOn: string;
  /** site design piece 10: a bar with a last day may count down to the end of that day (Tehran); never a pop-up */
  countdown: boolean;
}
export interface NoticeProblem { field: keyof NoticeValues; message: string; code: string }
export type CheckedNotice = { notice: NoticeValues; problem: null } | { notice: null; problem: NoticeProblem };

const KEYS = ['kind', 'title', 'text', 'color', 'link', 'linkLabel', 'imageAssetId', 'discountCode', 'scope', 'delaySeconds', 'startsOn', 'endsOn', 'countdown'] as const;
// a control character, and the characters that turn the direction of a line over
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
// eslint-disable-next-line no-control-regex
const UNSAFE_IN_LINES = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const isDay = (day: string): boolean => DAY.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
const fa = (n: number): string => n.toLocaleString('fa-IR', { useGrouping: false });
const isId = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647;

class Refusal extends Error {
  constructor(readonly problem: NoticeProblem) { super(problem.message); }
}
const refuse = (field: keyof NoticeValues, message: string, code = 'STOREFRONT_NOTICE_INVALID'): never => { throw new Refusal({ field, message, code }); };

/** One line of text: a string, trimmed, its inner spaces single, of a bounded length, with nothing unsafe in it */
function line(raw: unknown, field: keyof NoticeValues, max: number, name: string): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return refuse(field, `«${name}» خوانا نیست.`);
  const value = raw.normalize('NFC').replace(/[ \t\u00a0]+/g, ' ').trim();
  if (UNSAFE.test(value) || LONE_SURROGATE.test(value)) return refuse(field, `«${name}» نویسهٔ نادرست دارد.`);
  if (value.length > max) return refuse(field, `«${name}» حداکثر ${fa(max)} نویسه است.`, 'STOREFRONT_NOTICE_TOO_LONG');
  return value;
}

/**
 * A notice as it is kept, from whatever a request carried. `forSite`: the notice is, or is about to be, on the site,
 * so it must have something to read (a bar its line; a pop-up its title and text).
 */
export function checkedNotice(raw: unknown, options: { forSite: boolean }): CheckedNotice {
  try {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return refuse('kind', 'اعلان خوانا نیست.');
    const value = raw as Record<string, unknown>;
    const extra = Object.keys(value).find(key => !(KEYS as readonly string[]).includes(key));
    if (extra !== undefined) return refuse('kind', `اعلان فیلد ناشناختهٔ «${extra.slice(0, 40)}» دارد.`, 'STOREFRONT_NOTICE_FIELD_UNKNOWN');
    if (!(NOTICE_KINDS as readonly unknown[]).includes(value.kind)) return refuse('kind', 'نوع اعلان شناخته نیست.');
    const kind = value.kind as NoticeKind;
    const popup = kind === 'popup';

    let text: string;
    if (popup) {
      if (value.text !== undefined && value.text !== null && typeof value.text !== 'string') return refuse('text', '«متن» خوانا نیست.');
      text = formParagraphs(String(value.text ?? '').normalize('NFC'));
      if (UNSAFE_IN_LINES.test(text) || LONE_SURROGATE.test(text)) return refuse('text', '«متن» نویسهٔ نادرست دارد.');
      if (text.length > NOTICE_POPUP_TEXT_MAX) return refuse('text', `«متن» حداکثر ${fa(NOTICE_POPUP_TEXT_MAX)} نویسه است.`, 'STOREFRONT_NOTICE_TOO_LONG');
    } else {
      text = line(value.text, 'text', NOTICE_BAR_TEXT_MAX, 'متن نوار');
    }
    const title = line(value.title, 'title', NOTICE_POPUP_TITLE_MAX, 'عنوان');
    const linkLabel = line(value.linkLabel, 'linkLabel', NOTICE_LINK_LABEL_MAX, popup ? 'متن دکمه' : 'متن پیوند');
    const checkedLink = checkedSiteLink(value.link, popup ? 'دکمه' : 'پیوند نوار');
    if (checkedLink.problem !== null) return refuse('link', checkedLink.problem, 'STOREFRONT_NOTICE_LINK_INVALID');
    const link = checkedLink.link;

    if (value.color !== undefined && !(NOTICE_COLORS as readonly unknown[]).includes(value.color)) return refuse('color', 'رنگ نوار شناخته نیست.');
    if (value.scope !== undefined && !(NOTICE_SCOPES as readonly unknown[]).includes(value.scope)) return refuse('scope', '«کجا نشان داده شود» شناخته نیست.');
    if (value.imageAssetId !== undefined && value.imageAssetId !== null && !isId(value.imageAssetId)) return refuse('imageAssetId', 'عکس خوانا نیست.');
    if (value.delaySeconds !== undefined && (typeof value.delaySeconds !== 'number' || !Number.isInteger(value.delaySeconds))) return refuse('delaySeconds', '«چند ثانیه پس از باز شدن صفحه» عدد درستی نیست.');
    const delaySeconds = popup && typeof value.delaySeconds === 'number' ? value.delaySeconds : NOTICE_DELAY_DEFAULT;
    if (delaySeconds < NOTICE_DELAY_MIN || delaySeconds > NOTICE_DELAY_MAX) {
      return refuse('delaySeconds', `پاپ‌آپ دست‌کم ${fa(NOTICE_DELAY_MIN)} و حداکثر ${fa(NOTICE_DELAY_MAX)} ثانیه پس از باز شدن صفحه می‌آید.`, 'STOREFRONT_NOTICE_DELAY_INVALID');
    }

    if (value.discountCode !== undefined && value.discountCode !== null && typeof value.discountCode !== 'string') return refuse('discountCode', 'کد تخفیف خوانا نیست.');
    const givenCode = String(value.discountCode ?? '').trim();
    const discountCode = givenCode ? normalizeDiscountCode(givenCode) : '';
    if (givenCode && !discountCode) return refuse('discountCode', 'کد تخفیف ۳ تا ۳۰ نویسه است: حرف لاتین، رقم و «-».', 'STOREFRONT_NOTICE_CODE_INVALID');

    for (const [field, name] of [['startsOn', 'روز آغاز'], ['endsOn', 'روز پایان']] as const) {
      const day = value[field];
      if (day !== undefined && day !== null && (typeof day !== 'string' || (day !== '' && !isDay(day)))) return refuse(field, `«${name}» تاریخ درستی نیست.`, 'STOREFRONT_NOTICE_DATE_INVALID');
    }
    const startsOn = String(value.startsOn ?? '');
    const endsOn = String(value.endsOn ?? '');
    if (startsOn && endsOn && endsOn < startsOn) return refuse('endsOn', 'روز پایان پیش از روز آغاز است.', 'STOREFRONT_NOTICE_DATE_INVALID');
    // site design piece 10: a notice saved before has no countdown, and gets none
    if (value.countdown !== undefined && typeof value.countdown !== 'boolean') return refuse('countdown', '«شمارش معکوس» خوانا نیست.');
    const countdown = value.countdown === true;
    if (countdown && popup) return refuse('countdown', 'پاپ‌آپ شمارش معکوس ندارد؛ آن را روی نوار اعلان بگذارید.', 'STOREFRONT_NOTICE_COUNTDOWN_INVALID');
    if (countdown && !endsOn) return refuse('countdown', 'شمارش معکوس روز پایان می‌خواهد: «روز پایان» نوار را بدهید.', 'STOREFRONT_NOTICE_COUNTDOWN_INVALID');

    if (!popup) {
      // a bar has nothing of a pop-up: said, never dropped in silence (the editor empties them when the kind changes)
      if (title) return refuse('title', 'نوار اعلان عنوان ندارد.');
      if (isId(value.imageAssetId)) return refuse('imageAssetId', 'نوار اعلان عکس ندارد.');
      if (discountCode) return refuse('discountCode', 'نوار اعلان کد تخفیف نشان نمی‌دهد.');
      if (value.scope === 'home') return refuse('scope', 'نوار اعلان بالای همهٔ صفحه‌هاست.');
      if (linkLabel && !link) return refuse('linkLabel', 'برای «متن پیوند» نخست پیوند نوار را برگزینید.', 'STOREFRONT_NOTICE_LINK_INVALID');
    } else {
      if (discountCode && (link || linkLabel)) return refuse('discountCode', 'پاپ‌آپ یا یک دکمه دارد یا یک کد تخفیف، نه هر دو.', 'STOREFRONT_NOTICE_ONE_ACTION');
      if (link && !isWritten(linkLabel)) return refuse('linkLabel', 'متن دکمه را بنویسید.', 'STOREFRONT_NOTICE_LINK_INVALID');
      if (linkLabel && !link) return refuse('link', 'برای دکمه مقصدی برگزینید، یا متن دکمه را پاک کنید.', 'STOREFRONT_NOTICE_LINK_INVALID');
    }
    if (options.forSite) {
      if (!isWritten(text)) return refuse('text', popup ? 'متن پاپ‌آپ را بنویسید.' : 'متن نوار را بنویسید.', 'STOREFRONT_NOTICE_EMPTY');
      if (popup && !isWritten(title)) return refuse('title', 'عنوان پاپ‌آپ را بنویسید.', 'STOREFRONT_NOTICE_EMPTY');
    }
    return {
      notice: {
        kind, title, text: isWritten(text) ? text : '', color: !popup && value.color !== undefined ? value.color as NoticeColor : 'brand', link, linkLabel,
        imageAssetId: popup && isId(value.imageAssetId) ? value.imageAssetId : null, discountCode, scope: popup && value.scope === 'home' ? 'home' : 'all',
        delaySeconds, startsOn, endsOn, countdown,
      },
      problem: null,
    };
  } catch (error) {
    if (error instanceof Refusal) return { notice: null, problem: error.problem };
    throw error;
  }
}

export const emptyNotice = (kind: NoticeKind): NoticeValues => ({
  kind, title: '', text: '', color: 'brand', link: null, linkLabel: '', imageAssetId: null, discountCode: '', scope: 'all', delaySeconds: NOTICE_DELAY_DEFAULT, startsOn: '', endsOn: '', countdown: false,
});

/** Where a notice stands on a day (`today`: a Tehran day): switched off, before its days, inside them, or past them */
export type NoticeState = 'off' | 'waiting' | 'live' | 'ended';
export const NOTICE_STATE_TITLES: Readonly<Record<NoticeState | 'behind' | 'held', string>> = {
  off: 'خاموش', waiting: 'در انتظار روز آغاز', live: 'روی سایت', ended: 'پایان‌یافته', behind: 'پشت اعلانی تازه‌تر', held: 'کد تخفیف غیرفعال',
};
export function noticeState(notice: { enabled: boolean; startsOn: string; endsOn: string }, today: string): NoticeState {
  if (!notice.enabled) return 'off';
  if (notice.startsOn && today < notice.startsOn) return 'waiting';
  if (notice.endsOn && today > notice.endsOn) return 'ended';
  return 'live';
}

/**
 * The one notice of a kind the site shows on a day: of those inside their days, the one whose days began last (one
 * with no first day began before every dated one), and of two alike the one made later. So a notice written for a few
 * days stands in front of the standing one, and the standing one comes back when those days end.
 */
export function shownNotice<T extends { id: number; kind: NoticeKind; enabled: boolean; startsOn: string; endsOn: string }>(notices: readonly T[], kind: NoticeKind, today: string): T | null {
  const live = notices.filter(notice => notice.kind === kind && noticeState(notice, today) === 'live');
  return live.reduce<T | null>((best, notice) => (
    best === null || notice.startsOn > best.startsOn || (notice.startsOn === best.startsOn && notice.id > best.id) ? notice : best
  ), null);
}

/** The words a list shows for a notice: a pop-up's title, a bar's line */
export const noticeName = (notice: Pick<NoticeValues, 'kind' | 'title' | 'text'>): string => (
  (notice.kind === 'popup' ? notice.title : notice.text) || (notice.kind === 'popup' ? 'پاپ‌آپ بی‌عنوان' : 'نوار بی‌متن')
);
