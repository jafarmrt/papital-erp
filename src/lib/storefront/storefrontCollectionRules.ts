import { hasLoneSurrogate, isId, text } from './storefrontPageParts.js';
import { COLLECTION_NAME_MAX, IMAGE_ALT_MAX } from './storefrontPageParts.js';

/**
 * v12 phase 10e (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2): the rules of «متن و تصویر کالکشن‌ها», shared by the
 * server and the screen (no I/O). A collection's own words are an introduction of a few plain paragraphs (a blank line
 * starts a paragraph; nothing in it is read as markup), an image of the media library with its alternative text, and
 * an optional link «آشنایی بیشتر» to a page of «صفحه‌های سایت».
 */
export const COLLECTION_INTRO_MAX = 1500;
/** the collections the ERP's screen lists and the site reads at most */
export const COLLECTION_TEXTS_MAX = 500;

/**
 * Site design piece 15 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.11): the head of the collection's page, «سربرگ بزرگ
 * عکس‌دار» (the image the width of the page, the title and first paragraph on a card over its corner) or «سربرگ ساده» (the
 * title, the words and the image beside them, as before). Without an image the head is always the simple one.
 */
export const COLLECTION_HEADER_STYLES = ['large', 'small'] as const;
export type CollectionHeaderStyle = typeof COLLECTION_HEADER_STYLES[number];
export const COLLECTION_HEADER_STYLE_TITLES: Readonly<Record<CollectionHeaderStyle, string>> = { large: 'سربرگ بزرگ عکس‌دار', small: 'سربرگ ساده' };
/** the short line on «عکس میان محصولات» */
export const COLLECTION_GRID_CAPTION_MAX = 80;
/** «عکس میان محصولات» comes after this many product cards, and only on a page with more cards than that */
export const COLLECTION_GRID_IMAGE_AFTER = 4;
/** «کالکشن‌های دیگر»: at most this many other collections with an image */
export const COLLECTION_OTHERS_MAX = 4;
/** collections piece 12-3: the highest «ترتیب نمایش» (0 = none: after the numbered ones, by name) */
export const COLLECTION_SORT_ORDER_MAX = 9999;

/**
 * Collections piece 12-3: the order of the site's lists of collections (the footer, «دسته‌ها», «کالکشن‌های» of the home
 * page, «کالکشن‌های دیگر»): by «ترتیب نمایش», 1 before 2, then the collections with none (0) by name, as before the piece
 */
export function byCollectionPlace(order: ReadonlyMap<string, number>): (a: string, b: string) => number {
  const rank = (name: string) => {
    const place = order.get(name) ?? 0;
    return place > 0 ? place : COLLECTION_SORT_ORDER_MAX + 1;
  };
  return (a, b) => (rank(a) - rank(b)) || a.localeCompare(b, 'fa');
}

export interface CollectionTextValues {
  /** the collection's name as the items carry it */
  name: string;
  intro: string;
  imageAssetId: number | null;
  /** what the image shows, for a screen reader ('' = the site says the collection's name) */
  imageAlt: string;
  /** a page of «صفحه‌های سایت» the site links to as «آشنایی بیشتر» (null = no link) */
  morePageId: number | null;
  /** site design piece 15: the head of the page (a collection saved before has «large») */
  headerStyle: CollectionHeaderStyle;
  /** «عکس سربرگ برای گوشی», an upright crop of the image for a phone (null = the image itself); only beside an image */
  mobileImageAssetId: number | null;
  /** «عکس میان محصولات», one wide image among the cards, with its alternative text and a short line on it */
  gridImageAssetId: number | null;
  gridImageAlt: string;
  gridCaption: string;
  /** «بخش‌های زیر محصولات»: a «بستهٔ بخش‌ها» of «صفحه‌های سایت» drawn under the list (null = none) */
  partsPageId: number | null;
  /**
   * collections piece 12-3: «نمایش در سایت» (a collection saved before is shown). Off, the site never names the collection:
   * no list, no page, no link, no name on a product; its products, and the sales, pages and groups of the name, go on.
   */
  showOnSite: boolean;
  /** collections piece 12-3: «ترتیب نمایش» in the site's lists, 0 to `COLLECTION_SORT_ORDER_MAX` (0 = none) */
  sortOrder: number;
}
export interface CollectionTextProblem { field: keyof CollectionTextValues; message: string; code: string }
export type CheckedCollectionText = { values: CollectionTextValues; problem: null } | { values: null; problem: CollectionTextProblem };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const refuse = (field: keyof CollectionTextValues, message: string, code = 'STOREFRONT_COLLECTION_FIELD_INVALID'): CheckedCollectionText => ({ values: null, problem: { field, message, code } });
// a control character other than the line break, and the characters that turn the direction of a line over
// eslint-disable-next-line no-control-regex
const UNSAFE_IN_PARAGRAPHS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

