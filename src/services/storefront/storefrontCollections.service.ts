import type { Request } from 'express';
import { and, asc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { items, mediaAssets, storefrontCollections } from '../../db/schema.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';
import { OptimisticLockError, nextVersion } from '../../lib/occHelper.js';
import {
  COLLECTION_OTHERS_MAX, COLLECTION_TEXTS_MAX, byCollectionPlace, checkedCollectionText, collectionTextShows, type CollectionHeaderStyle, type CollectionTextValues,
} from '../../lib/storefront/storefrontCollectionRules.js';
import type {
  CollectionTextList, CollectionTextRow, CollectionTextSaveInput, StorefrontCollectionPage, StorefrontCollectionText,
} from '../../lib/storefront/storefrontCollectionContracts.js';
import { blockOptions, campaignParts, checkBlockReference } from './storefrontPageBlocks.js';
import { NO_SALES, catalogItems, publicItemsOnSale } from './storefrontCatalog.service.js';
import { assetInfos, checkContentReferences, refuseNewContentImages } from './storefrontContentShared.js';
import { MEDIA_FILE_NAME, imageOf, imagesOf } from './storefrontPagePublic.js';
import { pageLinkTargets } from './storefrontPageLinks.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';
import { collectionPlaceOrder } from './storefrontCollectionPlaces.js';
import { forgetOnSale } from './storefrontOnSaleCache.js';

/**
 * v12 phase 10e (package 18, V12_SITE_NEXT_START_PLAN.md §7.2): «متن و تصویر کالکشن‌ها». A collection is a name on the
 * items; its own words (an introduction, an image, a link «آشنایی بیشتر») are one row found by that name. Reading needs
 * `site_content.view`, saving `site_content.manage` (a new image also `media.view`); a save locks the row, refuses a
 * stale version (409) and writes its audit row in the same transaction. The site reads the words of a collection only
 * while the collection has an item on the site, and only what a visitor sees.
 */
type CollectionRecord = typeof storefrontCollections.$inferSelect;

const AUDIT_ENTITY = 'کالکشن سایت';
const NOUN = 'کالکشن';
const actorOf = (req: Request) => String((req.user as { username?: string } | undefined)?.username ?? '');
const valuesOf = (row: CollectionRecord): CollectionTextValues => ({
  name: row.name, intro: row.intro, imageAssetId: row.imageAssetId, imageAlt: row.imageAlt, morePageId: row.morePageId,
  headerStyle: row.headerStyle === 'small' ? 'small' : 'large', mobileImageAssetId: row.mobileImageAssetId, gridImageAssetId: row.gridImageAssetId,
  gridImageAlt: row.gridImageAlt, gridCaption: row.gridCaption, partsPageId: row.partsPageId,
  showOnSite: row.showOnSite !== 0, sortOrder: row.sortOrder,
});
/** the images a row names: its own, the phone's crop and «عکس میان محصولات» */
const imageIdsOf = (values: Pick<CollectionTextValues, 'imageAssetId' | 'mobileImageAssetId' | 'gridImageAssetId'>): number[] => (
  [values.imageAssetId, values.mobileImageAssetId, values.gridImageAssetId].flatMap(id => id ?? [])
);
/**
 * site design piece 15 and collections piece 12-3: the fields a save may leave out (a caller made before the piece); a
 * left-out one keeps what is saved
 */
const OPTIONAL_FIELDS = ['headerStyle', 'mobileImageAssetId', 'gridImageAssetId', 'gridImageAlt', 'gridCaption', 'partsPageId', 'showOnSite', 'sortOrder'] as const;
/** the names asked for in one read of the site; a shop has tens of collections, never thousands */
const COLLECTION_NAMES_ON_SITE_MAX = 5000;
const stale = (name: string, expectedVersion: number, currentVersion: number) => new OptimisticLockError({ entityType: 'StorefrontCollection', entityId: name, expectedVersion, currentVersion });

/** How many items of each collection are on the site now */
function countsOf(onSale: ReadonlyArray<{ collections: readonly string[] }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of onSale) for (const name of new Set(item.collections)) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  return counts;
}

