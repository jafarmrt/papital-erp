import { CAMPAIGN_FACTS_MAX, CAMPAIGN_FACT_TEXT_MAX, CAMPAIGN_FACT_TITLE_MAX, type CampaignFact } from '@erp/storefront/storefrontCampaignRules';
import { PAGE_ICONS, type PageIcon } from '@erp/storefront/storefrontPageParts';
import { cleanText, isBlank } from './pages';

/**
 * Site design piece 10 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.6): a campaign page's «کارت خبر» as the site may
 * draw them. A card with an icon the site does not know, or with no title, is left out; every text is one line of text.
 */
const line = (value: unknown, max: number) => cleanText(value, max).replace(/\s+/g, ' ').trim();
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function campaignFactsOf(value: unknown): CampaignFact[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, CAMPAIGN_FACTS_MAX).flatMap(raw => {
    if (!isRecord(raw) || !PAGE_ICONS.includes(raw.icon as PageIcon)) return [];
    const title = line(raw.title, CAMPAIGN_FACT_TITLE_MAX);
    if (isBlank(title)) return [];
    const text = line(raw.text, CAMPAIGN_FACT_TEXT_MAX);
    return [{ icon: raw.icon as PageIcon, title, text: isBlank(text) ? '' : text }];
  });
}
