import { isSafeSitePath } from './storefrontSeoRules.js';
import { httpsLink } from './storefrontShopInfoRules.js';
import { HOME_SECTION_KINDS, HOME_SECTION_KIND_TITLES, isHomeSectionKind, type HomeSection } from './storefrontHomeParts.js';
import { TILE_KIND_TITLES, type TileSection } from './storefrontPageCardParts.js';
import type { ShopPhotoSection } from './storefrontPageShopPhoto.js';
import type { VideoSection } from './storefrontPageVideo.js';
import type { ReviewsSection } from './storefrontPageReviews.js';

/**
 * v12 phase 10b (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2, owner's decisions 4, 23 and 24): the rules of «صفحه‌های
 * سایت», shared by the ERP server, the ERP's page builder and (from 10c) the storefront app. Nothing here reads the
 * database.
 *
 * A page is an ordered list of «بخش» (sections) of a fixed set of kinds; there is no free HTML and no script, ever. A
 * section's text is the JSON of the Tiptap editor, and only the nodes and marks named here are taken: anything else is
 * refused with a message that names it, never dropped in silence. An image is always a file of the media library, named
 * by its id (never an address), and a link is a path of this site or an https address, as in the menus.
 *
 * A draft may be unfinished (a section still without its image, a card still without a title): what makes a page unsafe
 * is refused on every save, what only makes it unfinished is refused when it is published.
 */

// 'home' (v12 phase 10e): the one row of «صفحهٔ اصلی», made by migration 0036 (`storefrontHomeParts.ts`); 'block' (site
// design piece 11, migration 0051): «بستهٔ بخش‌ها», sections with no address of their own that a campaign page draws
export const PAGE_KINDS = ['base', 'custom', 'fixed', 'home', 'block'] as const;
export type PageKind = typeof PAGE_KINDS[number];
export const isPageKind = (value: unknown): value is PageKind => PAGE_KINDS.includes(value as PageKind);

/** The five pages every shop needs. They are never removed and keep their address; the migration makes them, unpublished. */
export const BASE_PAGES = [
  { slug: 'about', title: 'درباره ما' },
  { slug: 'contact', title: 'تماس با ما' },
  { slug: 'shipping', title: 'ارسال و پرداخت' },
  { slug: 'terms', title: 'قوانین خرید' },
  { slug: 'privacy', title: 'حریم خصوصی' },
] as const;
export type BasePageSlug = typeof BASE_PAGES[number]['slug'];

/**
 * v12 phase 10c (owner's decision 23): the pages whose work is in the site's code (a list, a form, a cart). Each has a
 * row (kind 'fixed', made by migration 0032, never removed) that holds only its words: the title, one text above the
 * page's own work, and the search title and description. The page's form and work never change, and while the row is
 * not published the site keeps the words it has today. `slug` is the row's name (always under `fixed-`, a start no
 * other page may take); `path` is where the page is on the site ('' for «پیدا نشد», which has no address of its own).
 */
export const FIXED_PAGE_PREFIX = 'fixed-';
/** the text above a fixed page is a few lines, not an article: the words of «پیدا نشد» ride in every page of the site */
export const FIXED_PAGE_TEXT_MAX = 2000;
export const FIXED_PAGES = [
  { slug: 'fixed-products', title: 'همهٔ محصولات', path: '/products' },
  { slug: 'fixed-categories', title: 'دسته‌ها', path: '/categories' },
  { slug: 'fixed-search', title: 'جست‌وجو', path: '/search' },
  { slug: 'fixed-cart', title: 'سبد خرید', path: '/cart' },
  { slug: 'fixed-wholesale', title: 'درخواست خرید عمده', path: '/wholesale' },
  { slug: 'fixed-corporate-gift', title: 'هدیهٔ سازمانی', path: '/corporate-gift' },
  { slug: 'fixed-order-track', title: 'پیگیری سفارش', path: '/orders/track' },
  { slug: 'fixed-account', title: 'حساب من', path: '/account' },
  { slug: 'fixed-not-found', title: 'این صفحه پیدا نشد', path: '' },
  // v12 phase 10d: the list of news (a page only while the site has news)
  { slug: 'fixed-news', title: 'خبرها', path: '/news' },
] as const;
export type FixedPageSlug = typeof FIXED_PAGES[number]['slug'];
export const fixedPageOf = (slug: string) => FIXED_PAGES.find(page => page.slug === slug) ?? null;