/** How many live products of the ERP carry each name, on the site or not (collections in bulk, §12) */
async function totalsOf(executor: DbExecutor): Promise<Map<string, number>> {
  const rows = await executor.execute(sql`
    SELECT c.name AS name, count(DISTINCT ${items.id})::int AS total FROM ${items}, unnest(${items.collections}) AS c(name)
     WHERE ${items.isDeleted} = 0 AND ${items.type} = 'product' AND btrim(c.name) <> '' GROUP BY c.name`);
  return new Map((rows.rows as Array<{ name: string; total: number }>).map(row => [row.name, Number(row.total)]));
}

/** The rows of the screen for some names, each with its saved words (if any) and what the image and the page are now */
async function rowsFor(executor: DbExecutor, names: readonly string[], counts: ReadonlyMap<string, number>, totals: ReadonlyMap<string, number>): Promise<CollectionTextRow[]> {
  if (names.length === 0) return [];
  const rows = await executor.select().from(storefrontCollections).where(inArray(storefrontCollections.name, [...names]));
  const saved = new Map(rows.map(row => [row.name, row]));
  const images = new Map((await assetInfos(executor, rows.flatMap(row => imageIdsOf(row)))).map(asset => [asset.assetId, asset]));
  const pages = await pageLinkTargets(executor, rows.flatMap(row => row.morePageId ?? []));
  return names.map((name): CollectionTextRow => {
    const row = saved.get(name);
    const image = row?.imageAssetId ? images.get(row.imageAssetId) : undefined;
    const mobile = row?.mobileImageAssetId ? images.get(row.mobileImageAssetId) : undefined;
    const grid = row?.gridImageAssetId ? images.get(row.gridImageAssetId) : undefined;
    const page = row?.morePageId ? pages.get(row.morePageId) : undefined;
    return {
      name, intro: row?.intro ?? '', imageAssetId: row?.imageAssetId ?? null, imageAlt: row?.imageAlt ?? '', morePageId: row?.morePageId ?? null,
      headerStyle: row?.headerStyle === 'small' ? 'small' : 'large', mobileImageAssetId: row?.mobileImageAssetId ?? null, gridImageAssetId: row?.gridImageAssetId ?? null,
      gridImageAlt: row?.gridImageAlt ?? '', gridCaption: row?.gridCaption ?? '', partsPageId: row?.partsPageId ?? null,
      showOnSite: row ? row.showOnSite !== 0 : true, sortOrder: row?.sortOrder ?? 0,
      count: counts.get(name) ?? 0, total: totals.get(name) ?? 0, imageTitle: image?.title ?? '', imageUsable: image?.usable ?? false, morePageTitle: page?.title ?? '', morePageLive: page?.live ?? false,
      mobileImageTitle: mobile?.title ?? '', mobileImageUsable: mobile?.usable ?? false, gridImageTitle: grid?.title ?? '', gridImageUsable: grid?.usable ?? false,
      version: row?.version ?? 0,
    };
  });
}

/**
 * `GET /api/storefront/collections`: every collection with an item on the site, every collection a live product carries
 * (§12: a collection being filled before its products go on the site), and every collection that has words, with those words
 */
export async function listCollectionTexts(executor: DbExecutor): Promise<CollectionTextList> {
  const counts = countsOf(await catalogItems(executor, await storefrontSettingValues(executor), NO_SALES));
  const totals = await totalsOf(executor);
  const byName = (a: string, b: string) => a.localeCompare(b, 'fa');
  // collections piece 12-3: those with products in the order of the site's lists («ترتیب نمایش», then by name)
  const byPlace = await collectionPlaceOrder(executor);
  // the collections with a page on the site first, then those with products not on the site yet, then those whose
  // items have all gone (their words are kept); the ceiling cuts the last kind first (10e review: it was applied
  // before the kinds were told apart)
  const offSite = [...totals.keys()].filter(name => !counts.has(name));
  const known = new Set([...counts.keys(), ...offSite]);
  const written = (await executor.select({ name: storefrontCollections.name }).from(storefrontCollections)).map(row => row.name).filter(name => !known.has(name));
  const names = [...[...counts.keys()].sort(byPlace), ...offSite.sort(byPlace), ...written.sort(byName)].slice(0, COLLECTION_TEXTS_MAX);
  const pages = await pageLinkTargets(executor);
  return {
    data: await rowsFor(executor, names, counts, totals), pages: [...pages].map(([id, page]) => ({ id, title: page.title, live: page.live })),
    blocks: await blockOptions(executor),
  };
}

