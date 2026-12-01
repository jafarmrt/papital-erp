import type { SectionBackground } from '@erp/storefront/storefrontPageParts';
import { SHOP_PHOTO_SPOTS_MAX } from '@erp/storefront/storefrontPageShopPhoto';
import { cleanText, pageImage, siteHref, siteProductCard, type SitePageSection } from './pages';

/**
 * Site design piece 13 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.9): «خرید از روی عکس» as the site keeps it,
 * rebuilt from what it draws. A spot goes with a whole percent from 0 to 100 on each side and a product card the site
 * would draw anywhere, or not at all; the same product twice is kept once. The part goes with its photo and a spot.
 */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const oneLine = (value: unknown, max: number) => cleanText(value, max).replace(/\s+/g, ' ').trim();
const percent = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : null);

export function siteShopPhoto(value: Record<string, unknown>, background: SectionBackground, title: string): SitePageSection | null {
  const image = pageImage(value.image);
  if (!image) return null;
  const seen = new Set<string>();
  const spots = (Array.isArray(value.spots) ? value.spots.slice(0, SHOP_PHOTO_SPOTS_MAX) : []).flatMap((raw) => {
    if (!isRecord(raw)) return [];
    const [x, y, product] = [percent(raw.x), percent(raw.y), siteProductCard(raw.product)];
    if (x === null || y === null || !product || seen.has(product.slug)) return [];
    seen.add(product.slug);
    return [{ x, y, product }];
  });
  if (spots.length === 0) return null;
  return {
    kind: 'shopPhoto', background, title, text: oneLine(value.text, 400), image, imageSide: value.imageSide === 'left' ? 'left' : 'right',
    buttonLabel: oneLine(value.buttonLabel, 80), buttonHref: siteHref(value.buttonHref), spots,
  };
}