export const PAGE_SLUG_MAX = 60;
/** v12 phase 10c: a preview link lives an hour; its key is 32 random bytes in base64url (43 characters) */
export const PAGE_PREVIEW_MINUTES = 60;
export const PAGE_PREVIEW_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const PAGE_PREVIEW_KEY_MAX = 43;
/**
 * Three addresses a page may not take: the key of an old address (`legacyPathKey`) drops a last «feed», «amp» or «embed»
 * (WordPress's own endings), so `/pages/feed` could not be told from `/pages` in «نشانی‌های سایت قبلی» (10c review).
 */
export const RESERVED_PAGE_SLUGS: readonly string[] = ['feed', 'amp', 'embed'];
export const isReservedPageSlug = (slug: string): boolean => RESERVED_PAGE_SLUGS.includes(slug) || slug.startsWith(FIXED_PAGE_PREFIX);
export const RESERVED_PAGE_SLUG_MESSAGE = 'نشانی صفحه نمی‌تواند feed، amp یا embed باشد و با «fixed-» آغاز نمی‌شود؛ نشانی دیگری بنویسید.';
export const PAGE_TITLE_MAX = 120;
export const PAGE_SEO_TITLE_MAX = 200;
export const PAGE_SEO_DESCRIPTION_MAX = 400;
export const PAGE_SECTIONS_MAX = 30;
export const PAGES_MAX = 200;
/** site design piece 11: «بستهٔ بخش‌ها» are counted apart from the pages; a block's name is made by the server, never shown */
export const BLOCKS_MAX = 60;
export const BLOCK_SLUG_PREFIX = 'parts-';
export const BLOCK_KIND_TITLE = 'بستهٔ بخش‌ها';

export const SECTION_BACKGROUNDS = ['white', 'cream', 'brand', 'dark'] as const;
export type SectionBackground = typeof SECTION_BACKGROUNDS[number];
/**
 * The titles say what the site draws. The stored names `cream` and `brand` are those 10b first gave the two middle grounds;
 * they are kept so a saved draft stays readable. Brand book 3.3 (Azar 1405): the site draws `white` as the milk-white
 * page («شیری»), `cream` as tile-white («سفید کاشی») and both `brand` and `dark` as solid lapis («لاجوردی»); the ERP
 * offers only the three grounds the site has (`SECTION_BACKGROUND_CHOICES`) and shows a saved `brand` as «لاجوردی». The
 * home page's own parts that take a ground («کالکشن», «تازه‌ترین خبرها») are drawn only milk-white or tile-white
 * (`HomeSections.tsx`), so for them the ERP offers those two (`HOME_BACKGROUND_CHOICES`) and shows a saved `brand` or
 * `dark` as «سفید کاشی».
 */
export const SECTION_BACKGROUND_TITLES: Readonly<Record<SectionBackground, string>> = { white: 'شیری', cream: 'سفید کاشی', brand: 'لاجوردی', dark: 'لاجوردی' };
export const SECTION_BACKGROUND_CHOICES = ['white', 'cream', 'dark'] as const satisfies readonly SectionBackground[];
export const HOME_BACKGROUND_CHOICES = ['white', 'cream'] as const satisfies readonly SectionBackground[];
/** the grounds the ERP offers for a part of this kind */
export const sectionBackgroundChoices = (kind: string): readonly SectionBackground[] => (isHomeSectionKind(kind) ? HOME_BACKGROUND_CHOICES : SECTION_BACKGROUND_CHOICES);
/**
 * the choice a saved ground is shown as: on a page a `brand` ground is drawn lapis, so it is the «لاجوردی» choice; on a
 * home part every ground but white is drawn tile-white, so it is the «سفید کاشی» choice
 */
