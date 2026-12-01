import type { SectionBackground } from '@erp/storefront/storefrontPageParts';
import { STEPS_MAX, TILES_MAX } from '@erp/storefront/storefrontPageCardParts';
import { cleanText, isBlank, pageImage, siteHref, type SitePageSection } from './pages';

/**
 * Site design piece 12 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.8): «کاشی‌های عکس‌دار» and «گام‌ها» as the site
 * keeps them, rebuilt from what it draws. A tile goes with its photo and its name or not at all, and its link is checked
 * again as any link of a page (the ERP's `external` is not taken: an https address is one); a step goes with its title.
 * A part with no card left is nothing.
 */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown, max: number): unknown[] => (Array.isArray(value) ? value.slice(0, max) : []);
const oneLine = (value: unknown, max: number) => cleanText(value, max).replace(/\s+/g, ' ').trim();

export function siteCardSection(value: Record<string, unknown>, background: SectionBackground, title: string): SitePageSection | null {
  const button = { buttonLabel: oneLine(value.buttonLabel, 80), buttonHref: siteHref(value.buttonHref) };
  if (value.kind === 'tiles') {
    const tiles = list(value.tiles, TILES_MAX).flatMap((raw) => {
      if (!isRecord(raw)) return [];
      const [image, name] = [pageImage(raw.image), oneLine(raw.title, 120)];
      if (!image || isBlank(name)) return [];
      const href = siteHref(raw.href);
      return [{ image, title: name, text: oneLine(raw.text, 160), href, external: href.startsWith('https://') }];
    });
    return tiles.length ? { kind: 'tiles', background, title, ...button, tiles } : null;
  }
  const steps = list(value.steps, STEPS_MAX).flatMap((raw) => {
    if (!isRecord(raw)) return [];
    const name = oneLine(raw.title, 120);
    return isBlank(name) ? [] : [{ image: pageImage(raw.image), title: name, text: oneLine(raw.text, 600) }];
  });
  return steps.length ? { kind: 'steps', background, title, ...button, steps } : null;
}