/** An introduction as it is kept: its lines trimmed, at most one blank line between paragraphs, none at either end */
export function collectionIntro(value: string): string {
  return value.replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** A collection's own words as they are kept, from whatever a request carried */
export function checkedCollectionText(raw: unknown): CheckedCollectionText {
  if (!isRecord(raw)) return refuse('name', 'متن کالکشن خوانا نیست.', 'STOREFRONT_COLLECTION_INVALID');
  let imageAlt: string;
  // the name is the items' own, taken as it is (trimming it would name another collection)
  const name = typeof raw.name === 'string' ? raw.name : '';
  if (name === '' || name.length > COLLECTION_NAME_MAX || name.includes('\n') || UNSAFE_IN_PARAGRAPHS.test(name) || hasLoneSurrogate(name)) return refuse('name', 'نام کالکشن خوانا نیست.');
  if (raw.intro !== undefined && typeof raw.intro !== 'string') return refuse('intro', 'متن معرفی کالکشن باید متن باشد.');
  const intro = collectionIntro(String(raw.intro ?? ''));
  if (UNSAFE_IN_PARAGRAPHS.test(intro) || hasLoneSurrogate(intro)) return refuse('intro', 'متن معرفی کالکشن متن ساده است؛ نویسهٔ پنهان یا ناقص در آن نمی‌آید.');
  if (intro.length > COLLECTION_INTRO_MAX) return refuse('intro', `متن معرفی کالکشن حداکثر ${COLLECTION_INTRO_MAX.toLocaleString('fa-IR')} نویسه است.`);
  if (raw.imageAssetId !== null && raw.imageAssetId !== undefined && !isId(raw.imageAssetId)) return refuse('imageAssetId', 'تصویر کالکشن خوانا نیست.');
  const imageAssetId = isId(raw.imageAssetId) ? raw.imageAssetId : null;
  try {
    imageAlt = text(raw.imageAlt ?? '', IMAGE_ALT_MAX, 'متن جایگزین تصویر');
  } catch (err) {
    return refuse('imageAlt', (err as Error).message);
  }
  if (raw.morePageId !== null && raw.morePageId !== undefined && !isId(raw.morePageId)) return refuse('morePageId', 'صفحهٔ «آشنایی بیشتر» خوانا نیست.');
  const morePageId = isId(raw.morePageId) ? raw.morePageId : null;
  // site design piece 15: what a request left out is what a collection saved before has
  const headerStyle = raw.headerStyle ?? 'large';
  if (!COLLECTION_HEADER_STYLES.includes(headerStyle as CollectionHeaderStyle)) return refuse('headerStyle', '«شکل سربرگ» شناخته نیست.');
  const ids: Array<[keyof CollectionTextValues, unknown, string]> = [
    ['mobileImageAssetId', raw.mobileImageAssetId, 'عکس سربرگ برای گوشی'], ['gridImageAssetId', raw.gridImageAssetId, 'عکس میان محصولات'], ['partsPageId', raw.partsPageId, 'بخش‌های زیر محصولات'],
  ];
  for (const [field, value, title] of ids) if (value !== null && value !== undefined && !isId(value)) return refuse(field, `«${title}» خوانا نیست.`);
  const gridImageAssetId = isId(raw.gridImageAssetId) ? raw.gridImageAssetId : null;
  let gridImageAlt: string;
  let gridCaption: string;
  try {
    gridImageAlt = text(raw.gridImageAlt ?? '', IMAGE_ALT_MAX, 'متن جایگزین عکس میان محصولات');
  } catch (err) {
    return refuse('gridImageAlt', (err as Error).message);
  }
  try {
    gridCaption = text(raw.gridCaption ?? '', COLLECTION_GRID_CAPTION_MAX, 'نوشتهٔ روی عکس میان محصولات');
  } catch (err) {
    return refuse('gridCaption', (err as Error).message);
  }
  // collections piece 12-3: what a request left out is what a collection saved before has (shown, no order)
  if (raw.showOnSite !== undefined && typeof raw.showOnSite !== 'boolean') return refuse('showOnSite', '«نمایش در سایت» خوانا نیست.');
  const sortOrder = raw.sortOrder === undefined ? 0 : raw.sortOrder;
  if (typeof sortOrder !== 'number' || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > COLLECTION_SORT_ORDER_MAX) {
    return refuse('sortOrder', `«ترتیب نمایش» عددی درست از ۰ تا ${COLLECTION_SORT_ORDER_MAX.toLocaleString('fa-IR', { useGrouping: false })} است.`);
  }
  return {
    values: {
      // an alternative text with no image has nothing to belong to, nor has a phone's crop of an image there is not (or of
      // the large head, the only head that draws it)
      name, intro, imageAssetId, imageAlt: imageAssetId === null ? '' : imageAlt, morePageId,
      headerStyle: headerStyle as CollectionHeaderStyle,
      mobileImageAssetId: imageAssetId !== null && headerStyle === 'large' && isId(raw.mobileImageAssetId) ? raw.mobileImageAssetId : null,
      gridImageAssetId, gridImageAlt: gridImageAssetId === null ? '' : gridImageAlt, gridCaption: gridImageAssetId === null ? '' : gridCaption,
      partsPageId: isId(raw.partsPageId) ? raw.partsPageId : null,
      showOnSite: raw.showOnSite !== false, sortOrder,
    },
    problem: null,
  };
}

/**
 * Whether a collection's words show anything on the site: a text, an image, «عکس میان محصولات» or «بخش‌های زیر محصولات»
 * (a link alone is not drawn, nor is the shape of the head or a phone's crop alone)
 */
export const collectionTextShows = (values: Pick<CollectionTextValues, 'intro' | 'imageAssetId'> & Partial<Pick<CollectionTextValues, 'gridImageAssetId' | 'partsPageId'>>): boolean => (
  values.intro !== '' || values.imageAssetId !== null || (values.gridImageAssetId ?? null) !== null || (values.partsPageId ?? null) !== null
);
