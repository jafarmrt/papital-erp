import { CAMPAIGN_LIST_TITLE_MAX } from '@erp/storefront/storefrontCampaignRules';
import { PAGE_SECTIONS_MAX } from '@erp/storefront/storefrontPageParts';
import { cleanText, isBlank, sitePageSection, type SitePageSection } from './pages';

/**
 * Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): the page-builder sections a campaign page
 * draws (its «بستهٔ بخش‌ها»), read as a page's sections are (`sitePageSection`: what the site does not know is left out),
 * and the page's «گروه‌ها»: each titled row of products among them, and the page's own list when it has a title.
 */
export function campaignPartsOf(value: unknown): SitePageSection[] {
  return (Array.isArray(value) ? value.slice(0, PAGE_SECTIONS_MAX) : []).flatMap(raw => sitePageSection(raw) ?? []);
}

/** The title of the page's own list of products, one line ('' for none) */
export const listTitleOf = (value: unknown): string => {
  const title = cleanText(value, CAMPAIGN_LIST_TITLE_MAX).replace(/\s+/g, ' ').trim();
  return isBlank(title) ? '' : title;
};

export interface CampaignGroup { id: string; title: string }

/** The anchor of each titled row of products among the sections that has cards to show (a row with none is not drawn) */
export function partAnchors(parts: readonly SitePageSection[]): Map<SitePageSection, CampaignGroup> {
  const out = new Map<SitePageSection, CampaignGroup>();
  parts.forEach((section, i) => {
    if (section.kind === 'products' && section.products.length > 0 && !isBlank(section.title)) out.set(section, { id: `group-${i + 1}`, title: section.title });
  });
  return out;
}
