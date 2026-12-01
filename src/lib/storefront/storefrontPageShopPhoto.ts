import {
  BUTTON_LABEL_MAX, IMAGE_ALT_MAX, SECTION_TEXT_MAX, SECTION_TITLE_MAX, assetId, fa, isId, isRecord, link, list, oneOf, onlyKeys, refuse, text,
  type SectionBackground,
} from './storefrontPageParts.js';

/**
 * Site design piece 13 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.9): «خرید از روی عکس», a part every page (and
 * the home page) takes. One photo of the media library with 1 to 5 numbered spots on it, each a product; the site draws
 * the photo uncut with the spots where the owner put them, and beside it the cards of those products. A spot is where
 * on the photo it sits, in whole percents from the photo's **left** and **top** edges (so it stays put however wide the
 * photo is drawn, and whichever way the page reads). Nothing here reads the database.
 */
export const SHOP_PHOTO_TITLE = 'خرید از روی عکس';
export const SHOP_PHOTO_SPOTS_MIN = 1;
export const SHOP_PHOTO_SPOTS_MAX = 5;
/** what the editor says beside the photo */
export const SHOP_PHOTO_IMAGE_HINT = 'ایستاده یا مربع، دست‌کم ۱۲۰۰ پیکسل در پهنا';

export interface ShopPhotoSpot { itemId: number; x: number; y: number }
export interface ShopPhotoSection {
  kind: 'shopPhoto'; background: SectionBackground; hidden?: boolean;
  title: string; text: string; imageAssetId: number | null; imageAlt: string; imageSide: 'right' | 'left';
  spots: ShopPhotoSpot[]; buttonLabel: string; buttonHref: string;
}

/** A spot's place: a whole percent from 0 to 100 */
const isPercent = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;

function spotOf(raw: unknown): ShopPhotoSpot {
  if (!isRecord(raw)) return refuse('یکی از نقطه‌های عکس خوانا نیست.', 'STOREFRONT_PAGE_SECTION_INVALID');
  onlyKeys(raw, ['itemId', 'x', 'y'], 'نقطه');
  if (!isId(raw.itemId)) return refuse('محصول یکی از نقطه‌های عکس خوانا نیست.', 'STOREFRONT_PAGE_SECTION_INVALID');
  if (!isPercent(raw.x) || !isPercent(raw.y)) return refuse('جای هر نقطه روی عکس عددی درست از ۰ تا ۱۰۰ درصد است.', 'STOREFRONT_PAGE_FIELD_INVALID');
  return { itemId: raw.itemId, x: raw.x, y: raw.y };
}

/** The part from whatever a request carried, rebuilt from its known fields alone */
export function shopPhotoOf(raw: Record<string, unknown>, background: SectionBackground, keys: (...own: string[]) => void): ShopPhotoSection {
  keys('title', 'text', 'imageAssetId', 'imageAlt', 'imageSide', 'spots', 'buttonLabel', 'buttonHref');
  const spots = list(raw.spots ?? [], SHOP_PHOTO_SPOTS_MAX, 'نقطه‌های عکس').map(spotOf);
  // one card per product beside the photo: a product on two spots would be one card with two numbers
  if (new Set(spots.map(spot => spot.itemId)).size !== spots.length) return refuse('یک محصول روی دو نقطهٔ عکس آمده است.', 'STOREFRONT_PAGE_SECTION_INVALID');
  return {
    kind: 'shopPhoto', background, title: text(raw.title ?? '', SECTION_TITLE_MAX, 'عنوان بخش'), text: text(raw.text ?? '', SECTION_TEXT_MAX, 'متن بخش'),
    imageAssetId: assetId(raw.imageAssetId, 'عکس'), imageAlt: text(raw.imageAlt ?? '', IMAGE_ALT_MAX, 'متن جایگزین عکس'),
    imageSide: oneOf(raw.imageSide ?? 'right', ['right', 'left'] as const, 'جای عکس'), spots,
    buttonLabel: text(raw.buttonLabel ?? '', BUTTON_LABEL_MAX, 'نوشتهٔ دکمه'), buttonHref: link(raw.buttonHref ?? '', 'پیوند دکمه'),
  };
}

/** Why the part cannot go onto the site yet; null when it is finished */
export function shopPhotoUnfinished(section: ShopPhotoSection): string | null {
  if (section.imageAssetId === null) return `بخش «${SHOP_PHOTO_TITLE}» عکس ندارد.`;
  if (!section.imageAlt) return `عکس بخش «${SHOP_PHOTO_TITLE}» متن جایگزین می‌خواهد.`;
  if (section.spots.length < SHOP_PHOTO_SPOTS_MIN) return `بخش «${SHOP_PHOTO_TITLE}» دست‌کم ${fa(SHOP_PHOTO_SPOTS_MIN)} نقطه با محصول می‌خواهد.`;
  return Boolean(section.buttonLabel) !== Boolean(section.buttonHref) ? `دکمهٔ بخش «${SHOP_PHOTO_TITLE}» هم نوشته می‌خواهد و هم پیوند.` : null;
}

/** Where a new spot sits until the owner moves it: the middle of the photo */
export const SHOP_PHOTO_MIDDLE = 50;

/** The part as the audit row keeps it: its words, its photo, and each spot's product and place */
export function auditShopPhoto(section: ShopPhotoSection, max: number): Record<string, unknown> {
  return {
    title: section.title, ...(section.text ? { text: section.text.slice(0, max) } : {}), ...(section.imageAssetId === null ? {} : { images: [section.imageAssetId] }),
    spots: section.spots.map(spot => `${spot.itemId} @ ${spot.x},${spot.y}`),
    ...(section.buttonLabel || section.buttonHref ? { button: `${section.buttonLabel} | ${section.buttonHref}`.slice(0, max) } : {}),
  };
}
