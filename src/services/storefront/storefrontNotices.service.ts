import type { Request } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { storefrontDiscountCodes, storefrontNotices } from '../../db/schema.js';
import { AppError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { businessTodayIsoDate, systemNowUtcIso } from '../../lib/businessClock.js';
import { OptimisticLockError, nextVersion } from '../../lib/occHelper.js';
import {
  NOTICES_MAX, NOTICE_KIND_TITLES, checkedNotice, emptyNotice, noticeName, noticeState, shownNotice, type NoticeProblem, type NoticeValues,
} from '../../lib/storefront/storefrontNoticeRules.js';
import type { NoticeCreateInput, NoticeDetail, NoticeList, NoticeListRow, NoticeSaveInput } from '../../lib/storefront/storefrontNoticeContracts.js';
import { siteLinkWords } from '../../lib/storefront/storefrontSiteLinks.js';
import { shownCode } from './storefrontCampaigns.service.js';
import { assetInfos, checkContentReferences, refuseNewContentImages } from './storefrontContentShared.js';
import { checkSiteLinkReferences } from './storefrontSiteLinkTargets.js';

/**
 * v12 phase 10g (package 18, V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): «اعلان‌های سایت» on the ERP side: the «نوار
 * اعلان» above every page of the site and the «پاپ‌آپ». Reading needs `site_content.view`, every change
 * `site_content.manage`. A notice is rebuilt from its known fields on every save (`checkedNotice`); it is on the site
 * only while its switch is on and today is inside its days, and a notice with nothing to read cannot be turned on, nor
 * emptied while it is on. Each change locks the row, refuses a stale version (409) and writes its audit row in the
 * same transaction. Removing a notice is a soft delete, which also takes it off the site.
 */
type NoticeRecord = typeof storefrontNotices.$inferSelect;

const AUDIT_ENTITY = 'اعلان سایت';
const NOUN = 'اعلان';
const actorOf = (req: Request) => String((req.user as { username?: string } | undefined)?.username ?? '');
const invalid = (message: string, field: string, code: string) => new ValidationError(message, { field }, code);
const refused = (problem: NoticeProblem) => invalid(problem.message, problem.field, problem.code);
const notFound = () => new NotFoundError('این اعلان پیدا نشد.', undefined, 'STOREFRONT_NOTICE_NOT_FOUND');

export const noticeValuesOf = (row: NoticeRecord): NoticeValues => ({
  kind: row.kind, title: row.title, text: row.body, color: row.color, link: row.link ?? null, linkLabel: row.linkLabel, imageAssetId: row.imageAssetId,
  discountCode: row.discountCode, scope: row.scope, delaySeconds: row.delaySeconds, startsOn: row.startsOn ?? '', endsOn: row.endsOn ?? '',
  countdown: row.countdown === 1,
});
const columnsOf = (notice: NoticeValues) => ({
  title: notice.title, body: notice.text, color: notice.color, link: notice.link, linkLabel: notice.linkLabel, imageAssetId: notice.imageAssetId,
  discountCode: notice.discountCode, scope: notice.scope, delaySeconds: notice.delaySeconds, startsOn: notice.startsOn || null, endsOn: notice.endsOn || null,
  countdown: notice.countdown ? 1 : 0,
});
/** what an audit row keeps of a notice: its words, where it leads and when it shows (a notice holds nothing of a visitor) */
const auditOf = (notice: NoticeValues) => ({ ...notice, link: notice.link ? siteLinkWords(notice.link) : '' });

/** The live notices as the rules read them, for telling which one of a kind the site shows */
const standingOf = (row: NoticeRecord) => ({ id: row.id, kind: row.kind, enabled: row.enabled === 1, startsOn: row.startsOn ?? '', endsOn: row.endsOn ?? '' });
/**
 * The pop-up in front today that is not on the site because a guest cannot use its discount code now (its id), else
 * null. The list says so by itself (review of #515, L1: it said «روی سایت» while the site showed no pop-up); the
 * pop-up behind it does not come forward meanwhile.
 */
async function heldPopupId(rows: readonly NoticeRecord[], today: string): Promise<number | null> {
  const front = shownNotice(rows.map(standingOf), 'popup', today);
  const row = front ? rows.find(r => r.id === front.id) : undefined;
  return row && row.discountCode !== '' && (await shownCode(row.discountCode)) === '' ? row.id : null;
}
function listRowOf(row: NoticeRecord, all: readonly NoticeRecord[], today: string, heldId: number | null): NoticeListRow {
  const standing = standingOf(row);
  const state = noticeState(standing, today);
  return {
    id: row.id, kind: row.kind, name: noticeName({ kind: row.kind, title: row.title, text: row.body }), enabled: standing.enabled, startsOn: standing.startsOn, endsOn: standing.endsOn,
    state: state !== 'live' ? state : row.id === heldId ? 'held' : shownNotice(all.map(standingOf), row.kind, today)?.id !== row.id ? 'behind' : state,
    updatedAt: row.updatedAt, updatedBy: row.updatedBy, version: row.version,
  };
}
/** Whether two notices are the same in every field (a link by its parts, whatever order the database keeps them in) */
const sameNotice = (a: NoticeValues, b: NoticeValues): boolean => {
  const flat = (n: NoticeValues) => JSON.stringify({ ...n, link: n.link ? Object.entries(n.link).sort(([x], [y]) => x.localeCompare(y)) : null });
  return flat(a) === flat(b);
};
const liveRows = (executor: DbExecutor) => executor.select().from(storefrontNotices).where(eq(storefrontNotices.isDeleted, 0)).orderBy(desc(storefrontNotices.id));

/** `GET /api/storefront/notices`: the shop's notices, the newest first, each with where it stands today */
export async function listNotices(executor: DbExecutor): Promise<NoticeList> {
  const [rows, today] = [await liveRows(executor), await businessTodayIsoDate()];
  const heldId = await heldPopupId(rows, today);
  return { data: rows.map(row => listRowOf(row, rows, today, heldId)), max: NOTICES_MAX, today };
}

async function detailOf(executor: DbExecutor, id: number): Promise<NoticeDetail> {
  const [rows, today] = [await liveRows(executor), await businessTodayIsoDate()];
  const row = rows.find(r => r.id === id);
  if (!row) throw notFound();
  const [image] = row.imageAssetId ? await assetInfos(executor, [row.imageAssetId]) : [];
  return {
    ...listRowOf(row, rows, today, await heldPopupId(rows, today)), notice: noticeValuesOf(row), imageTitle: image?.title ?? '', imageUsable: image?.usable ?? false,
    codeLive: row.discountCode !== '' && (await shownCode(row.discountCode)) !== '',
  };
}

/** `GET /api/storefront/notices/:id`: a notice as the editor opens it */
export const noticeDetail = (executor: DbExecutor, id: number): Promise<NoticeDetail> => detailOf(executor, id);

async function lockedRow(tx: DbExecutor, id: number, expectedVersion: number): Promise<NoticeRecord> {
  const [row] = await tx.select().from(storefrontNotices).where(and(eq(storefrontNotices.id, id), eq(storefrontNotices.isDeleted, 0))).for('update');
  if (!row) throw notFound();
  if (row.version !== expectedVersion) {
    throw new OptimisticLockError({ entityType: 'StorefrontNotice', entityId: String(id), expectedVersion, currentVersion: row.version });
  }
  return row;
}

/** Two creations never interleave: the cap reads the whole table */
const lockNotices = (tx: DbExecutor) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'storefront_notices'}))`);

/** A problem of the shared content checks, said for this screen: its own field and its own code */
async function asNoticeProblem(field: 'imageAssetId' | 'link', run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (error instanceof AppError && error.code === 'STOREFRONT_PAGE_IMAGE_FORBIDDEN') throw new AppError(error.message, 403, 'STOREFRONT_NOTICE_IMAGE_FORBIDDEN', { field });
    if (error instanceof ValidationError && error.code === 'STOREFRONT_PAGE_IMAGE_UNKNOWN') throw invalid(error.message, field, 'STOREFRONT_NOTICE_IMAGE_UNKNOWN');
    if (error instanceof ValidationError && error.code === 'STOREFRONT_PAGE_LINK_UNKNOWN') throw invalid(error.message, field, 'STOREFRONT_NOTICE_LINK_UNKNOWN');
    throw error;
  }
}

/** What a notice names is there: its image in the library, the target of its link, its discount code among «کدهای تخفیف» */
async function checkReferences(req: Request, tx: DbExecutor, notice: NoticeValues, before: NoticeRecord): Promise<void> {
  const had = before.imageAssetId ? [before.imageAssetId] : [];
  const named = notice.imageAssetId ? [notice.imageAssetId] : [];
  await asNoticeProblem('imageAssetId', () => refuseNewContentImages(req, named, had, NOUN));
  await asNoticeProblem('imageAssetId', () => checkContentReferences(tx, { assetIds: named, itemIds: [] }, had, NOUN));
  const link = notice.link;
  if (link) await asNoticeProblem('link', () => checkSiteLinkReferences(tx, [{ link, label: notice.kind === 'popup' ? 'دکمهٔ پاپ‌آپ' : 'نوار اعلان' }]));
  if (notice.discountCode && notice.discountCode !== before.discountCode) {
    const [code] = await tx.select({ id: storefrontDiscountCodes.id }).from(storefrontDiscountCodes)
      .where(and(eq(storefrontDiscountCodes.code, notice.discountCode), eq(storefrontDiscountCodes.isDeleted, 0))).limit(1);
    if (!code) throw invalid(`کد تخفیف «${notice.discountCode}» ساخته نشده است؛ نخست آن را در «کدهای تخفیف» بسازید.`, 'discountCode', 'STOREFRONT_NOTICE_CODE_UNKNOWN');
  }
}

/** `POST /api/storefront/notices`: a new, empty notice of a kind; it starts off the site */
export async function createNotice(req: Request, input: NoticeCreateInput): Promise<NoticeDetail> {
  const checked = checkedNotice(emptyNotice(input.kind), { forSite: false });
  if (checked.problem) throw refused(checked.problem);
  const notice = checked.notice;
  const id = await orm.transaction(async (tx) => {
    await lockNotices(tx);
    const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(storefrontNotices).where(eq(storefrontNotices.isDeleted, 0));
    if (total >= NOTICES_MAX) throw invalid('شمار اعلان‌ها به سقف رسیده است؛ اعلانی را که لازم نیست حذف کنید.', 'kind', 'STOREFRONT_NOTICE_TOO_MANY');
    const actor = actorOf(req);
    const [row] = await tx.insert(storefrontNotices).values({ kind: notice.kind, ...columnsOf(notice), createdBy: actor, updatedBy: actor }).returning({ id: storefrontNotices.id });
    await logActivity({
      req, tx, action: 'CREATE', entity: AUDIT_ENTITY, entityId: `notice-${row.id}`,
      description: `یک ${NOTICE_KIND_TITLES[notice.kind]} ساخته شد`, details: { after: { ...auditOf(notice), enabled: false } },
    });
    return row.id;
  });
  return detailOf(orm, id);
}

/** `PUT /api/storefront/notices/:id`: the notice's words, link and days; a notice on the site changes there at once */
export async function saveNotice(req: Request, id: number, input: NoticeSaveInput): Promise<NoticeDetail> {
  const { version, ...raw } = input;
  await orm.transaction(async (tx) => {
    const row = await lockedRow(tx, id, version);
    // a notice that is on the site must still have something to read after the save
    const checked = checkedNotice(raw, { forSite: row.enabled === 1 });
    if (checked.problem) throw refused(checked.problem);
    const notice = checked.notice;
    if (notice.kind !== row.kind) throw invalid('نوع اعلان پس از ساخت عوض نمی‌شود؛ اعلان تازه‌ای بسازید.', 'kind', 'STOREFRONT_NOTICE_KIND_FIXED');
    await checkReferences(req, tx, notice, row);
    // a save that changes nothing writes nothing: the notice's stamp stays, so the site does not show a closed bar
    // again to every visitor (review of #515, L2)
    if (sameNotice(notice, noticeValuesOf(row))) return;
    await tx.update(storefrontNotices).set({ ...columnsOf(notice), version: nextVersion(row.version), updatedBy: actorOf(req), updatedAt: systemNowUtcIso() }).where(eq(storefrontNotices.id, id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: AUDIT_ENTITY, entityId: `notice-${id}`,
      description: `${NOTICE_KIND_TITLES[notice.kind]} «${noticeName(notice)}» ذخیره شد`, details: { before: auditOf(noticeValuesOf(row)), after: auditOf(notice), enabled: row.enabled === 1 },
    });
  });
  return detailOf(orm, id);
}

/** `PUT /api/storefront/notices/:id/enabled`: «این اعلان روشن باشد», sent its target state; a repeat changes nothing */
export async function setNoticeEnabled(req: Request, id: number, enabled: boolean, version: number): Promise<NoticeDetail> {
  await orm.transaction(async (tx) => {
    const row = await lockedRow(tx, id, version);
    if ((row.enabled === 1) === enabled) return;
    const notice = noticeValuesOf(row);
    if (enabled) {
      const checked = checkedNotice(notice, { forSite: true });
      if (checked.problem) throw refused(checked.problem);
    }
    await tx.update(storefrontNotices).set({ enabled: enabled ? 1 : 0, version: nextVersion(row.version), updatedBy: actorOf(req), updatedAt: systemNowUtcIso() }).where(eq(storefrontNotices.id, id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: AUDIT_ENTITY, entityId: `notice-${id}`,
      description: `${NOTICE_KIND_TITLES[row.kind]} «${noticeName(notice)}» ${enabled ? 'روشن' : 'خاموش'} شد`,
      details: { before: { enabled: row.enabled === 1 }, after: { enabled }, startsOn: notice.startsOn, endsOn: notice.endsOn },
    });
  });
  return detailOf(orm, id);
}

/** `DELETE /api/storefront/notices/:id`: the notice is removed softly, and leaves the site if it was on it */
export async function deleteNotice(req: Request, id: number, version: number): Promise<void> {
  await orm.transaction(async (tx) => {
    const row = await lockedRow(tx, id, version);
    const notice = noticeValuesOf(row);
    await tx.update(storefrontNotices).set({ isDeleted: 1, enabled: 0, version: nextVersion(row.version), updatedBy: actorOf(req), updatedAt: systemNowUtcIso() }).where(eq(storefrontNotices.id, id));
    await logActivity({
      req, tx, action: 'DELETE', entity: AUDIT_ENTITY, entityId: `notice-${id}`,
      description: `${NOTICE_KIND_TITLES[row.kind]} «${noticeName(notice)}» حذف شد`, details: { before: auditOf(notice), wasEnabled: row.enabled === 1 },
    });
  });
}