export const sectionBackgroundChoice = (background: SectionBackground, kind: string): SectionBackground => {
  if (isHomeSectionKind(kind)) return background === 'white' ? 'white' : 'cream';
  return background === 'brand' ? 'dark' : background;
};

/** the parts every page takes; the parts of the home page alone are `HOME_SECTION_KINDS` (v12 phase 10e) */
export const PAGE_SECTION_KINDS = ['hero', 'text', 'textImage', 'iconCards', 'gallery', 'people', 'map', 'products', 'button', 'form', 'shippingMethods', 'faq', 'tiles', 'steps', 'shopPhoto', 'video', 'reviews'] as const;
export const SECTION_KINDS = [...PAGE_SECTION_KINDS, ...HOME_SECTION_KINDS] as const;
export type SectionKind = typeof SECTION_KINDS[number];
export const SECTION_KIND_TITLES: Readonly<Record<SectionKind, string>> = {
  ...HOME_SECTION_KIND_TITLES,
  ...TILE_KIND_TITLES,
  hero: 'سربرگ',
  text: 'متن',
  textImage: 'متن و تصویر',
  iconCards: 'کارت‌های آیکون‌دار',
  gallery: 'گالری تصاویر',
  people: 'کارت افراد',
  map: 'نقشه',
  products: 'ردیف محصولات',
  button: 'دکمه',
  form: 'فرم',
  shippingMethods: 'روش‌ها و هزینهٔ ارسال',
  faq: 'پرسش‌های پرتکرار',
  // site design piece 13 (the same words as SHOP_PHOTO_TITLE, which is not imported here: that file reads this one)
  shopPhoto: 'خرید از روی عکس',
  // site design piece 17 (the same words as VIDEO_TITLE)
  video: 'فیلم کوتاه',
  // site design piece 18 (the same words as REVIEWS_SECTION_TITLE)
  reviews: 'نظر خریداران',
};
/** the kind that reads the live shipping settings belongs to the «ارسال و پرداخت» page alone */
export const SHIPPING_SECTION_PAGE: BasePageSlug = 'shipping';

// 'hand' and 'building' (v12 phase 10e) are the two icons of the site's own home page the list did not have
export const PAGE_ICONS = ['leaf', 'handshake', 'truck', 'gift', 'heart', 'sparkles', 'clock', 'map', 'phone', 'mail', 'shield', 'star', 'hand', 'building'] as const;
export type PageIcon = typeof PAGE_ICONS[number];
export const PAGE_ICON_TITLES: Readonly<Record<PageIcon, string>> = {
  leaf: 'برگ', handshake: 'دست دادن', truck: 'ارسال', gift: 'هدیه', heart: 'قلب', sparkles: 'درخشش', clock: 'ساعت', map: 'نشانی', phone: 'تلفن',
  mail: 'نامه', shield: 'سپر', star: 'ستاره', hand: 'دست', building: 'ساختمان',
};

/**
 * The colours a word of a text may take: names, never a colour code, so the site keeps its own palette. Brand book 3.3:
 * the site draws `brand` and `accent` both in lapis, `muted` in the secondary ink and `danger` in lacquer red, so the
 * editor offers one «لاجوردی» (`TEXT_COLOR_CHOICES`); a word saved as `accent` stays valid and is drawn the same.
 */
export const TEXT_COLORS = ['brand', 'accent', 'muted', 'danger'] as const;
export type TextColor = typeof TEXT_COLORS[number];
export const TEXT_COLOR_TITLES: Readonly<Record<TextColor, string>> = { brand: 'لاجوردی', accent: 'لاجوردی', muted: 'خاکستری', danger: 'لاکی' };
export const TEXT_COLOR_CHOICES = ['brand', 'muted', 'danger'] as const satisfies readonly TextColor[];
export const TEXT_ALIGNS = ['right', 'center', 'left', 'justify'] as const;
export type TextAlign = typeof TEXT_ALIGNS[number];

