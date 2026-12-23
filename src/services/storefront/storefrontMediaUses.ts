import { and, asc, eq, isNotNull, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import {
  items, mediaAssets, storefrontCampaigns, storefrontCollections, storefrontContentAssets, storefrontNews, storefrontNotices, storefrontPages, storefrontProducts,
} from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import type { MediaUse } from '../../lib/media/mediaUses.js';
import { newsAssetIds } from '../../lib/storefront/storefrontNewsRules.js';
import { noticeState } from '../../lib/storefront/storefrontNoticeRules.js';
import { pageAssetIds, pageVideoIds } from '../../lib/storefront/storefrontPageRules.js';
import { campaignOpenNow } from './storefrontCampaigns.service.js';
import { newsOnSite } from './storefrontNewsPublic.js';

/**
 * v12 (full review fixes, package 6 piece 4): every place of the site that names a file of the media library: the home
 * page, «صفحه‌های سایت» and the news (the copy on the site by `storefront_content_assets`, a draft by its own sections),
 * the collections, the «صفحه‌های ویژه», the notices, and the page of the product the image belongs to. A page or a news
 * item whose draft and copy both name the file is told once, as on the site.
 */
/** a row whose JSON holds the number at all; its own rules then say whether it names the file */
const mayName = (column: AnyColumn, assetId: number): SQL => sql`${column}::text ~ ${`(^|[^0-9])${assetId}([^0-9]|$)`}`;

/** «بستهٔ بخش‌ها» has no address of its own: it is on the site while a campaign page or a collection there draws it */
async function blockOnSite(executor: DbExecutor, pageId: number): Promise<boolean> {
  const [campaign] = await executor.select({ id: storefrontCampaigns.id }).from(storefrontCampaigns)
    .where(and(eq(storefrontCampaigns.partsPageId, pageId), campaignOpenNow())).limit(1);
  if (campaign) return true;
  const [collection] = await executor.select({ id: storefrontCollections.id }).from(storefrontCollections)
    .where(and(eq(storefrontCollections.partsPageId, pageId), eq(storefrontCollections.showOnSite, 1))).limit(1);
  return collection !== undefined;
}

async function contentUses(executor: DbExecutor, assetId: number): Promise<MediaUse[]> {
  const out: MediaUse[] = [];
  const today = await businessTodayIsoDate();
  const rows = await executor.select({ kind: storefrontContentAssets.contentKind, id: storefrontContentAssets.contentId }).from(storefrontContentAssets)
    .where(and(eq(storefrontContentAssets.assetId, assetId), eq(storefrontContentAssets.isDeleted, 0)));
  const kept = (kind: 'page' | 'news', id: number) => rows.some(row => row.kind === kind && row.id === id);

  const pages = await executor.select().from(storefrontPages).where(and(eq(storefrontPages.isDeleted, 0), or(
    eq(storefrontPages.shareImageAssetId, assetId), mayName(storefrontPages.sections, assetId),
    sql`${storefrontPages.id} IN (SELECT content_id FROM storefront_content_assets WHERE content_kind = 'page' AND asset_id = ${assetId} AND is_deleted = 0)`,
  ))).orderBy(asc(storefrontPages.id));
  for (const page of pages) {
    const copied = page.published !== null && kept('page', page.id);
    if (!copied && ![...pageAssetIds(page), ...pageVideoIds(page)].includes(assetId)) continue;
    out.push({
      kind: page.kind === 'home' || page.kind === 'block' ? page.kind : 'page', title: (copied ? page.published?.title : '') || page.title,
      onSite: copied && (page.kind !== 'block' || await blockOnSite(executor, page.id)),
    });
  }

  const news = await executor.select().from(storefrontNews).where(and(eq(storefrontNews.isDeleted, 0), or(
    eq(storefrontNews.coverAssetId, assetId), mayName(storefrontNews.sections, assetId),
    sql`${storefrontNews.id} IN (SELECT content_id FROM storefront_content_assets WHERE content_kind = 'news' AND asset_id = ${assetId} AND is_deleted = 0)`,
  ))).orderBy(asc(storefrontNews.id));
  const newsOn = news.length > 0 && await newsOnSite(executor);
  for (const item of news) {
    const copied = item.published !== null && kept('news', item.id);
    if (!copied && !newsAssetIds(item).includes(assetId)) continue;
    // a news item published for a later day is not on the site yet
    out.push({ kind: 'news', title: (copied ? item.published?.title : '') || item.title, onSite: copied && newsOn && item.publishedDate !== null && item.publishedDate <= today });
  }
  return out;
}

export async function storefrontMediaUses(executor: DbExecutor, assetId: number): Promise<MediaUse[]> {
  const out = await contentUses(executor, assetId);
  const collections = await executor.select({ name: storefrontCollections.name, showOnSite: storefrontCollections.showOnSite }).from(storefrontCollections)
    .where(or(eq(storefrontCollections.imageAssetId, assetId), eq(storefrontCollections.mobileImageAssetId, assetId), eq(storefrontCollections.gridImageAssetId, assetId)))
    .orderBy(asc(storefrontCollections.id));
  for (const row of collections) out.push({ kind: 'collection', title: row.name, onSite: row.showOnSite === 1 });

  const campaigns = await executor.select({ title: storefrontCampaigns.title, open: sql<boolean>`(${campaignOpenNow()})` }).from(storefrontCampaigns)
    .where(and(eq(storefrontCampaigns.isDeleted, 0), eq(storefrontCampaigns.heroAssetId, assetId))).orderBy(asc(storefrontCampaigns.id));
  for (const row of campaigns) out.push({ kind: 'campaign', title: row.title, onSite: row.open === true });

  const today = await businessTodayIsoDate();
  const notices = await executor.select().from(storefrontNotices)
    .where(and(eq(storefrontNotices.isDeleted, 0), eq(storefrontNotices.imageAssetId, assetId))).orderBy(asc(storefrontNotices.id));
  for (const row of notices) {
    const state = noticeState({ enabled: row.enabled === 1, startsOn: row.startsOn ?? '', endsOn: row.endsOn ?? '' }, today);
    out.push({ kind: 'notice', title: row.title || row.body.slice(0, 40), onSite: state === 'live' });
  }

  // the same images the product's page shows (`imagesOf`)
  const products = await executor.select({ name: items.name }).from(mediaAssets)
    .innerJoin(items, eq(items.id, mediaAssets.itemId)).innerJoin(storefrontProducts, eq(storefrontProducts.itemId, items.id))
    .where(and(eq(mediaAssets.id, assetId), eq(mediaAssets.kind, 'image'), isNotNull(mediaAssets.lightBytes), eq(items.isDeleted, 0), eq(items.type, 'product'), eq(storefrontProducts.isPublished, 1)));
  for (const row of products) out.push({ kind: 'product', title: row.name, onSite: true });
  return out;
}
