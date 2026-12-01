import type { PageKind, PageTemplateKey, PageValues } from './storefrontPageRules.js';

/**
 * v12 phase 10b: the answers of «صفحه‌های سایت», one contract for the ERP server and the page builder (`AGENTS.md` §6.5).
 */

/** 'draft' = never on the site; 'published' = on the site as it is edited; 'changed' = on the site, with newer edits waiting */
export type PageStatus = 'draft' | 'published' | 'changed';
export const PAGE_STATUS_TITLES: Readonly<Record<PageStatus, string>> = {
  draft: 'پیش‌نویس',
  published: 'روی سایت',
  changed: 'روی سایت، با تغییر منتشرنشده',
};

export interface PageListRow {
  id: number;
  kind: PageKind;
  slug: string;
  title: string;
  status: PageStatus;
  /** '' while the page was never published */
  publishedAt: string;
  updatedAt: string;
  updatedBy: string;
  version: number;
  /** site design piece 11: for a «بستهٔ بخش‌ها», the titles of the campaign pages that draw it (removed ones aside); [] otherwise */
  usedBy?: string[];
}

/** An image of the media library a page names, as the builder shows it */
export interface PageAssetInfo {
  assetId: number;
  title: string;
  /** a live image with a light version; false = the page cannot be published with it */
  usable: boolean;
}

/** Site design piece 17: a video of the media library a page names, as its builder shows it */
export interface PageVideoInfo {
  assetId: number;
  title: string;
  /** why the page cannot be published with it (gone, not mp4, too large or too long); '' when it can */
  problem: string;
}

/** Site design piece 17: one line of the videos a «فیلم کوتاه» part may name (`GET /api/storefront/pages/video-options`) */
export interface PageVideoOption {
  id: number;
  title: string;
  section: string;
  itemCode: string;
  sizeBytes: number;
  /** null while the library has not measured it */
  durationSeconds: number | null;
  /** the library has a still of it (its first frame) */
  hasThumb: boolean;
}

export interface PageVideoOptionPage { data: PageVideoOption[]; total: number; page: number; limit: number }

export interface PageDetail extends PageListRow {
  /** the draft the builder edits */
  draft: PageValues;
  assets: PageAssetInfo[];
  /** site design piece 17: the videos of its «فیلم کوتاه» parts, each with why it cannot go onto the site ('' when it can) */
  videos?: PageVideoInfo[];
  /** v12 phase 10c: the places of «فهرست‌های سایت» (`header`, `drawer`, `footer`, `bottom`) that link to this page */
  menuPlaces: string[];
  /** v12 phase 10e: the collections of «کالکشن‌های سایت» whose «آشنایی بیشتر» leads to this page */
  linkedCollections: string[];
  /** v12 phase 10e: a slide's button or a banner of «صفحهٔ اصلی» leads to this page */
  linkedFromHome: boolean;
  /** site design piece 12: the other pages and blocks whose «کاشی‌های عکس‌دار» lead to this page, each named («صفحهٔ «…»») */
  linkedFromPages?: string[];
}

/** v12 phase 10c: what «پیش‌نمایش» answers: the link on the site (its key is in it and is kept nowhere else) and when it ends */
export interface PagePreviewLink {
  /** the path on the site, `/preview/<key>` */
  path: string;
  /** the whole address, with the site's address of «جست‌وجو و آمار بازدید» (the main domain when none is written) */
  url: string;
  /** ISO time in UTC */
  expiresAt: string;
  /** false = no address is written in «جست‌وجو و آمار بازدید», so `url` begins with the main domain */
  addressSet: boolean;
}

export interface PageSaveInput extends PageValues {
  version: number;
}

export interface PageCreateInput {
  title: string;
  slug: string;
  /** «شروع از الگو»; null = an empty page */
  template: PageTemplateKey | null;
  /** site design piece 11: 'block' makes a «بستهٔ بخش‌ها» (its name is made by the server; `slug` is not read); 'custom' when absent */
  kind?: 'custom' | 'block';
}

export interface PageImageOptions {
  data: Array<{ assetId: number; title: string }>;
  total: number;
  page: number;
  limit: number;
}
