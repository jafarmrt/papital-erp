import { and, count, desc, eq, inArray, isNotNull, isNull, lte, or, type SQL } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { items, mediaAssets, mediaSections, storefrontContentAssets, storefrontPages } from '../../db/schema.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';
import { foldedContains } from '../../lib/search/searchSql.js';
import { VIDEO_MAX_BYTES, VIDEO_MAX_SECONDS, VIDEO_MIME, videoProblem, type VideoFacts } from '../../lib/storefront/storefrontPageVideo.js';
import type { PageVideoInfo, PageVideoOptionPage } from '../../lib/storefront/storefrontPageContracts.js';

/**
 * Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13): the videos of «فیلم کوتاه» parts on the ERP
 * side. A video is a file of the media library like an image, but it is checked and served by its own rules
 * (`videoProblem`: an mp4 of at most 30 MB and 60 seconds) and through its own route: the site reads
 * `GET /api/storefront/v1/videos/<sha256>.mp4`, which answers only the original file of a video that a page on the site
 * now names (the rows of `storefront_content_assets`, as for its images). No id of the library leaves: the site knows a
 * video by its file key.
 */
export const VIDEO_FILE_NAME = /^([0-9a-f]{64})\.mp4$/;
export const VIDEO_OPTIONS_PAGE_MAX = 48;

type VideoRow = VideoFacts & { id: number; title: string; sha256: string; width: number | null; height: number | null };

async function videoRows(executor: DbExecutor, ids: readonly number[]): Promise<Map<number, VideoRow>> {
  if (ids.length === 0) return new Map();
  const rows = await executor.select({
    id: mediaAssets.id, title: mediaAssets.title, originalName: mediaAssets.originalName, kind: mediaAssets.kind, mimeType: mediaAssets.mimeType,
    sizeBytes: mediaAssets.sizeBytes, durationSeconds: mediaAssets.durationSeconds, isDeleted: mediaAssets.isDeleted, sha256: mediaAssets.sha256,
    width: mediaAssets.width, height: mediaAssets.height,
  }).from(mediaAssets).where(inArray(mediaAssets.id, [...new Set(ids)]));
  return new Map(rows.map(r => [r.id, { ...r, title: r.title || r.originalName }]));
}

/** The videos a page names, as its builder shows them */
export async function videoInfos(executor: DbExecutor, ids: readonly number[]): Promise<PageVideoInfo[]> {
  const rows = await videoRows(executor, ids);
  return ids.map((assetId) => {
    const row = rows.get(assetId);
    return { assetId, title: row?.title ?? '', problem: videoProblem(row) ?? '' };
  });
}

/**
 * The videos a page names fit the site. `mayKeep` names the videos the page already had, which a draft may go on naming
 * after they stopped fitting (so the colleague can open the page and replace them), though a published page may not.
 */
export async function checkPageVideos(tx: DbExecutor, ids: readonly number[], mayKeep: readonly number[]): Promise<void> {
  const rows = await videoRows(tx, ids);
  for (const assetId of ids) {
    const problem = videoProblem(rows.get(assetId));
    if (problem && !mayKeep.includes(assetId)) {
      throw new ValidationError(`فیلم یکی از بخش‌های «فیلم کوتاه»: ${problem}`, { field: 'sections', assetId }, 'STOREFRONT_PAGE_VIDEO_UNFIT');
    }
  }
}

/** A video the site may draw now, by the key of its file; null when it has left the library or no longer fits */
export async function publicVideoOf(assetId: number | null): Promise<{ sha256: string; width: number | null; height: number | null } | null> {
  if (assetId === null) return null;
  const row = (await videoRows(orm, [assetId])).get(assetId);
  return row && videoProblem(row) === null ? { sha256: row.sha256, width: row.width, height: row.height } : null;
}