export const SECTION_TITLE_MAX = 120;
export const SECTION_TEXT_MAX = 400;
export const BUTTON_LABEL_MAX = 40;
export const LINK_MAX = 300;
export const CARD_TITLE_MAX = 60;
export const CARD_TEXT_MAX = 300;
export const ICON_CARDS_MIN = 2;
export const ICON_CARDS_MAX = 4;
export const GALLERY_MIN = 2;
export const GALLERY_MAX = 12;
export const GALLERY_LAYOUTS = ['grid', 'strip'] as const;
export type GalleryLayout = typeof GALLERY_LAYOUTS[number];
export const GALLERY_LAYOUT_TITLES: Readonly<Record<GalleryLayout, string>> = { grid: 'جدول', strip: 'یک ردیف' };
/** the photos «یک ردیف» shows at most */
export const GALLERY_STRIP_MAX = 6;
export const FORM_LAYOUTS = ['full', 'compact'] as const;
export type FormLayout = typeof FORM_LAYOUTS[number];
export const FORM_LAYOUT_TITLES: Readonly<Record<FormLayout, string>> = { full: 'کامل', compact: 'فشرده (فیلدها در یک ردیف)' };
export const IMAGE_ALT_MAX = 120;
export const PEOPLE_MAX = 8;
export const PERSON_NAME_MAX = 60;
export const PERSON_ROLE_MAX = 80;
export const PERSON_CONTACT_MAX = 120;
export const MAP_ADDRESS_MAX = 300;
export const PRODUCT_ROW_MAX = 8;
/**
 * Site design piece 16 (V12_SITE_DESIGN_START_PLAN.md §10.12): where a row of products takes its products: «محصولات
 * انتخابی», «یک کالکشن», or «پرفروش‌ها» (`bestsellers`: the items on the site ordered by what sold in the last `days`
 * days, then the shop's order); and a short label on the row's cards (`badge`, e.g. «پرفروش»). Both new fields are
 * optional: a row saved before the piece has neither and keeps none.
 */
export const PRODUCT_ROW_SOURCES = ['items', 'collection', 'bestsellers'] as const;
export type ProductRowSource = typeof PRODUCT_ROW_SOURCES[number];
export const PRODUCT_ROW_SOURCE_TITLES: Readonly<Record<ProductRowSource, string>> = { items: 'محصولات انتخابی', collection: 'یک کالکشن', bestsellers: 'پرفروش‌ها، از فروش واقعی' };
export const BESTSELLER_DAYS = [30, 60, 90] as const;
export type BestsellerDays = typeof BESTSELLER_DAYS[number];
export const BESTSELLER_DAYS_DEFAULT: BestsellerDays = 30;
export const PRODUCT_ROW_BADGE_MAX = 20;
/** the days of a «پرفروش‌ها» row: one of three, 30 when a row has none */
export const bestsellerDaysOf = (value: unknown): BestsellerDays => ((BESTSELLER_DAYS as readonly unknown[]).includes(value) ? value as BestsellerDays : BESTSELLER_DAYS_DEFAULT);
export const COLLECTION_NAME_MAX = 120;
/** site design piece 11 (V12_SITE_DESIGN_START_PLAN.md §10.7): «پرسش‌های پرتکرار», plain text, one line each */
export const FAQ_MIN = 1;
export const FAQ_MAX = 12;
export const FAQ_QUESTION_MAX = 160;
export const FAQ_ANSWER_MAX = 600;

/** A text of the editor: at most this many characters and nodes, nested this deep */
export const RICH_TEXT_CHARS_MAX = 20_000;
export const RICH_TEXT_NODES_MAX = 2_000;
export const RICH_TEXT_DEPTH_MAX = 8;
export const RICH_TEXT_HEADING_LEVELS = [2, 3, 4] as const;
export const RICH_TEXT_TABLE_COLUMNS_MAX = 6;
export const RICH_TEXT_TABLE_ROWS_MAX = 30;

