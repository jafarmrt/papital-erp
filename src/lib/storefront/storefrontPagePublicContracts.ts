import type { StorefrontPublicForm } from './storefrontFormContracts.js';
import type { StorefrontProductCard } from './storefrontContracts.js';
import type { FormLayout, GalleryLayout, IconCard, PageKind, RichDoc, SectionBackground } from './storefrontPageParts.js';
import type { StorefrontPublicHome } from './storefrontHomePublicContracts.js';

/**
 * v12 phase 10c (start plan V12_SITE_NEXT_START_PLAN.md §7.2): what `GET /api/storefront/v1/pages[/:slug]` answers, the
 * published copy of a page as the site draws it. It carries no draft, no editor's name, no row id and no id of the media
 * library: an image is named by the key of its file (as a product's photo is), and a row of products is the cards of the
 * items on the site now. A text is the editor's JSON, in which an image node holds `sha256`, `width`, `height`, `alt` and
 * `thumb` in place of the library's id; the site turns it into elements itself, so no HTML crosses from the ERP.
 */
export interface StorefrontPageImage {
  /** the file key; the light version is `GET /api/storefront/v1/media/<sha256>.webp` */
  sha256: string;
  width: number | null;
  height: number | null;
  alt: string;
  /** whether the small version (`<sha256>-thumb.webp`) exists too */
  thumb: boolean;
}

interface PublicSectionBase { background: SectionBackground }
export type StorefrontPageSection =
  | (PublicSectionBase & { kind: 'hero'; title: string; text: string; image: StorefrontPageImage | null; buttonLabel: string; buttonHref: string })
  | (PublicSectionBase & { kind: 'text'; doc: RichDoc })
  | (PublicSectionBase & {
    kind: 'textImage'; title: string; doc: RichDoc; image: StorefrontPageImage | null; imageSide: 'right' | 'left'; buttonLabel: string; buttonHref: string;
  })
  | (PublicSectionBase & { kind: 'iconCards'; title: string; cards: IconCard[] })
  // site design piece 14: `layout` and a button beside the title (an https address too)
  | (PublicSectionBase & { kind: 'gallery'; title: string; images: StorefrontPageImage[]; layout: GalleryLayout; buttonLabel: string; buttonHref: string })
  | (PublicSectionBase & { kind: 'people'; title: string; people: Array<{ image: StorefrontPageImage | null; name: string; role: string; contact: string }> })
  | (PublicSectionBase & {
    kind: 'map'; title: string; image: StorefrontPageImage | null; address: string; neshanUrl: string; baladUrl: string; googleUrl: string;
  })
  /** `collection` is the collection the row was made from ('' for chosen items), so the site can link to the rest of it */
  // site design piece 16: `badge`, a short label on the row's cards ('' none; an ERP before the piece sends none)
  | (PublicSectionBase & { kind: 'products'; title: string; collection: string; products: StorefrontProductCard[]; badge?: string })
  | (PublicSectionBase & { kind: 'button'; label: string; href: string })
  // v12 phase 10f: a form of «فرم‌های سایت» that is on the site, as `GET /forms/:key` answers it
  // site design piece 14: `compact` only for a form short enough for it (`formFitsCompact`), else `full`
  | (PublicSectionBase & { kind: 'form'; form: StorefrontPublicForm; layout: FormLayout })
  | (PublicSectionBase & { kind: 'shippingMethods'; title: string })
  // site design piece 11: «پرسش‌های پرتکرار», plain text
  | (PublicSectionBase & { kind: 'faq'; title: string; items: Array<{ question: string; answer: string }> })
  // site design piece 12: «کاشی‌های عکس‌دار», only the tiles whose photo the library still has; a tile's link is where
  // its target is on the site now ('' while the site does not have it, `external` for an https address)
  | (PublicSectionBase & {
    kind: 'tiles'; title: string; buttonLabel: string; buttonHref: string;
    tiles: Array<{ image: StorefrontPageImage; title: string; text: string; href: string; external: boolean }>;
  })
  // site design piece 12: «گام‌ها», numbered by their order; a step's photo is optional
  | (PublicSectionBase & {
    kind: 'steps'; title: string; buttonLabel: string; buttonHref: string; steps: Array<{ image: StorefrontPageImage | null; title: string; text: string }>;
  })
  // site design piece 13: «خرید از روی عکس», the photo with its spots (whole percents from its left and top edges), each
  // with the card of its product; only the spots whose product is on the site now, numbered by their order here. A part
  // whose photo has left the library, or with no spot left, is not sent.
  | (PublicSectionBase & {
    kind: 'shopPhoto'; title: string; text: string; image: StorefrontPageImage; imageSide: 'right' | 'left'; buttonLabel: string; buttonHref: string;
    spots: Array<{ x: number; y: number; product: StorefrontProductCard }>;
  })
  // site design piece 17: «فیلم کوتاه», an mp4 of the library (`GET /api/storefront/v1/videos/<sha256>.mp4`, which answers
  // `Range`) with its poster; a part whose video or poster has left the library, or no longer fits, is not sent
  | (PublicSectionBase & {
    kind: 'video'; title: string; caption: string; video: { sha256: string; width: number | null; height: number | null }; poster: StorefrontPageImage; silentLoop: boolean;
  })
  // site design piece 18: «نظر خریداران», the newest accepted reviews with a text (three or six) of products on the site
  // now, each under the first name and stars the product page shows, with the product by its address and name; never an
  // account, an order or an id. Not sent while the reviews are off the site, or with fewer than two to show.
  | (PublicSectionBase & { kind: 'reviews'; title: string; reviews: StorefrontPageReview[] });

/** One review of a «نظر خریداران» part */
export interface StorefrontPageReview {
  name: string;
  stars: number;
  text: string;
  /** the Tehran day it was written or last edited, `YYYY-MM-DD` */
  day: string;
  product: { slug: string; name: string };
}

/** One line of `GET /api/storefront/v1/pages`: the pages on the site now, for the sitemap and the site's own links */
export interface StorefrontPageSummary {
  slug: string;
  /** a base page lives at its own address (`/about`), a custom page at `/pages/<slug>`; the home page is never among them */
  kind: Exclude<PageKind, 'home'>;
  title: string;
  noindex: boolean;
  /** when the copy on the site was published, an ISO time in UTC (`2026-11-21T18:13:41.727Z`): the page's last change for a search engine */
  updatedAt: string;
}

/** `GET /api/storefront/v1/page-preview` (key in `X-Preview-Key`): a page's saved draft as the site draws it (always `noindex`), and when its link ends */
export interface StorefrontPagePreview extends StorefrontPublicPage {
  /** ISO time in UTC */
  expiresAt: string;
  /** v12 phase 10e: set when the previewed page is «صفحهٔ اصلی»: its draft as the home page it would be */
  home?: StorefrontPublicHome;
}

export interface StorefrontPublicPage extends StorefrontPageSummary {
  seoTitle: string;
  seoDescription: string;
  shareImage: StorefrontPageImage | null;
  sections: StorefrontPageSection[];
}