/** An image problem of the shared content checks, said for this form: its own field and its own code */
async function imageChecks(run: () => Promise<void>, field: keyof CollectionTextValues = 'imageAssetId'): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ForbiddenError && error.code === 'STOREFRONT_PAGE_IMAGE_FORBIDDEN') throw new ForbiddenError(error.message, { field }, 'STOREFRONT_COLLECTION_IMAGE_FORBIDDEN');
    if (error instanceof ValidationError && error.code === 'STOREFRONT_PAGE_IMAGE_UNKNOWN') throw new ValidationError(error.message, { field }, 'STOREFRONT_COLLECTION_IMAGE_UNKNOWN');
    if (error instanceof ValidationError && error.code === 'STOREFRONT_CAMPAIGN_PARTS_INVALID') throw new ValidationError(error.message, { field: 'partsPageId' }, 'STOREFRONT_COLLECTION_PARTS_INVALID');
    throw error;
  }
}

/** `PUT /api/storefront/collections`: the words of one collection, under its version (0 = nothing saved for it yet) */
export async function saveCollectionText(req: Request, input: CollectionTextSaveInput): Promise<CollectionTextRow> {
  const { version, ...raw } = input;
  const first = checkedCollectionText(raw);
  if (first.problem) throw new ValidationError(first.problem.message, { field: first.problem.field }, first.problem.code);
  const saved = await orm.transaction(async (tx) => {
    const [row] = await tx.select().from(storefrontCollections).where(eq(storefrontCollections.name, first.values.name)).for('update');
    if ((row?.version ?? 0) !== version) throw stale(first.values.name, version, row?.version ?? 0);
    // site design piece 15 and piece 12-3: a field the request left out keeps what is saved (a caller made before the
    // piece changes none of it)
    const kept: Record<string, unknown> = { ...raw };
    if (row) for (const key of OPTIONAL_FIELDS) if ((raw as Record<string, unknown>)[key] === undefined) kept[key] = valuesOf(row)[key];
    // the phone's crop belongs to the image it was cut from: a new image leaves the saved crop behind
    if (row && raw.mobileImageAssetId === undefined && first.values.imageAssetId !== row.imageAssetId) kept.mobileImageAssetId = null;
    const checked = checkedCollectionText(kept);
    if (checked.problem) throw new ValidationError(checked.problem.message, { field: checked.problem.field }, checked.problem.code);
    const values = checked.values;
    const had = row ? imageIdsOf(row) : [];
    for (const field of ['imageAssetId', 'mobileImageAssetId', 'gridImageAssetId'] as const) {
      const named = values[field] ? [values[field]] : [];
      await imageChecks(() => refuseNewContentImages(req, named, had, NOUN), field);
      await imageChecks(() => checkContentReferences(tx, { assetIds: named, itemIds: [] }, had, NOUN), field);
    }
    // «بخش‌های زیر محصولات» names a live «بستهٔ بخش‌ها», checked only when a save brings a new one (a campaign page's rule)
    await imageChecks(() => checkBlockReference(tx, values.partsPageId, row?.partsPageId ?? null), 'partsPageId');
    if (values.morePageId !== null && values.morePageId !== row?.morePageId && !(await pageLinkTargets(tx, [values.morePageId])).has(values.morePageId)) {
      throw new ValidationError('صفحه‌ای که برای «آشنایی بیشتر» برگزیده‌اید در «صفحه‌های سایت» نیست (حذف شده یا از صفحه‌های پایه است)؛ صفحهٔ دیگری برگزینید.', { field: 'morePageId' }, 'STOREFRONT_COLLECTION_PAGE_UNKNOWN');
    }
    const counts = countsOf(await catalogItems(tx, await storefrontSettingValues(tx), NO_SALES));
    const totals = await totalsOf(tx);
    const answer = async () => (await rowsFor(tx, [values.name], counts, totals))[0];
    const actor = actorOf(req);
    if (!row) {
      // a collection is one of the names the live products carry now (§12: on the site or not yet), or one that already
      // has words: no row is made for any other name
      if (!totals.has(values.name) && !counts.has(values.name)) throw new NotFoundError('هیچ محصولی این کالکشن را ندارد.', undefined, 'STOREFRONT_COLLECTION_NOT_FOUND');
      // nothing written: nothing to keep yet (10e review: an empty save made an empty row); piece 12-3: a collection kept
      // off the site or given an order is something written
      if (!collectionTextShows(values) && values.morePageId === null && values.headerStyle === 'large' && values.showOnSite && values.sortOrder === 0) return answer();
      const [made] = await tx.insert(storefrontCollections).values({ ...values, showOnSite: values.showOnSite ? 1 : 0, createdBy: actor, updatedBy: actor })
        .onConflictDoNothing().returning({ id: storefrontCollections.id });
      // another request made the row first: this one read no row, so its version is stale
      if (!made) throw stale(values.name, version, 1);
      await logActivity({ req, tx, action: 'CREATE', entity: AUDIT_ENTITY, entityId: `collection-${made.id}`, description: `متن و تصویر کالکشن «${values.name}» نوشته شد${values.showOnSite ? '' : '؛ از سایت پنهان شد'}`, details: { after: values } });
      return answer();
    }
    const before = valuesOf(row);
    if (JSON.stringify(before) === JSON.stringify(values)) return answer();
    await tx.update(storefrontCollections).set({
      intro: values.intro, imageAssetId: values.imageAssetId, imageAlt: values.imageAlt, morePageId: values.morePageId,
      headerStyle: values.headerStyle, mobileImageAssetId: values.mobileImageAssetId, gridImageAssetId: values.gridImageAssetId,
      gridImageAlt: values.gridImageAlt, gridCaption: values.gridCaption, partsPageId: values.partsPageId,
      showOnSite: values.showOnSite ? 1 : 0, sortOrder: values.sortOrder,
      version: nextVersion(row.version), updatedBy: actor, updatedAt: systemNowUtcIso(),
    }).where(eq(storefrontCollections.id, row.id));
    // piece 12-3: a change of the collection's place on the site is said in so many words
    const place = before.showOnSite === values.showOnSite ? '' : values.showOnSite ? '؛ روی سایت نمایش داده می‌شود' : '؛ از سایت پنهان شد';
    await logActivity({ req, tx, action: 'UPDATE', entity: AUDIT_ENTITY, entityId: `collection-${row.id}`, description: `متن و تصویر کالکشن «${values.name}» ذخیره شد${place}`, details: { before, after: values } });
    return answer();
  });
  // collections piece 12-3: the site's kept list of items carries the collections it may name, so a collection hidden or
  // shown again is read afresh at once (as a publish is)
  forgetOnSale();
  return saved;
}

