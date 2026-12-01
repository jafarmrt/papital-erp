import type { StorefrontImage, StorefrontProductCard } from './storefrontContracts.js';
import type { StorefrontPageSection } from './storefrontPagePublicContracts.js';
import type { CampaignFact, CampaignStatus, CampaignValues } from './storefrontCampaignRules.js';

/**
 * Where a sale a page may take stands (`SaleStatus` of storefrontSaleRules.ts, written out here: the site's type check
 * reads this file, and the sale rules reach the money library it does not install; the service assigns one to the other,
 * so the two cannot drift apart)
 */
type CampaignSaleStatus = 'off' | 'scheduled' | 'live' | 'ended';

/**
 * v11 phase 8.5b: «صفحه‌های ویژه», one contract for the server, the «فروشگاه سایت» tab and the storefront app
 * (`AGENTS.md` §6.5).
 */
export type CampaignInput = CampaignValues;

export interface CampaignRow extends CampaignValues {
  id: number;
  /** the hero image as the list shows it; null for none. `onSite` is false when it has no light version (the site skips it) */
  hero: { assetId: number; title: string; onSite: boolean } | null;
  /** the chosen items with their code and name, in the page's order; `onSite` is false while one is not offered */
  products: Array<{ itemId: number; code: string; name: string; onSite: boolean }>;
  /** where the page stands today (Tehran) */
  status: CampaignStatus;
  version: number;
}

export interface CampaignsView {
  campaigns: CampaignRow[];
  /** the ERP collections of live products, for the page's collection */
  collections: string[];
  /** v12 phase 11c: the sales a page may go with (not removed), newest first, with where each stands today */
  sales: Array<{ id: number; title: string; percent: number; status: CampaignSaleStatus; endsOn: string }>;
  /** site design piece 11: the «بستهٔ بخش‌ها» of «صفحه‌های سایت» a page may draw, newest first; `published` = it has a copy on the site */
  blocks: Array<{ id: number; title: string; published: boolean }>;
}

/** An image of the media library a page may take as its hero (it has a light version) */
export interface CampaignHeroOption {
  id: number;
  title: string;
  section: string;
  /** the item code when the image is a product photo, '' otherwise */
  itemCode: string;
  width: number | null;
  height: number | null;
}

export interface CampaignHeroOptionPage {
  data: CampaignHeroOption[];
  total: number;
  page: number;
  limit: number;
}

/** `GET /api/storefront/v1/campaigns`: the pages on the site now, newest first */
export interface StorefrontCampaignSummary {
  slug: string;
  title: string;
  summary: string;
  hero: StorefrontImage | null;
  homeBanner: boolean;
  /** the last day it shows (Tehran), '' for no end */
  endsOn: string;
  /**
   * v12 phase 11c: the page's sale while it is on and inside its days: its percent and last day (a Tehran day), for
   * «۲۰٪ تخفیف تا ۲۵ آذر»; null otherwise. Nothing else of the sale is sent.
   */
  sale: { percent: number; endsOn: string } | null;
  /**
   * site design piece 10: with «شمارش معکوس تا پایان» on, the moment it counts to (ISO, UTC): the end of the Tehran day the
   * sale ends while `sale` is set (never past the page's own end), else the end of the page's last day; null when the
   * countdown is off
   */
  countdownTo: string | null;
  /**
   * piece 10: the end of the page's own last day, for a buyer the site does not tell of the sale (a group's buyer); null
   * when the countdown is off or the page has no last day
   */
  pageCountdownTo: string | null;
}

/** `GET /api/storefront/v1/campaigns/:slug`: one page on the site now */
export interface StorefrontCampaignPage extends StorefrontCampaignSummary {
  body: string;
  /** shown only while the code is live, on and open to retail buyers today; '' otherwise */
  discountCode: string;
  /** the items on the site now, in the page's order (a collection's in the shop's order), at most CAMPAIGN_PRODUCTS_MAX */
  products: StorefrontProductCard[];
  /** site design piece 10: the page's «کارت خبر», in the owner's order (an icon of the page builder's, a title, a line) */
  facts: CampaignFact[];
  /**
   * site design piece 11: the sections of the page's «بستهٔ بخش‌ها» as a page of «صفحه‌های سایت» sends them (its copy on the
   * site, never its draft); [] for none, or while the block is not published
   */
  parts: StorefrontPageSection[];
  /** piece 11: the sections stand above the page's list of products (below it when false) */
  partsFirst: boolean;
  /** piece 11: the title of the page's list of products, '' for the site's own words */
  listTitle: string;
}

/**
 * `GET /api/storefront/v1/campaigns/:slug/ended` (v12 phase 10, launch pack, start plan §7.4 «سئو پیش از سوئیچ»): a page
 * whose last day has passed while it is still on, so its address says «این جشنواره تمام شد» instead of «پیدا نشد»: its
 * title and its products on the site now, nothing else (no words, image, code or days)
 */
export interface StorefrontEndedCampaign {
  slug: string;
  title: string;
  products: StorefrontProductCard[];
}

