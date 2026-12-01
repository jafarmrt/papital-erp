import { STOREFRONT_SLUG_PATTERN } from './storefrontRules.js';
import { normalizeDiscountCode } from './storefrontDiscountRules.js';
import { CARD_TITLE_MAX, PAGE_ICONS, type PageIcon } from './storefrontPageParts.js';

/**
 * v11 phase 8.5b (docs/roadmap/V11_STOREFRONT_8_5_START_PLAN.md §5): the rules of a «صفحهٔ ویژه» (a campaign page of the
 * site), shared by the server, the ERP section and the storefront app. Nothing here reads the database; the server checks
 * the hero image, the items and the collection against it separately. The body is plain text: a blank line starts a new
 * paragraph, and nothing in it is ever read as HTML.
 */
// v12 phase 11c (V12_SITE_NEXT_START_PLAN.md §8.5): or the items of a sale («کالاهای این حراج»)
export const CAMPAIGN_SOURCES = ['collection', 'products', 'sale'] as const;
export type CampaignSource = typeof CAMPAIGN_SOURCES[number];
export const CAMPAIGN_SOURCE_TITLES: Readonly<Record<CampaignSource, string>> = {
  collection: 'یک کالکشن', products: 'محصولات انتخابی', sale: 'کالاهای یک حراج',
};
export const isCampaignSource = (value: unknown): value is CampaignSource => CAMPAIGN_SOURCES.includes(value as CampaignSource);

export const CAMPAIGN_SLUG_MAX = 60;
export const CAMPAIGN_TITLE_MAX = 120;
export const CAMPAIGN_SUMMARY_MAX = 300;
export const CAMPAIGN_BODY_MAX = 6000;
export const CAMPAIGN_COLLECTION_MAX = 120;
export const CAMPAIGN_PRODUCTS_MAX = 48;
/** v12 phase 10: the products an ended page still shows under «این جشنواره تمام شد» */
export const ENDED_CAMPAIGN_PRODUCTS_MAX = 8;
/** site design piece 10 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.6): the «کارت خبر» under a page's top */
export const CAMPAIGN_FACTS_MAX = 3;
export const CAMPAIGN_FACT_TITLE_MAX = CARD_TITLE_MAX;
export const CAMPAIGN_FACT_TEXT_MAX = 120;
/** one «کارت خبر»: an icon of the page builder's, a title, and a short line under it (optional) */
export interface CampaignFact { icon: PageIcon; title: string; text: string }
export const emptyCampaignFact = (): CampaignFact => ({ icon: 'clock', title: '', text: '' });
/** site design piece 11 (§10.7): the title of a page's own list of products */
export const CAMPAIGN_LIST_TITLE_MAX = 80;
/** live and removed pages together stay small; a list is read whole */
export const CAMPAIGNS_MAX = 200;

export interface CampaignValues {
  slug: string;
  title: string;
  summary: string;
  body: string;
  heroAssetId: number | null;
  source: CampaignSource;
  collection: string;
  itemIds: number[];
  /**
   * v12 phase 11c: the sale the page goes with, or null. While it is on and inside its days, the page's top and the home
   * banner say its percent and last day; with source `sale` the page's items are the sale's. Required for that source.
   */
  saleId: number | null;
  discountCode: string;
  /** the first day it shows, a Tehran calendar day `YYYY-MM-DD`, or '' from now */
  startsOn: string;
  /** the last day it shows (to the end of that Tehran day), or '' for no end */
  endsOn: string;
  homeBanner: boolean;
  isActive: boolean;
  /**
   * site design piece 10: «شمارش معکوس تا پایان». While on, the page's top and its home banner count down to the end of
   * the page's last day, or of its sale's while that sale is on. It needs one of the two.
   */
  countdown: boolean;
  /** site design piece 10: up to three «کارت خبر» in one row under the page's top */
  facts: CampaignFact[];
  /** site design piece 11: «بخش‌های صفحه‌ساز این صفحه», a «بستهٔ بخش‌ها» of «صفحه‌های سایت» whose published sections the page draws, or null */
  partsPageId: number | null;
  /** piece 11: «بخش‌ها بالای فهرست محصولات بیاید»; below it when off */
  partsFirst: boolean;
  /** piece 11: «عنوان فهرست محصولات», '' for the site's own words */
  listTitle: string;
}

