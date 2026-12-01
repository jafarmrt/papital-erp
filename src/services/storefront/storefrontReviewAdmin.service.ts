import type { Request } from 'express';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { items, storefrontBuyerAccounts, storefrontOrders, storefrontReviews } from '../../db/schema.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { OptimisticLockError, nextVersion } from '../../lib/occHelper.js';
import {
  REVIEWS_ADMIN_PAGE_SIZE, REVIEW_REPLY_MAX, REVIEW_STATUSES, REVIEW_STATUS_TITLES, cleanReviewText, isReviewStatus,
  type ReviewAdminList, type ReviewAdminRow, type ReviewDecision, type ReviewStatus,
} from '../../lib/storefront/storefrontReviewContracts.js';
import { reviewsOn } from './storefrontReviewSwitch.js';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): «نظرهای خریداران» in the ERP. `site_reviews.view` reads the
 * reviews (with the account's name and the order each stands on, for the colleague only); `site_reviews.manage` accepts
 * or rejects one and writes «پاسخ پاپیتال», each under the review's version with its audit row. A colleague never changes
 * a buyer's stars or words. A review the buyer removed is not listed. The audit log never holds the buyer's text or the
 * reply's.
 */
type ReviewRecord = typeof storefrontReviews.$inferSelect;

const AUDIT_ENTITY = 'نظر خریدار سایت';
const actorOf = (req: Request) => String((req.user as { username?: string } | undefined)?.username ?? '');
const notFound = () => new NotFoundError('این نظر پیدا نشد.', undefined, 'STOREFRONT_REVIEW_NOT_FOUND');
const live = eq(storefrontReviews.isDeleted, 0);

/** `GET /api/storefront/reviews`: the reviews, the newest first, a page at a time, of one status or of all */
export async function listReviews(executor: DbExecutor, query: { page: number; status: ReviewStatus | null; id?: number | null }): Promise<ReviewAdminList> {
  const grouped = await executor.select({ status: storefrontReviews.status, count: sql<number>`count(*)::int` }).from(storefrontReviews).where(live).groupBy(storefrontReviews.status);
  const counts = Object.fromEntries(REVIEW_STATUSES.map(status => [status, grouped.find(g => g.status === status)?.count ?? 0])) as Record<ReviewStatus, number>;
  let filter: SQL = query.status ? and(live, eq(storefrontReviews.status, query.status)) as SQL : live;
  if (query.id) filter = and(live, eq(storefrontReviews.id, query.id)) as SQL;
  const rows = await executor.select({
    review: storefrontReviews, sku: items.code, accountName: storefrontBuyerAccounts.name, orderNumber: storefrontOrders.orderNumber,
  }).from(storefrontReviews)
    .innerJoin(items, eq(items.id, storefrontReviews.itemId))
    .innerJoin(storefrontBuyerAccounts, eq(storefrontBuyerAccounts.id, storefrontReviews.accountId))
    .innerJoin(storefrontOrders, eq(storefrontOrders.id, storefrontReviews.orderId))
    .where(filter).orderBy(desc(storefrontReviews.writtenAt), desc(storefrontReviews.id))
    .limit(REVIEWS_ADMIN_PAGE_SIZE).offset((query.page - 1) * REVIEWS_ADMIN_PAGE_SIZE);
  const total = query.id ? rows.length : query.status ? counts[query.status] : REVIEW_STATUSES.reduce((sum, status) => sum + counts[status], 0);
  return {
    data: rows.map(r => rowOf(r.review, r.sku, r.accountName, r.orderNumber)), total, page: query.page, pageSize: REVIEWS_ADMIN_PAGE_SIZE, counts,
    siteOn: await reviewsOn(executor),
  };
}

const rowOf = (row: ReviewRecord, sku: string, accountName: string, orderNumber: string): ReviewAdminRow => ({
  id: row.id, itemId: row.itemId, productName: row.productName, sku, stars: row.stars, text: row.body, displayName: row.displayName,
  accountName, orderNumber, status: isReviewStatus(row.status) ? row.status : 'pending', reply: row.reply, decidedBy: row.decidedBy,
  decidedAt: row.decidedAt ?? '', repliedBy: row.repliedBy, writtenAt: row.writtenAt, version: row.version,
});

async function reviewRow(executor: DbExecutor, id: number): Promise<ReviewAdminRow> {
  const list = await listReviews(executor, { page: 1, status: null, id });
  if (!list.data[0]) throw notFound();
  return list.data[0];
}

async function lockedRow(tx: DbExecutor, id: number, expectedVersion: number): Promise<ReviewRecord> {
  const [row] = await tx.select().from(storefrontReviews).where(and(eq(storefrontReviews.id, id), live)).for('update');
  if (!row) throw notFound();
  if (row.version !== expectedVersion) {
    throw new OptimisticLockError({ entityType: 'StorefrontReview', entityId: String(id), expectedVersion, currentVersion: row.version });
  }
  return row;
}

/** `PUT /api/storefront/reviews/:id/status`: «پذیرفتن» or «رد», sent as the state to take; a repeat changes nothing */
export async function decideReview(req: Request, id: number, status: ReviewDecision, version: number): Promise<ReviewAdminRow> {
  await orm.transaction(async (tx) => {
    const row = await lockedRow(tx, id, version);
    if (row.status === status) return;
    const at = systemNowUtcIso();
    await tx.update(storefrontReviews).set({ status, decidedBy: actorOf(req), decidedAt: at, version: nextVersion(row.version), updatedAt: at })
      .where(eq(storefrontReviews.id, id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: AUDIT_ENTITY, entityId: id,
      description: `نظر خریدار دربارهٔ «${row.productName}» ${status === 'accepted' ? 'پذیرفته شد و روی سایت می‌آید' : 'رد شد'}`,
      details: { before: { status: row.status }, after: { status }, statusTitle: REVIEW_STATUS_TITLES[status] },
    });
  });
  return reviewRow(orm, id);
}

/** `PUT /api/storefront/reviews/:id/reply`: «پاسخ پاپیتال» under the review ('' removes it); a repeat changes nothing */
export async function replyToReview(req: Request, id: number, rawReply: string, version: number): Promise<ReviewAdminRow> {
  const reply = cleanReviewText(rawReply);
  if ([...reply].length > REVIEW_REPLY_MAX) {
    throw new ValidationError(`پاسخ حداکثر ${REVIEW_REPLY_MAX.toLocaleString('fa-IR')} نویسه است.`, { field: 'reply' }, 'STOREFRONT_REVIEW_REPLY_INVALID');
  }
  await orm.transaction(async (tx) => {
    const row = await lockedRow(tx, id, version);
    if (row.reply === reply) return;
    const at = systemNowUtcIso();
    await tx.update(storefrontReviews).set({
      reply, repliedBy: reply ? actorOf(req) : '', repliedAt: reply ? at : null, version: nextVersion(row.version), updatedAt: at,
    }).where(eq(storefrontReviews.id, id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: AUDIT_ENTITY, entityId: id,
      description: reply ? `پاسخ پاپیتال زیر نظر خریدار دربارهٔ «${row.productName}» ${row.reply ? 'عوض شد' : 'نوشته شد'}` : `پاسخ پاپیتال زیر نظر خریدار دربارهٔ «${row.productName}» برداشته شد`,
      details: { before: { replied: row.reply !== '' }, after: { replied: reply !== '' } },
    });
  });
  return reviewRow(orm, id);
}
