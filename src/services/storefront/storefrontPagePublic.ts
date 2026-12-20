import { and, asc, eq, inArray, isNotNull, notInArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { mediaAssets, storefrontContentAssets, storefrontPages, type PublishedPage } from '../../db/schema.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';
import { serverTimestampToUtcIso } from '../../lib/serverTimestamp.js';
import {
  PAGES_MAX, PRODUCT_ROW_MAX, bestsellerDaysOf, pageAssetIds, pageLink, pageSectionLinks, safeRichDoc, type PageSection, type RichDoc, type RichNode, type SiteLink,
} from '../../lib/storefront/storefrontPageRules.js';
import type {
  StorefrontPageImage, StorefrontPageSection, StorefrontPageSummary, StorefrontPublicPage,
} from '../../lib/storefront/storefrontPagePublicContracts.js';
import { campaignCards, cardsOfItems, shownCollectionNames } from './storefrontCatalog.service.js';
import { formOnSite } from './storefrontFormPublic.js';
import { publicVideoOf } from './storefrontPageVideos.js';
import { pageReviews } from './storefrontPageReviewsPublic.js';
import { siteLinkResolver } from './storefrontSiteLinkTargets.js';
import { formFitsCompact } from '../../lib/storefront/storefrontFormRules.js';

/**
 * v12 phase 10c (start plan §7.2, `AGENTS.md` §1.9): the pages of «صفحه‌های سایت» as the site reads them. Only the
 * published copy of a live page goes out, never its draft; an image is named by its file key and only while the library
 * still has it with a light version; a row of products is the cards of the items on the site now. A text is checked
 * again on its way out (`safeRichDoc`), so a row changed by hand in the database still cannot send an unknown node.
 */
export type PageRecord = typeof storefrontPages.$inferSelect;
export type Images = ReadonlyMap<number, Omit<StorefrontPageImage, 'alt'>>;

const onSite = () => and(eq(storefrontPages.isDeleted, 0), isNotNull(storefrontPages.published), isNotNull(storefrontPages.publishedAt));
const notFound = () => new NotFoundError('صفحه پیدا نشد.', undefined, 'STOREFRONT_PAGE_NOT_FOUND');

/** A stored time as `2026-11-21T18:13:41.727Z` ('' when it cannot be read) */
export function isoOf(stored: string): string {
  const at = new Date(serverTimestampToUtcIso(stored) ?? '');
  return Number.isNaN(at.getTime()) ? '' : at.toISOString();
}

const summaryOf = (row: PageRecord): StorefrontPageSummary => ({
  slug: row.slug, kind: row.kind === 'base' || row.kind === 'fixed' ? row.kind : 'custom', title: row.published?.title ?? row.title,
  // a real ISO time with its zone (the column is read as UTC text without one): the site works out a day from it
  // a fixed row is words, not a page to visit by this name: it is always sent as not for a search engine, so a site
  // not yet updated (which knows no such kind and would draw it at `/pages/<name>`) at least does not have it listed
  noindex: row.published?.noindex === true || row.kind === 'fixed', updatedAt: isoOf(row.publishedAt ?? row.updatedAt),
});

/** `GET /api/storefront/v1/pages`: the pages on the site now, in the order of their addresses */
export async function publicPages(): Promise<StorefrontPageSummary[]> {
  // the fixed pages are not in this list: they are not pages to visit by this name (the site's own code has them at
  // their addresses); the site asks for each one's words by its name
  // nor is the home page (v12 phase 10e): it is at «/», and the site reads it by `GET /home`; nor a «بستهٔ بخش‌ها» (site
  // design piece 11), which has no address: a campaign page draws it
  const rows = await orm.select().from(storefrontPages).where(and(onSite(), notInArray(storefrontPages.kind, ['fixed', 'home', 'block']))).orderBy(asc(storefrontPages.slug)).limit(PAGES_MAX);
  return rows.map(summaryOf);
}

/** The live images of the library with a light version among `ids`, each by the key of its file */
export async function imagesOf(ids: readonly number[]): Promise<Images> {
  const out = new Map<number, Omit<StorefrontPageImage, 'alt'>>();
  if (ids.length === 0) return out;
  const assets = await orm.select({
    id: mediaAssets.id, sha256: mediaAssets.sha256, width: mediaAssets.width, height: mediaAssets.height, thumbBytes: mediaAssets.thumbBytes,
  }).from(mediaAssets)
    .where(and(inArray(mediaAssets.id, [...new Set(ids)]), eq(mediaAssets.isDeleted, 0), eq(mediaAssets.kind, 'image'), isNotNull(mediaAssets.lightBytes)));
  for (const a of assets) out.set(a.id, { sha256: a.sha256, width: a.width, height: a.height, thumb: a.thumbBytes !== null });
  return out;
}

export const imageOf = (images: Images, assetId: number | null, alt: string): StorefrontPageImage | null => {
  const image = assetId !== null ? images.get(assetId) : undefined;
  return image ? { ...image, alt } : null;
};

/** A text as the site gets it: checked again, and each image node named by its file (a node whose image has left is left out) */
function publicDoc(doc: RichDoc, images: Images): RichDoc {
  const safe = safeRichDoc(doc).doc;
  if (!safe) return { type: 'doc', content: [] };
  const nodes = (list: readonly RichNode[]): RichNode[] => list.flatMap((node): RichNode[] => {
    if (node.type === 'libraryImage') {
      const image = imageOf(images, typeof node.attrs?.assetId === 'number' ? node.attrs.assetId : null, String(node.attrs?.alt ?? ''));
      return image ? [{ type: 'libraryImage', attrs: { sha256: image.sha256, width: image.width, height: image.height, alt: image.alt, thumb: image.thumb ? 1 : 0 } }] : [];
    }
    return [node.content ? { ...node, content: nodes(node.content) } : node];
  });
  return { type: 'doc', content: nodes(safe.content) };
}

/** A link as it goes out: checked again like a text, so a row changed by hand cannot send another kind of address */
const linkOf = (value: unknown): string => pageLink(value) ?? '';

/** Where a link chosen as in the menus leads on the site now ('' nowhere), and whether it leaves the site */
export type HrefOf = (link: SiteLink | null) => { href: string; external: boolean };
const NO_LINKS: HrefOf = () => ({ href: '', external: false });

/** For the links a copy's parts name (a tile's, a slide's), one function that says where each leads now: read once per copy */
export async function sectionHrefs(sections: readonly PageSection[]): Promise<HrefOf> {
  const links = pageSectionLinks(sections).map(entry => entry.link);
  if (links.length === 0) return NO_LINKS;
  const resolve = await siteLinkResolver(links);
  return (link) => {
    const href = link ? resolve(link) ?? '' : '';
    return { href, external: href !== '' && link?.kind === 'url' };
  };
}

/** A part every page takes, as the site gets it; null for a part of the home page alone (`storefrontHomePublic.ts` builds those) */
export async function publicSection(section: PageSection, images: Images, hrefOf: HrefOf = NO_LINKS): Promise<StorefrontPageSection | null> {
  const { background } = section;
  switch (section.kind) {
    case 'hero':
      return {
        kind: 'hero', background, title: section.title, text: section.text, image: imageOf(images, section.imageAssetId, ''),
        buttonLabel: section.buttonLabel, buttonHref: linkOf(section.buttonHref),
      };
    case 'text':
      return { kind: 'text', background, doc: publicDoc(section.doc, images) };
    case 'textImage':
      return {
        kind: 'textImage', background, title: section.title, doc: publicDoc(section.doc, images),
        image: imageOf(images, section.imageAssetId, section.imageAlt), imageSide: section.imageSide, buttonLabel: section.buttonLabel, buttonHref: linkOf(section.buttonHref),
      };
    case 'iconCards':
      return { kind: 'iconCards', background, title: section.title, cards: section.cards.map(card => ({ icon: card.icon, title: card.title, text: card.text })) };
    case 'gallery':
      return {
        kind: 'gallery', background, title: section.title, images: section.images.flatMap(image => imageOf(images, image.assetId, image.alt) ?? []),
        // site design piece 14: a gallery saved before it is a grid with no button
        layout: section.layout === 'strip' ? 'strip' : 'grid', buttonLabel: section.buttonLabel ?? '', buttonHref: linkOf(section.buttonHref ?? ''),
      };
    case 'people':
      return {
        kind: 'people', background, title: section.title,
        // the name is written beside the photo, so the photo itself says nothing more to a screen reader
        people: section.people.map(person => ({ image: imageOf(images, person.imageAssetId, ''), name: person.name, role: person.role, contact: person.contact })),
      };
    case 'map':
      return {
        kind: 'map', background, title: section.title, image: imageOf(images, section.imageAssetId, section.title || 'نقشهٔ نشانی'), address: section.address,
        neshanUrl: linkOf(section.neshanUrl), baladUrl: linkOf(section.baladUrl), googleUrl: linkOf(section.googleUrl),
      };
    case 'products':
      return {
        // collections piece 12-3: «همهٔ محصولات کالکشن» only to a collection the site names (its products are shown either way)
        kind: 'products', background, title: section.title,
        collection: section.source === 'collection' && (await shownCollectionNames()).has(section.collection) ? section.collection : '',
        // site design piece 16: «پرفروش‌ها» sends its cards in order and nothing of the sales behind it
        products: await campaignCards(
          section.source === 'collection' ? { collection: section.collection } : section.source === 'bestsellers' ? { bestsellers: bestsellerDaysOf(section.days) } : { itemIds: section.itemIds },
          PRODUCT_ROW_MAX,
        ),
        badge: section.badge ?? '',
      };
    case 'button':
      return { kind: 'button', background, label: section.label, href: linkOf(section.href) };
    case 'form': {
      // only a form that is on the site now: a form that is off or removed leaves no trace of the part
      const form = section.formId === null ? null : await formOnSite(section.formId);
      // site design piece 14: «فشرده» only for a form that fits it now (its fields may have changed since the page was published)
      return form ? { kind: 'form', background, form, layout: section.layout === 'compact' && formFitsCompact(form.fields) ? 'compact' : 'full' } : null;
    }
    case 'shippingMethods':
      return { kind: 'shippingMethods', background, title: section.title };
    case 'faq':
      // site design piece 11: only a question with its answer (a half one is refused on publish; a copy changed by hand is not trusted)
      return { kind: 'faq', background, title: section.title, items: section.items.filter(item => item.question && item.answer).map(item => ({ question: item.question, answer: item.answer })) };
    case 'tiles': {
      // site design piece 12: a tile whose photo has left the library is left out, and a part with none left is not sent
      const tiles = section.tiles.flatMap((tile) => {
        const image = imageOf(images, tile.imageAssetId, tile.imageAlt);
        return image ? [{ image, title: tile.title, text: tile.text, ...hrefOf(tile.link) }] : [];
      });
      return tiles.length ? { kind: 'tiles', background, title: section.title, buttonLabel: section.buttonLabel, buttonHref: linkOf(section.buttonHref), tiles } : null;
    }
    case 'steps':
      return {
        kind: 'steps', background, title: section.title, buttonLabel: section.buttonLabel, buttonHref: linkOf(section.buttonHref),
        steps: section.steps.map(step => ({ image: imageOf(images, step.imageAssetId, step.imageAlt), title: step.title, text: step.text })),
      };
    case 'shopPhoto': {
      // site design piece 13: a spot whose product is off the site is left out, and the part goes with its photo and a spot or not at all
      const image = imageOf(images, section.imageAssetId, section.imageAlt);
      const cards = image ? await cardsOfItems(section.spots.map(spot => spot.itemId)) : new Map();
      const spots = section.spots.flatMap((spot) => {
        const product = cards.get(spot.itemId);
        return product ? [{ x: spot.x, y: spot.y, product }] : [];
      });
      return image && spots.length ? {
        kind: 'shopPhoto', background, title: section.title, text: section.text, image, imageSide: section.imageSide,
        buttonLabel: section.buttonLabel, buttonHref: linkOf(section.buttonHref), spots,
      } : null;
    }
    case 'video': {
      // site design piece 17: the video by its file key and its poster; a part missing either is not sent
      const poster = imageOf(images, section.posterAssetId, '');
      const video = poster ? await publicVideoOf(section.videoAssetId) : null;
      return poster && video ? { kind: 'video', background, title: section.title, caption: section.caption, video, poster, silentLoop: section.silentLoop } : null;
    }
    case 'reviews': {
      // site design piece 18: the newest accepted reviews; not sent while they are off the site or fewer than two are there
      const reviews = await pageReviews(section.count === 6 ? 6 : 3);
      return reviews.length ? { kind: 'reviews', background, title: section.title, reviews } : null;
    }
    default:
      return null;
  }
}

/**
 * One copy of a page as the site gets it: the copy on the site, or (10c, `storefrontPagePreview.service.ts`) the draft
 * for a preview link. The same building either way, so a preview shows what publishing would put on the site.
 */
export async function pageForSite(copy: PublishedPage, summary: StorefrontPageSummary): Promise<StorefrontPublicPage> {
  const sections = Array.isArray(copy.sections) ? copy.sections : [];
  const images = await imagesOf(pageAssetIds({ shareImageAssetId: copy.shareImageAssetId, sections }));
  const hrefOf = await sectionHrefs(sections);
  const out: StorefrontPageSection[] = [];
  // one after another: a row of products reads the catalog, which is kept a few seconds
  for (const section of sections) {
    const built = await publicSection(section, images, hrefOf);
    if (built) out.push(built);
  }
  return { ...summary, seoTitle: copy.seoTitle, seoDescription: copy.seoDescription, shareImage: imageOf(images, copy.shareImageAssetId, copy.title), sections: out };
}

/** `GET /api/storefront/v1/pages/:slug`: the copy on the site of one page, or the same 404 for any other address */
export async function publicPage(slug: string): Promise<StorefrontPublicPage> {
  // the home page has no address among the pages (v12 phase 10e), nor has a «بستهٔ بخش‌ها» (site design piece 11)
  const [row] = await orm.select().from(storefrontPages).where(and(onSite(), eq(storefrontPages.slug, slug), notInArray(storefrontPages.kind, ['home', 'block']))).limit(1);
  if (!row?.published) throw notFound();
  return pageForSite(row.published, summaryOf(row));
}

/** The name of an image file as the site asks for it: the content's SHA-256, `-thumb` for the small version */
export const MEDIA_FILE_NAME = /^([0-9a-f]{64})(-thumb)?\.webp$/;

/**
 * The light (or small) WEBP of an image that a page on the site now names (`storefront_content_assets`, written by
 * «انتشار»); any other file, an image of a draft among them, is the same 404
 */
export async function contentImageFile(file: string): Promise<string> {
  const match = MEDIA_FILE_NAME.exec(file);
  if (!match) throw new NotFoundError('پیدا نشد');
  const [sha256, thumb] = [match[1], Boolean(match[2])];
  const rows = await orm.select({ lightBytes: mediaAssets.lightBytes, thumbBytes: mediaAssets.thumbBytes }).from(mediaAssets)
    .innerJoin(storefrontContentAssets, eq(storefrontContentAssets.assetId, mediaAssets.id))
    .innerJoin(storefrontPages, eq(storefrontPages.id, storefrontContentAssets.contentId))
    .where(and(
      eq(mediaAssets.sha256, sha256), eq(mediaAssets.isDeleted, 0), eq(mediaAssets.kind, 'image'), isNotNull(mediaAssets.lightBytes),
      eq(storefrontContentAssets.contentKind, 'page'), eq(storefrontContentAssets.isDeleted, 0), onSite(),
    ));
  if (!rows.some(r => (thumb ? r.thumbBytes : r.lightBytes) !== null)) throw new NotFoundError('پیدا نشد');
  return mediaFilePath(sha256, thumb ? 'thumb' : 'light', 'webp');
}