export interface RichMark {
  type: 'bold' | 'italic' | 'underline' | 'textColor' | 'link';
  attrs?: { color?: TextColor; href?: string };
}
export interface RichNode {
  type: string;
  attrs?: Record<string, string | number | null>;
  content?: RichNode[];
  text?: string;
  marks?: RichMark[];
}
export interface RichDoc {
  type: 'doc';
  content: RichNode[];
}
/** A new, empty text; each call makes its own (a shared one would be shared by every new section) */
export const emptyDoc = (): RichDoc => ({ type: 'doc', content: [] });

/** `hidden` (v12 phase 10e): a part of the home page switched off; it keeps its words and the site does not get it */
interface SectionBase { background: SectionBackground; hidden?: boolean }
export interface HeroSection extends SectionBase { kind: 'hero'; title: string; text: string; imageAssetId: number | null; buttonLabel: string; buttonHref: string }
export interface TextSection extends SectionBase { kind: 'text'; doc: RichDoc }
export interface TextImageSection extends SectionBase {
  kind: 'textImage'; title: string; doc: RichDoc; imageAssetId: number | null; imageAlt: string; imageSide: 'right' | 'left'; buttonLabel: string; buttonHref: string;
}
export interface IconCard { icon: PageIcon; title: string; text: string }
export interface IconCardsSection extends SectionBase { kind: 'iconCards'; title: string; cards: IconCard[] }
export interface GalleryImage { assetId: number; alt: string }
/**
 * Site design piece 14: `layout` «جدول» (`grid`, what a gallery saved before it has none of is) or «یک ردیف» (`strip`, up
 * to six square photos in one row, a row to slide on a phone), and a button beside the title (an https address too, for
 * Instagram). Optional: a copy saved before the piece has none of them.
 */
export interface GallerySection extends SectionBase {
  kind: 'gallery'; title: string; images: GalleryImage[]; layout?: GalleryLayout; buttonLabel?: string; buttonHref?: string;
}
export interface Person { imageAssetId: number | null; name: string; role: string; contact: string }
export interface PeopleSection extends SectionBase { kind: 'people'; title: string; people: Person[] }
export interface MapSection extends SectionBase {
  kind: 'map'; title: string; imageAssetId: number | null; address: string; neshanUrl: string; baladUrl: string; googleUrl: string;
}
export interface ProductsSection extends SectionBase {
  kind: 'products'; title: string; source: ProductRowSource; itemIds: number[]; collection: string;
  /** site design piece 16: the days a «پرفروش‌ها» row counts (30 when none), and the label on the row's cards ('' none) */
  days?: BestsellerDays; badge?: string;
}
export interface ButtonSection extends SectionBase { kind: 'button'; label: string; href: string }
/** v12 phase 10f: one of «فرم‌های سایت», drawn with its own title and words (null = not picked yet); it shows only while that form is on the site */
export interface FormSection extends SectionBase {
  kind: 'form'; formId: number | null;
  /** site design piece 14: «کامل» (`full`, what a part saved before it has none of is) or «فشرده» (`compact`), for a short form (`formFitsCompact`) */
  layout?: FormLayout;
}
export interface ShippingMethodsSection extends SectionBase { kind: 'shippingMethods'; title: string }
export interface FaqItem { question: string; answer: string }
/** site design piece 11: questions and their answers, each opened on its own on the site */
export interface FaqSection extends SectionBase { kind: 'faq'; title: string; items: FaqItem[] }
export type PageSection =
  | HeroSection | TextSection | TextImageSection | IconCardsSection | GallerySection | PeopleSection | MapSection | ProductsSection | ButtonSection
  | FormSection | ShippingMethodsSection | FaqSection | TileSection | ShopPhotoSection | VideoSection | ReviewsSection | HomeSection;

export interface PageValues {
  title: string;
  slug: string;
  seoTitle: string;
  seoDescription: string;
  noindex: boolean;
  shareImageAssetId: number | null;
  sections: PageSection[];
}

export interface PageProblem {
  /** the field of the page, or «sections» */
  field: string;
  /** the section the problem is in, from 0; -1 for the page itself */
  section: number;
  message: string;
  code: string;
}