/** The library's videos that fit a page, newest first (the list the builder opens; it needs «مشاهده کتابخانه تصاویر») */
export async function videoOptions(query: { q: string; page: number; limit: number }): Promise<PageVideoOptionPage> {
  const page = Math.max(1, query.page);
  const limit = Math.min(VIDEO_OPTIONS_PAGE_MAX, Math.max(1, query.limit));
  const conditions: SQL[] = [
    eq(mediaAssets.isDeleted, 0), eq(mediaAssets.kind, 'video'), eq(mediaAssets.mimeType, VIDEO_MIME), lte(mediaAssets.sizeBytes, VIDEO_MAX_BYTES),
    or(isNull(mediaAssets.durationSeconds), lte(mediaAssets.durationSeconds, VIDEO_MAX_SECONDS)) as SQL,
  ];
  const searched = foldedContains([mediaAssets.title, mediaAssets.originalName, items.code, items.name], query.q);
  if (searched) conditions.push(searched);
  const where = and(...conditions);
  const [{ n }] = await orm.select({ n: count() }).from(mediaAssets).leftJoin(items, eq(items.id, mediaAssets.itemId)).where(where);
  const rows = await orm.select({
    id: mediaAssets.id, title: mediaAssets.title, originalName: mediaAssets.originalName, section: mediaSections.title, itemCode: items.code,
    sizeBytes: mediaAssets.sizeBytes, durationSeconds: mediaAssets.durationSeconds, thumbBytes: mediaAssets.thumbBytes,
  }).from(mediaAssets)
    .innerJoin(mediaSections, eq(mediaSections.id, mediaAssets.sectionId))
    .leftJoin(items, eq(items.id, mediaAssets.itemId))
    .where(where).orderBy(desc(mediaAssets.id)).limit(limit).offset((page - 1) * limit);
  return {
    data: rows.map(r => ({
      id: r.id, title: r.title || r.originalName, section: r.section, itemCode: r.itemCode ?? '', sizeBytes: r.sizeBytes,
      durationSeconds: r.durationSeconds, hasThumb: r.thumbBytes !== null,
    })),
    total: Number(n), page, limit,
  };
}

/** The original file of a fitting video among `ids` whose file key is `file`'s; the same 404 for any other */
export async function videoFileAmong(ids: readonly number[], file: string): Promise<string> {
  const match = VIDEO_FILE_NAME.exec(file);
  if (!match || ids.length === 0) throw new NotFoundError('پیدا نشد');
  const rows = [...(await videoRows(orm, ids)).values()];
  if (!rows.some(row => row.sha256 === match[1] && videoProblem(row) === null)) throw new NotFoundError('پیدا نشد');
  return mediaFilePath(match[1], 'original', 'mp4');
}

/**
 * `GET /api/storefront/v1/videos/:file`: a video a page on the site now names (a page, the home page or a «بستهٔ بخش‌ها»,
 * whose published copy shows the part); a video of a draft, or of a part switched off, is the same 404 as a file that
 * does not exist
 */
export async function contentVideoFile(file: string): Promise<string> {
  const match = VIDEO_FILE_NAME.exec(file);
  if (!match) throw new NotFoundError('پیدا نشد');
  const rows = await orm.selectDistinct({ id: mediaAssets.id }).from(mediaAssets)
    .innerJoin(storefrontContentAssets, eq(storefrontContentAssets.assetId, mediaAssets.id))
    .innerJoin(storefrontPages, eq(storefrontPages.id, storefrontContentAssets.contentId))
    .where(and(
      eq(mediaAssets.sha256, match[1]), eq(mediaAssets.isDeleted, 0), eq(mediaAssets.kind, 'video'),
      eq(storefrontContentAssets.contentKind, 'page'), eq(storefrontContentAssets.isDeleted, 0),
      eq(storefrontPages.isDeleted, 0), isNotNull(storefrontPages.published), isNotNull(storefrontPages.publishedAt),
    ));
  return videoFileAmong(rows.map(r => r.id), file);
}