export interface CampaignProblem {
  field: keyof CampaignValues;
  message: string;
  code: string;
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (day: string) => DAY_PATTERN.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`))
  && new Date(Date.parse(`${day}T00:00:00Z`)).toISOString().slice(0, 10) === day;
const faNumber = (n: number) => n.toLocaleString('fa-IR');

/** The page as it is kept: texts trimmed, the code in capitals, the items once each in the owner's order */
export function normalizedCampaign(input: CampaignValues): CampaignValues {
  const source = isCampaignSource(input.source) ? input.source : 'collection';
  const itemIds: number[] = [];
  for (const id of Array.isArray(input.itemIds) ? input.itemIds : []) if (!itemIds.includes(Number(id))) itemIds.push(Number(id));
  const code = String(input.discountCode ?? '').trim();
  return {
    slug: String(input.slug ?? '').trim().toLowerCase(),
    title: String(input.title ?? '').trim(),
    summary: String(input.summary ?? '').trim(),
    body: String(input.body ?? '').replace(/\r\n?/g, '\n').trim(),
    heroAssetId: input.heroAssetId ? Number(input.heroAssetId) : null,
    source,
    collection: source === 'collection' ? String(input.collection ?? '').trim() : '',
    itemIds: source === 'products' ? itemIds : [],
    saleId: input.saleId ? Number(input.saleId) : null,
    // a code that cannot be one stays as typed, so the check below names it
    discountCode: code ? (normalizeDiscountCode(code) || code) : '',
    startsOn: String(input.startsOn ?? '').trim(),
    endsOn: String(input.endsOn ?? '').trim(),
    homeBanner: Boolean(input.homeBanner),
    isActive: Boolean(input.isActive),
    countdown: Boolean(input.countdown),
    // a card is trimmed here and checked below; what is no card at all is kept as it came, so the check names it
    facts: (Array.isArray(input.facts) ? input.facts : []).map(fact => (typeof fact === 'object' && fact !== null
      ? { icon: fact.icon, title: String(fact.title ?? '').trim(), text: String(fact.text ?? '').trim() }
      : fact)),
    partsPageId: input.partsPageId ? Number(input.partsPageId) : null,
    partsFirst: Boolean(input.partsFirst),
    listTitle: String(input.listTitle ?? '').replace(/\s+/g, ' ').trim(),
  };
}

const isFact = (value: unknown): value is CampaignFact => typeof value === 'object' && value !== null && !Array.isArray(value)
  && (PAGE_ICONS as readonly unknown[]).includes((value as CampaignFact).icon) && typeof (value as CampaignFact).title === 'string' && typeof (value as CampaignFact).text === 'string';

/** The first reason a (normalized) page cannot be saved; null when it can */
export function campaignProblem(v: CampaignValues): CampaignProblem | null {
  const problem = (field: keyof CampaignValues, message: string, code: string): CampaignProblem => ({ field, message, code });
  if (!v.slug) return problem('slug', 'نشانی لاتین صفحه لازم است، مانند yalda.', 'STOREFRONT_CAMPAIGN_SLUG_INVALID');
  if (v.slug.length > CAMPAIGN_SLUG_MAX || !STOREFRONT_SLUG_PATTERN.test(v.slug)) {
    return problem('slug', `نشانی لاتین حداکثر ${faNumber(CAMPAIGN_SLUG_MAX)} نویسه است و فقط حرف کوچک انگلیسی، رقم و خط تیره میان کلمه‌ها دارد.`, 'STOREFRONT_CAMPAIGN_SLUG_INVALID');
  }
  if (!v.title) return problem('title', 'عنوان صفحه لازم است.', 'STOREFRONT_CAMPAIGN_TITLE_INVALID');
  if (v.title.length > CAMPAIGN_TITLE_MAX) return problem('title', `عنوان حداکثر ${faNumber(CAMPAIGN_TITLE_MAX)} نویسه است.`, 'STOREFRONT_CAMPAIGN_TITLE_INVALID');
  if (v.summary.length > CAMPAIGN_SUMMARY_MAX) return problem('summary', `خلاصه حداکثر ${faNumber(CAMPAIGN_SUMMARY_MAX)} نویسه است.`, 'STOREFRONT_CAMPAIGN_TEXT_TOO_LONG');
  if (v.body.length > CAMPAIGN_BODY_MAX) return problem('body', `متن صفحه حداکثر ${faNumber(CAMPAIGN_BODY_MAX)} نویسه است.`, 'STOREFRONT_CAMPAIGN_TEXT_TOO_LONG');
  if (v.heroAssetId !== null && (!Number.isInteger(v.heroAssetId) || v.heroAssetId < 1)) {
    return problem('heroAssetId', 'تصویر سرصفحه شناخته نیست.', 'STOREFRONT_CAMPAIGN_HERO_INVALID');
  }
  if (v.saleId !== null && (!Number.isInteger(v.saleId) || v.saleId < 1)) {
    return problem('saleId', 'حراج انتخاب‌شده شناخته نیست.', 'STOREFRONT_CAMPAIGN_SALE_INVALID');
  }
  if (v.source === 'sale') {
    if (v.saleId === null) return problem('saleId', 'حراج این صفحه را انتخاب کنید.', 'STOREFRONT_CAMPAIGN_SALE_INVALID');
    // §8.3 item 4: a code never applies to an item on sale, so a page of a sale's items offers none
    if (v.discountCode) {
      return problem('discountCode', 'صفحه‌ای که کالاهایش از یک حراج است کد تخفیف نمی‌گیرد؛ کد روی کالاهای حراجی کار نمی‌کند.', 'STOREFRONT_CAMPAIGN_CODE_ON_SALE');
    }
  } else if (v.source === 'collection') {
    if (!v.collection) return problem('collection', 'کالکشن این صفحه را انتخاب کنید.', 'STOREFRONT_CAMPAIGN_PRODUCTS_REQUIRED');
    if (v.collection.length > CAMPAIGN_COLLECTION_MAX) return problem('collection', 'نام کالکشن بیش از اندازه بلند است.', 'STOREFRONT_CAMPAIGN_PRODUCTS_REQUIRED');
  } else {
    if (v.itemIds.length === 0) return problem('itemIds', 'دست‌کم یک محصول برای این صفحه انتخاب کنید.', 'STOREFRONT_CAMPAIGN_PRODUCTS_REQUIRED');
    if (v.itemIds.length > CAMPAIGN_PRODUCTS_MAX) return problem('itemIds', `یک صفحه حداکثر ${faNumber(CAMPAIGN_PRODUCTS_MAX)} محصول دارد.`, 'STOREFRONT_CAMPAIGN_PRODUCTS_TOO_MANY');
    if (v.itemIds.some(id => !Number.isInteger(id) || id < 1)) return problem('itemIds', 'محصول انتخاب‌شده شناخته نیست.', 'STOREFRONT_CAMPAIGN_PRODUCTS_REQUIRED');
  }
  if (v.discountCode && !normalizeDiscountCode(v.discountCode)) {
    return problem('discountCode', 'کد تخفیف ۳ تا ۳۰ نویسه است: حرف لاتین، رقم و «-».', 'STOREFRONT_CAMPAIGN_CODE_INVALID');
  }
  if (v.startsOn && !isDay(v.startsOn)) return problem('startsOn', 'روز آغاز تاریخ درستی نیست.', 'STOREFRONT_CAMPAIGN_DATE_INVALID');
  if (v.endsOn && !isDay(v.endsOn)) return problem('endsOn', 'روز پایان تاریخ درستی نیست.', 'STOREFRONT_CAMPAIGN_DATE_INVALID');
  if (v.startsOn && v.endsOn && v.endsOn < v.startsOn) return problem('endsOn', 'روز پایان نباید پیش از روز آغاز باشد.', 'STOREFRONT_CAMPAIGN_DATE_INVALID');
  // site design piece 10: a countdown counts to a last day, the page's own or its sale's (a sale always has one)
  if (v.countdown && !v.endsOn && v.saleId === null) {
    return problem('countdown', 'شمارش معکوس روز پایان می‌خواهد: روز پایان صفحه را بدهید، یا صفحه را با یک حراج همراه کنید.', 'STOREFRONT_CAMPAIGN_COUNTDOWN_NO_END');
  }
  if (v.facts.length > CAMPAIGN_FACTS_MAX) return problem('facts', `یک صفحه حداکثر ${faNumber(CAMPAIGN_FACTS_MAX)} کارت خبر دارد.`, 'STOREFRONT_CAMPAIGN_FACTS_INVALID');
  const at = v.facts.findIndex(fact => !isFact(fact) || !fact.title || fact.title.length > CAMPAIGN_FACT_TITLE_MAX || fact.text.length > CAMPAIGN_FACT_TEXT_MAX);
  if (at >= 0) {
    const fact: unknown = v.facts[at];
    const why = !isFact(fact) ? 'خوانا نیست' : !fact.title ? 'عنوان می‌خواهد'
      : fact.title.length > CAMPAIGN_FACT_TITLE_MAX ? `عنوانی حداکثر ${faNumber(CAMPAIGN_FACT_TITLE_MAX)} نویسه می‌خواهد` : `متنی حداکثر ${faNumber(CAMPAIGN_FACT_TEXT_MAX)} نویسه می‌خواهد`;
    return problem('facts', `کارت خبر ${faNumber(at + 1)} ${why}.`, 'STOREFRONT_CAMPAIGN_FACTS_INVALID');
  }
  if (v.partsPageId !== null && (!Number.isInteger(v.partsPageId) || v.partsPageId < 1)) {
    return problem('partsPageId', 'بستهٔ بخش‌های انتخاب‌شده شناخته نیست.', 'STOREFRONT_CAMPAIGN_PARTS_INVALID');
  }
  if (v.listTitle.length > CAMPAIGN_LIST_TITLE_MAX) {
    return problem('listTitle', `عنوان فهرست محصولات حداکثر ${faNumber(CAMPAIGN_LIST_TITLE_MAX)} نویسه است.`, 'STOREFRONT_CAMPAIGN_TEXT_TOO_LONG');
  }
  return null;
}

/** Iran keeps +03:30 all year, so a Tehran day is a fixed span of UTC */
const TEHRAN_OFFSET_MS = 3.5 * 3600 * 1000;
export const tehranDayOf = (at: Date): string => new Date(at.getTime() + TEHRAN_OFFSET_MS).toISOString().slice(0, 10);

export const CAMPAIGN_STATUSES = ['off', 'scheduled', 'live', 'ended'] as const;
export type CampaignStatus = typeof CAMPAIGN_STATUSES[number];
export const CAMPAIGN_STATUS_TITLES: Readonly<Record<CampaignStatus, string>> = {
  off: 'خاموش', scheduled: 'در انتظار روز آغاز', live: 'روی سایت', ended: 'پایان‌یافته',
};

/** Where a page stands on a Tehran day: the site shows it only while «live» */
export function campaignStatus(page: { isActive: boolean; startsOn: string; endsOn: string }, today: string): CampaignStatus {
  if (!page.isActive) return 'off';
  if (page.startsOn && today < page.startsOn) return 'scheduled';
  if (page.endsOn && today > page.endsOn) return 'ended';
  return 'live';
}

/** The body's paragraphs, each a list of lines: what the site writes as `<p>` with line breaks, never as HTML */
export function campaignParagraphs(body: string): string[][] {
  return body.replace(/\r\n?/g, '\n').split(/\n\s*\n/)
    .map(block => block.split('\n').map(line => line.trim()).filter(Boolean))
    .filter(lines => lines.length > 0);
}

/**
 * A ready start for a page. The texts are placeholders the owner rewrites (content never holds the technical work back);
 * a template leaves the products, the hero and the dates to choose.
 */
export const CAMPAIGN_TEMPLATES = [
  {
    key: 'yalda',
    title: 'یلدا',
    values: {
      slug: 'yalda',
      title: 'یلدا با پاپیتال',
      summary: 'هدیه‌های دست‌ساز پاپیتال برای بلندترین شب سال، با نقش کاشی‌های ایران.',
      body: [
        'متن موقت: این متن را با متن یلدای امسال عوض کنید.',
        'یلدا شب کنار هم بودن است. برای این شب، قطعه‌هایی را کنار هم گذاشته‌ایم که نقش کاشی‌های ایران را به هدیه‌ای ماندگار تبدیل می‌کنند.',
        'سفارش‌های یلدا تا چند روز پیش از شب یلدا ارسال می‌شوند. اگر هدیه‌ای برای جمع یا سازمان خود می‌خواهید، از فرم هدیهٔ سازمانی با ما در تماس باشید.',
      ].join('\n\n'),
    },
  },
] as const;