/** `GET /api/storefront/v1/collections`: the words of each collection that has an item on the site now and something to show */
export async function publicCollectionTexts(): Promise<StorefrontCollectionText[]> {
  // collections piece 12-3: only the collections shown on the site (those with «نمایش در سایت» off are never named)
  const onSite = new Set((await publicItemsOnSale()).flatMap(item => item.shownCollections));
  if (onSite.size === 0) return [];
  // by the names on the site (10e review: a ceiling on the whole table would drop the newest rows first, on the site or not)
  const rows = (await orm.select().from(storefrontCollections).where(inArray(storefrontCollections.name, [...onSite].slice(0, COLLECTION_NAMES_ON_SITE_MAX)))
    .orderBy(asc(storefrontCollections.id)).limit(COLLECTION_TEXTS_MAX)).filter(row => collectionTextShows(row));
  const images = await imagesOf(rows.flatMap(row => row.imageAssetId ?? []));
  const pages = await pageLinkTargets(orm, rows.flatMap(row => row.morePageId ?? []));
  return rows.flatMap((row): StorefrontCollectionText[] => {
    const image = imageOf(images, row.imageAssetId, row.imageAlt || `کالکشن ${row.name}`);
    // the image has left the library and there is no text: nothing is left to show
    if (!image && row.intro === '') return [];
    const page = row.morePageId !== null ? pages.get(row.morePageId) : undefined;
    return [{ name: row.name, intro: row.intro, image, moreHref: page?.live ? page.href : '' }];
  });
}

/**
 * `GET /api/storefront/v1/collections/:name` (site design piece 15): the page of one collection that has an item on the
 * site now, whether or not the shop wrote anything for it (its «کالکشن‌های دیگر» are shown either way); null for any other
 */
