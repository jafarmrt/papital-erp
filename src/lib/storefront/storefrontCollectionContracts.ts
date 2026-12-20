import type { StorefrontPageImage, StorefrontPageSection } from './storefrontPagePublicContracts.js';
import type { CollectionHeaderStyle, CollectionTextValues } from './storefrontCollectionRules.js';

/** v12 phase 10e: one collection as «کالکشن‌های سایت» lists it, with its own words when the shop has written them */
export interface CollectionTextRow extends CollectionTextValues {
  /** how many items of the collection are on the site now (0 = the collection has no page there) */
  count: number;
  /** how many live products of the ERP carry the name, on the site or not (collections in bulk, §12) */
  total: number;
  /** the title of the chosen image in the library ('' = none), and whether it can still be shown */
  imageTitle: string;
  imageUsable: boolean;
  /** the title of the chosen page ('' = none or removed), and whether it is on the site now */
  morePageTitle: string;
  morePageLive: boolean;
  /** site design piece 15: the titles of «عکس سربرگ برای گوشی» and «عکس میان محصولات» in the library, and whether each can still be shown */
  mobileImageTitle: string;
  mobileImageUsable: boolean;
  gridImageTitle: string;
  gridImageUsable: boolean;
  /** 0 while nothing has been saved for the collection yet; every save is sent under it */
  version: number;
}
export interface CollectionTextList {
  data: CollectionTextRow[];
  /** the pages of «صفحه‌های سایت» «آشنایی بیشتر» may name */
  pages: Array<{ id: number; title: string; live: boolean }>;
  /** site design piece 15: the «بستهٔ بخش‌ها» «بخش‌های زیر محصولات» may name, newest first, and whether each is published */
  blocks?: Array<{ id: number; title: string; published: boolean }>;
}
/** Collections in bulk (§12): one product of a collection, or one found to add to it, as «کالکشن‌های سایت» shows it */
export interface CollectionProductRow {
  itemId: number;
  code: string;
  name: string;
  category: string;
  /** the item's own picture (thumbnail, else image), or null */
  picture: string | null;
  onSite: boolean;
  /** how many collections the product has now (the product card takes at most 20) */
  collectionCount: number;
}
export interface CollectionProductList {
  /** the collection's name as the server cleaned it */
  name: string;
  data: CollectionProductRow[];
  /** more rows than the answer holds (a narrower search shows them) */
  more: boolean;
}
/** `POST /api/media/collections/members`: what one bulk change did */
export interface CollectionMembersResult {
  name: string;
  added: number;
  removed: number;
  /** asked for but already as asked (already in it, or not in it) */
  unchanged: number;
}
/** Collections in bulk, piece 12-2: what renaming a collection would change, before it is done */
export interface CollectionRenamePlan {
  from: string;
  to: string;
  /** the new name is already a collection: the two become one */
  merging: boolean;
  /** live products carrying the old name */
  products: number;
  sales: Array<{ id: number; title: string }>;
  campaigns: Array<{ id: number; title: string }>;
  groups: Array<{ id: number; title: string }>;
  /** the menu places with a link to the collection */
  menus: string[];
  /** the collection's words: none, moved to the new name, or kept apart because the new name has its own */
  words: 'none' | 'move' | 'keep-both';
  /**
   * collections piece 12-3: «نمایش در سایت» is off for the old name, and for the new name (a rename takes the old name's
   * place on the site with it; a merge keeps the place of the collection it joins)
   */
  fromHidden?: boolean;
  toHidden?: boolean;
  /**
   * the sales, «صفحه‌های ویژه» and buyer groups of the new name (any rename) or of either name (a merge) come to cover the
   * other's products too, so it also needs the shop's own key (`storefront.manage`); false when none names them
   */
  shopKeyNeeded: boolean;
  /** the old address can be kept in «نشانی‌های سایت قبلی» (a name the address folding drops, such as «feed», cannot) */
  redirects: boolean;
  /** the caller lacks that key: the merge is refused (the titles above are empty for a caller without `storefront.view`) */
  shopKeyMissing: boolean;
  /** pages of «صفحه‌های سایت» and «صفحهٔ اصلی» whose sections name the old collection: left to the owner */
  pages: Array<{ id: number; title: string; kind: string }>;
}
/** Collections in bulk, piece 12-2: what a rename did */
export interface CollectionRenameResult {
  from: string;
  to: string;
  merged: boolean;
  products: number;
  sales: number;
  campaigns: number;
  groups: number;
  menus: string[];
  wordsMoved: boolean;
  wordsKeptApart: boolean;
  /** the old address of the collection now leads to the new one */
  redirected: boolean;
  pages: Array<{ id: number; title: string; kind: string }>;
}
export type CollectionTextSaveInput = CollectionTextValues & { version: number };

/**
 * `GET /api/storefront/v1/collections` (`AGENTS.md` §1.9c): the words of each collection that has an item on the site
 * and something to show. Only what a visitor sees: the collection's name, its paragraphs, its image by the key of its
 * file, and the address of «آشنایی بیشتر» while that page is on the site. No row id, no library id, no editor's name.
 */
export interface StorefrontCollectionText {
  name: string;
  intro: string;
  image: StorefrontPageImage | null;
  /** the address on the site of the page «آشنایی بیشتر» leads to ('' = none) */
  moreHref: string;
}

/**
 * `GET /api/storefront/v1/collections/:name` (site design piece 15, `AGENTS.md` §1.9c): the page of one collection that has
 * an item on the site now, as a visitor sees it: its words (as the list above), the shape of its head, the phone's crop of
 * its image, «عکس میان محصولات» with its line, the sections of its «بستهٔ بخش‌ها» (its copy on the site only, built as a
 * page's are) and up to four other collections on the site with an image («کالکشن‌های دیگر»). No row id, no library id.
 */
export interface StorefrontCollectionPage extends StorefrontCollectionText {
  headerStyle: CollectionHeaderStyle;
  mobileImage: StorefrontPageImage | null;
  gridImage: StorefrontPageImage | null;
  gridCaption: string;
  parts: StorefrontPageSection[];
  others: Array<{ name: string; image: StorefrontPageImage }>;
}
