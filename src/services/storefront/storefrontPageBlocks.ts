import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { storefrontCampaigns, storefrontCollections, storefrontPages } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { BLOCK_SLUG_PREFIX, BLOCKS_MAX } from '../../lib/storefront/storefrontPageRules.js';
import type { StorefrontPageSection } from '../../lib/storefront/storefrontPagePublicContracts.js';
import type { CampaignsView } from '../../lib/storefront/storefrontCampaignContracts.js';
import { pageForSite } from './storefrontPagePublic.js';

/**
 * Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): «بستهٔ بخش‌ها», a row of «صفحه‌های سایت» of
 * kind 'block'. It is written, saved, published and previewed as a page, but it has no address on the site: a campaign
 * page («صفحهٔ ویژه») names one and draws the sections of its published copy, and so does a collection (site design piece
 * 15, «بخش‌های زیر محصولات»). A block a page or a collection still names is not removed.
 */

/** A new block's name: never shown, never an address; only unique among the live rows, as every page's name is */
export const newBlockSlug = (): string => `${BLOCK_SLUG_PREFIX}${randomBytes(5).toString('hex')}`;

/**
 * The campaign pages (not removed) that draw each of `pageIds`, by their titles, then (site design piece 15) the collections
 * of «کالکشن‌های سایت» that draw it under their products, as «کالکشن …»; every block when `pageIds` is not given
 */
export async function blockUses(executor: DbExecutor, pageIds?: readonly number[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (pageIds && pageIds.length === 0) return out;
  const rows = await executor.select({ pageId: storefrontCampaigns.partsPageId, title: storefrontCampaigns.title }).from(storefrontCampaigns)
    .where(and(eq(storefrontCampaigns.isDeleted, 0), pageIds ? inArray(storefrontCampaigns.partsPageId, [...pageIds]) : isNotNull(storefrontCampaigns.partsPageId)))
    .orderBy(asc(storefrontCampaigns.id));
  const collections = await executor.select({ pageId: storefrontCollections.partsPageId, name: storefrontCollections.name }).from(storefrontCollections)
    .where(pageIds ? inArray(storefrontCollections.partsPageId, [...pageIds]) : isNotNull(storefrontCollections.partsPageId))
    .orderBy(asc(storefrontCollections.name));
  for (const row of [...rows, ...collections.map(c => ({ pageId: c.pageId, title: `کالکشن ${c.name}` }))]) {
    if (row.pageId !== null) out.set(row.pageId, [...(out.get(row.pageId) ?? []), row.title]);
  }
  return out;
}

/** A block a campaign page or a collection still draws stays: the message names them */
export async function refuseUsedBlock(tx: DbExecutor, pageId: number): Promise<void> {
  const titles = (await blockUses(tx, [pageId])).get(pageId) ?? [];
  if (titles.length === 0) return;
  throw new ValidationError(
    `این بسته در ${titles.map(t => `«${t}»`).join('، ')} به کار رفته است؛ نخست آن را از «بخش‌های صفحه‌ساز» صفحهٔ ویژه یا «بخش‌های زیر محصولات» کالکشن بردارید.`,
    { field: 'id', usedBy: titles }, 'STOREFRONT_PAGE_BLOCK_IN_USE',
  );
}

/** The blocks are counted apart from the pages the shop makes */
export function refuseTooManyBlocks(live: ReadonlyArray<{ kind: string }>): void {
  if (live.filter(row => row.kind === 'block').length >= BLOCKS_MAX) {
    throw new ValidationError(`حداکثر ${BLOCKS_MAX.toLocaleString('fa-IR')} بستهٔ بخش‌ها نگه داشته می‌شود؛ بسته‌ای را که لازم نیست بردارید.`, { field: 'title' }, 'STOREFRONT_PAGE_TOO_MANY');
  }
}

/** The blocks a campaign page may name, newest first, and whether each has a copy on the site */
export async function blockOptions(executor: DbExecutor): Promise<CampaignsView['blocks']> {
  const rows = await executor.select({ id: storefrontPages.id, title: storefrontPages.title, publishedAt: storefrontPages.publishedAt }).from(storefrontPages)
    .where(and(eq(storefrontPages.kind, 'block'), eq(storefrontPages.isDeleted, 0))).orderBy(desc(storefrontPages.id)).limit(BLOCKS_MAX);
  return rows.map(row => ({ id: row.id, title: row.title, published: row.publishedAt !== null }));
}

/** A campaign page names a live block, or nothing (`pageId` null). Checked only when a save brings a new one (the sale's rule) */
export async function checkBlockReference(tx: DbExecutor, pageId: number | null, before: number | null): Promise<void> {
  if (pageId === null || pageId === before) return;
  const [row] = await tx.select({ id: storefrontPages.id }).from(storefrontPages)
    .where(and(eq(storefrontPages.id, pageId), eq(storefrontPages.kind, 'block'), eq(storefrontPages.isDeleted, 0))).for('share');
  if (!row) throw new ValidationError('بستهٔ بخش‌های انتخاب‌شده پیدا نشد؛ آن را در «صفحه‌های سایت» ببینید.', { field: 'partsPageId' }, 'STOREFRONT_CAMPAIGN_PARTS_INVALID');
}

/**
 * The sections a campaign page draws: those of the block's copy on the site, built as a page's are (the same images, links
 * and product cards). None while the block is not published, or was removed; never its draft.
 */
export async function campaignParts(pageId: number | null): Promise<StorefrontPageSection[]> {
  if (pageId === null) return [];
  const [row] = await orm.select().from(storefrontPages).where(and(
    eq(storefrontPages.id, pageId), eq(storefrontPages.kind, 'block'), eq(storefrontPages.isDeleted, 0),
    isNotNull(storefrontPages.published), isNotNull(storefrontPages.publishedAt),
  )).limit(1);
  if (!row?.published) return [];
  const copy = { ...row.published, sections: (Array.isArray(row.published.sections) ? row.published.sections : []).filter(section => !section.hidden) };
  return (await pageForSite(copy, { slug: row.slug, kind: 'custom', title: row.title, noindex: true, updatedAt: '' })).sections;
}