export async function publicCollectionPage(name: string): Promise<StorefrontCollectionPage | null> {
  // collections piece 12-3: a collection with «نمایش در سایت» off has no page, and is none of «کالکشن‌های دیگر»
  const onSite = new Set((await publicItemsOnSale()).flatMap(item => item.shownCollections).filter(Boolean));
  if (!onSite.has(name)) return null;
  const [row] = await orm.select().from(storefrontCollections).where(eq(storefrontCollections.name, name)).limit(1);
  // the others: collections on the site now whose own image can be shown, by «ترتیب نمایش» then by name (piece 12-3), the first four
  const otherRows = (await orm.select().from(storefrontCollections)
    .where(and(inArray(storefrontCollections.name, [...onSite].slice(0, COLLECTION_NAMES_ON_SITE_MAX)), isNotNull(storefrontCollections.imageAssetId)))
    .orderBy(asc(storefrontCollections.id)).limit(COLLECTION_TEXTS_MAX)).filter(r => r.name !== name);
  const byPlace = byCollectionPlace(new Map(otherRows.map(r => [r.name, r.sortOrder])));
  otherRows.sort((a, b) => byPlace(a.name, b.name));
  const images = await imagesOf([...(row ? imageIdsOf(row) : []), ...otherRows.flatMap(r => r.imageAssetId ?? [])]);
  const others = otherRows.flatMap(r => {
    const image = imageOf(images, r.imageAssetId, r.imageAlt || `کالکشن ${r.name}`);
    return image ? [{ name: r.name, image }] : [];
  }).slice(0, COLLECTION_OTHERS_MAX);
  const image = row ? imageOf(images, row.imageAssetId, row.imageAlt || `کالکشن ${row.name}`) : null;
  const page = row?.morePageId != null ? (await pageLinkTargets(orm, [row.morePageId])).get(row.morePageId) : undefined;
  const gridImage = row ? imageOf(images, row.gridImageAssetId, row.gridImageAlt || row.gridCaption) : null;
  const headerStyle: CollectionHeaderStyle = row?.headerStyle === 'small' ? 'small' : 'large';
  return {
    name, intro: row?.intro ?? '', image, moreHref: page?.live && (image || row?.intro) ? page.href : '', headerStyle,
    // the phone's crop belongs to the image and the large head: without either it is not sent
    mobileImage: row && image && headerStyle === 'large' ? imageOf(images, row.mobileImageAssetId, row.imageAlt || `کالکشن ${row.name}`) : null,
    gridImage, gridCaption: gridImage ? row?.gridCaption ?? '' : '',
    parts: await campaignParts(row?.partsPageId ?? null), others,
  };
}

/**
 * The light (or small) WEBP of the image of a collection that has an item on the site now; any other file (the image
 * of a collection whose items have left the site among them) is the same 404. Site design piece 15: its phone's crop and
 * «عکس میان محصولات» too.
 */
export async function collectionImageFile(file: string): Promise<string> {
  const match = MEDIA_FILE_NAME.exec(file);
  const notFound = new NotFoundError('پیدا نشد');
  if (!match) throw notFound;
  const [sha256, thumb] = [match[1], Boolean(match[2])];
  const rows = await orm.select({ name: storefrontCollections.name, lightBytes: mediaAssets.lightBytes, thumbBytes: mediaAssets.thumbBytes }).from(mediaAssets)
    .innerJoin(storefrontCollections, or(
      eq(storefrontCollections.imageAssetId, mediaAssets.id), eq(storefrontCollections.mobileImageAssetId, mediaAssets.id), eq(storefrontCollections.gridImageAssetId, mediaAssets.id),
    ))
    .where(and(eq(mediaAssets.sha256, sha256), eq(mediaAssets.isDeleted, 0), eq(mediaAssets.kind, 'image'), isNotNull(mediaAssets.lightBytes)));
  const held = rows.filter(row => (thumb ? row.thumbBytes : row.lightBytes) !== null);
  if (held.length === 0) throw notFound;
  const onSite = new Set((await publicItemsOnSale()).flatMap(item => item.shownCollections));
  if (!held.some(row => onSite.has(row.name))) throw notFound;
  return mediaFilePath(sha256, thumb ? 'thumb' : 'light', 'webp');
}