export const fa = (n: number) => n.toLocaleString('fa-IR');
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
// eslint-disable-next-line no-control-regex
export const CONTROL_IN_RICH_TEXT = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
/**
 * Half of a surrogate pair on its own (a broken emoji): PostgreSQL refuses it as text, so it is refused here with a
 * message instead of failing the save (10b review)
 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
export const hasLoneSurrogate = (value: string): boolean => LONE_SURROGATE.test(value);
const oneLine = (value: string): string => value.replace(/[ \t\u00a0]+/g, ' ').trim();
export const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const isId = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647;

export class Refused extends Error {
  constructor(message: string, readonly code: string, readonly field = 'sections') {
    super(message);
  }
}
export const refuse = (message: string, code: string, field?: string): never => {
  throw new Refused(message, code, field);
};

/**
 * A link of a page: a path of this site (one «/» first, no «//», no space or control character) or an https address on
 * a plain host; '' stays ''. Anything else (`javascript:`, `http:`, `data:`, `//host`, a mail or phone link) is null.
 */
export function pageLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return '';
  if (text.length > LINK_MAX) return null;
  // a path of the site never needs a quote, an angle bracket or a backtick as written (a real one is percent-encoded)
  if (text.startsWith('/')) return isSafeSitePath(text) && !/[<>"'`]/.test(text) ? text : null;
  return httpsLink(text);
}

export function text(value: unknown, max: number, title: string): string {
  if (typeof value !== 'string') return refuse(`«${title}» باید متن باشد.`, 'STOREFRONT_PAGE_FIELD_INVALID');
  const kept = oneLine(value);
  if (CONTROL.test(kept) || hasLoneSurrogate(kept)) return refuse(`«${title}» یک خط متن ساده است.`, 'STOREFRONT_PAGE_FIELD_INVALID');
  if (kept.length > max) return refuse(`«${title}» حداکثر ${fa(max)} نویسه است.`, 'STOREFRONT_PAGE_FIELD_TOO_LONG');
  return kept;
}

export function link(value: unknown, title: string): string {
  const kept = pageLink(value);
  if (kept === null) {
    return refuse(`«${title}» باید مسیری از همین سایت باشد که با «/» آغاز می‌شود، یا نشانی‌ای که با https:// آغاز می‌شود.`, 'STOREFRONT_PAGE_LINK_INVALID');
  }
  return kept;
}

export function assetId(value: unknown, title: string): number | null {
  if (value === null || value === undefined) return null;
  if (!isId(value)) return refuse(`«${title}» باید عکسی از کتابخانهٔ تصاویر باشد.`, 'STOREFRONT_PAGE_IMAGE_INVALID');
  return value;
}

export function oneOf<T extends string>(value: unknown, list: readonly T[], title: string): T {
  if (typeof value !== 'string' || !list.includes(value as T)) return refuse(`«${title}» شناخته نیست.`, 'STOREFRONT_PAGE_FIELD_INVALID');
  return value as T;
}

export function list(value: unknown, max: number, title: string): unknown[] {
  if (!Array.isArray(value)) return refuse(`«${title}» باید فهرست باشد.`, 'STOREFRONT_PAGE_FIELD_INVALID');
  if (value.length > max) return refuse(`«${title}» حداکثر ${fa(max)} مورد می‌گیرد.`, 'STOREFRONT_PAGE_TOO_MANY');
  return value;
}

/** Only the named keys of an object: an unknown key is refused by name, so nothing rides along unseen */
export function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const extra = Object.keys(value).find(key => !allowed.includes(key));
  if (extra !== undefined) refuse(`${where} فیلد ناشناختهٔ «${extra.slice(0, 40)}» دارد.`, 'STOREFRONT_PAGE_FIELD_UNKNOWN');
}

/** A calendar day as it is kept: `YYYY-MM-DD` of a real day between 2000 and 2100 */
export function isCalendarDay(value: string): boolean {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return false;
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const at = new Date(Date.UTC(year, month - 1, day));
  return year >= 2000 && year <= 2100 && at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day;
}
