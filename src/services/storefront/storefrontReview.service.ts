import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { orm, type DbExecutor, type DbTransaction } from '../../db/drizzle.js';
import { documentItems, notifications, storefrontOrders, storefrontReviews } from '../../db/schema.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import {
  REVIEW_TEXT_MAX, cleanReviewText, isReviewStatus, reviewFirstName,
  type StorefrontMyReview, type StorefrontMyReviews, type StorefrontReviewState, type StorefrontReviewWrite,
} from '../../lib/storefront/storefrontReviewContracts.js';
import { logger } from '../../middleware/logger.js';
import { createNotifications } from '../notifications/notificationCreator.js';
import { permissionHolderUserIdsWith } from '../notifications/notificationRecipients.js';
import { publicItemsOnSale, type OnSale } from './storefrontCatalog.service.js';
import { STOREFRONT_BOT_USER } from './storefrontCustomer.js';
import { currentSessionId, requireAccount, signInNeeded, type AccountRecord } from './storefrontBuyerAuth.service.js';
import { lockAccountReviews } from './storefrontReviewAccounts.js';
import { reviewsOn } from './storefrontReviewSwitch.js';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): a buyer account's own reviews. An account reads, writes,
 * edits and removes only its own, through its session; while «نظر خریداران روی سایت باشد» is off every route is the same
 * 404 (as are all account routes while the site takes no orders). A review is taken only for a product on the site that
 * a delivered order of the account held, one live review an item: writing again edits it, and an edit takes it back to
 * «تازه» (the decision and «پاسخ پاپیتال» answered the words before). One account's reviews change one at a time
 * (`lockAccountReviews`), and the partial unique index is the last guard. The name kept with a review is the buyer's
 * first name only. The holders of `site_reviews.view` get a bell with a fixed sentence when a review starts waiting
 * (never a name or a word of it), and every change writes an audit row naming the account and the item, never the text.
 */
const AUDIT_ENTITY = 'نظر خریدار سایت';
export const REVIEWS_VIEW_PERMISSION = 'site_reviews.view';
const LIST_MAX = 100;
/**
 * A buyer who removes a review and writes it again is not a new voice: within a day of removing a waiting review the new
 * one waits without a second bell, and after this many removals of the same product in a day no new one is taken until the next day
 * (security review of #569), so the colleagues' bells and the table cannot be flooded through a delete and write loop.
 */
export const REVIEW_REMOVALS_PER_DAY = 3;
const TO_REVIEW_MAX = 60;

const notFound = () => new NotFoundError('پیدا نشد');
const productGone = () => new NotFoundError('این محصول روی سایت نیست.', undefined, 'STOREFRONT_PRODUCT_NOT_FOUND');
const reviewGone = () => new NotFoundError('این نظر پیدا نشد.', undefined, 'STOREFRONT_REVIEW_NOT_FOUND');
const notEligible = () => new ForbiddenError(
  'فقط پس از رسیدن سفارشی که این کالا را داشته می‌توانید برای آن نظر بنویسید.', undefined, 'STOREFRONT_REVIEW_NOT_ELIGIBLE',
);

async function reviewAccount(rawToken: unknown): Promise<AccountRecord> {
  if (!await reviewsOn(orm)) throw notFound();
  return requireAccount(rawToken);
}

/** The account's reviews locked, and the session that asked still live (a takeover that ended it meanwhile is waited for) */
async function lockReviews(tx: DbExecutor, accountId: number, rawToken: unknown): Promise<void> {
  await lockAccountReviews(tx, accountId);
  if (await currentSessionId(tx, rawToken) === 0) throw signInNeeded();
}

/** The latest delivered order of the account that held the item, or null */
async function deliveredOrderOf(executor: DbExecutor, accountId: number, itemId: number): Promise<number | null> {
  const [row] = await executor.select({ id: storefrontOrders.id }).from(storefrontOrders)
    .where(and(
      eq(storefrontOrders.buyerAccountId, accountId), eq(storefrontOrders.status, 'delivered'),
      sql`EXISTS (SELECT 1 FROM ${documentItems} di WHERE di.document_id = ${storefrontOrders.documentId} AND di.is_deleted = 0 AND di.item_id = ${itemId})`,
    ))
    .orderBy(sql`${storefrontOrders.deliveredAt} DESC NULLS LAST`, desc(storefrontOrders.id)).limit(1);
  return row?.id ?? null;
}

/**
 * Whether the account's earlier holder reviewed the item (a review a takeover hid from the list, still on the site): such
 * an item takes no second review of the account, one delivered order of an account being one voice (review of #569)
 */
async function reviewedBefore(executor: DbExecutor, accountId: number, itemId: number): Promise<boolean> {
  const [row] = await executor.select({ id: storefrontReviews.id }).from(storefrontReviews).where(and(
    eq(storefrontReviews.accountId, accountId), eq(storefrontReviews.itemId, itemId), eq(storefrontReviews.isDeleted, 0), eq(storefrontReviews.buyerHidden, 1),
  )).limit(1);
  return row !== undefined;
}
const reviewedBeforeRefusal = () => new ForbiddenError(
  'این قطعه پیش‌تر با همین حساب نظر گرفته است؛ از هر حساب برای هر قطعه یک نظر روی سایت می‌آید.', undefined, 'STOREFRONT_REVIEW_REVIEWED_BEFORE',
);

/** The account's own live reviews (not removed, not an earlier holder's) */
const ownLive = (accountId: number) => and(eq(storefrontReviews.accountId, accountId), eq(storefrontReviews.isDeleted, 0), eq(storefrontReviews.buyerHidden, 0));

type ReviewRecord = typeof storefrontReviews.$inferSelect;
const mineOf = (row: ReviewRecord, onSite: ReadonlyMap<number, string>): StorefrontMyReview => ({
  id: row.id, slug: onSite.get(row.itemId) ?? row.productSlug, name: row.productName, onSite: onSite.has(row.itemId), stars: row.stars, text: row.body,
  status: isReviewStatus(row.status) ? row.status : 'pending', reply: row.reply, writtenAt: row.writtenAt,
});

async function onSaleBySlug(slug: string): Promise<{ product: OnSale; onSite: Map<number, string> }> {
  const onSale = await publicItemsOnSale();
  const product = onSale.find(item => item.slug === slug);
  if (!product) throw productGone();
  return { product, onSite: new Map(onSale.map(item => [item.itemId, item.slug])) };
}

/** `GET /account/reviews/product/:slug`: whether the buyer may review this product, and their review of it */
export async function myReviewState(rawToken: unknown, slug: string): Promise<StorefrontReviewState> {
  const account = await reviewAccount(rawToken);
  const { product, onSite } = await onSaleBySlug(slug);
  const [row] = await orm.select().from(storefrontReviews).where(and(ownLive(account.id), eq(storefrontReviews.itemId, product.itemId)));
  const before = !row && await reviewedBefore(orm, account.id, product.itemId);
  return {
    eligible: !before && await deliveredOrderOf(orm, account.id, product.itemId) !== null,
    shownAs: reviewFirstName(account.name),
    mine: row ? mineOf(row, onSite) : null,
    ...(before ? { reason: 'reviewed-before' as const } : {}),
  };
}

/** `GET /account/reviews`: the buyer's reviews, the newest first, and the products on the site they may review and have not */
export async function myReviews(rawToken: unknown): Promise<StorefrontMyReviews> {
  const account = await reviewAccount(rawToken);
  const onSale = await publicItemsOnSale();
  const onSite = new Map(onSale.map(item => [item.itemId, item.slug]));
  const rows = await orm.select().from(storefrontReviews).where(ownLive(account.id))
    .orderBy(desc(storefrontReviews.writtenAt), desc(storefrontReviews.id)).limit(LIST_MAX);
  // an item the earlier holder reviewed is not offered either
  const hidden = await orm.select({ itemId: storefrontReviews.itemId }).from(storefrontReviews)
    .where(and(eq(storefrontReviews.accountId, account.id), eq(storefrontReviews.isDeleted, 0), eq(storefrontReviews.buyerHidden, 1)));
  const reviewed = new Set([...rows, ...hidden].map(r => r.itemId));
  const received = await orm.select({ itemId: documentItems.itemId, last: sql<string>`max(${storefrontOrders.deliveredAt})` })
    .from(storefrontOrders)
    .innerJoin(documentItems, and(eq(documentItems.documentId, storefrontOrders.documentId), eq(documentItems.isDeleted, 0)))
    .where(and(eq(storefrontOrders.buyerAccountId, account.id), eq(storefrontOrders.status, 'delivered')))
    .groupBy(documentItems.itemId)
    .orderBy(sql`max(${storefrontOrders.deliveredAt}) DESC NULLS LAST`, desc(documentItems.itemId));
  const byId = new Map(onSale.map(item => [item.itemId, item]));
  const toReview = received.filter(r => !reviewed.has(r.itemId) && byId.has(r.itemId)).slice(0, TO_REVIEW_MAX)
    .map(r => ({ slug: (byId.get(r.itemId) as OnSale).slug, name: (byId.get(r.itemId) as OnSale).name }));
  return { data: rows.map(row => mineOf(row, onSite)), toReview, shownAs: reviewFirstName(account.name) };
}

/** One bell when a review starts waiting for a decision: a fixed sentence, never a name or a word of it */
async function notifyWaiting(tx: DbTransaction, reviewId: number): Promise<void> {
  try {
    await tx.transaction(async (sp) => {
      const recipients = await permissionHolderUserIdsWith(sp, REVIEWS_VIEW_PERMISSION);
      await createNotifications(sp, recipients.map(userId => ({
        userId, category: 'site_review' as const, type: 'system', senderName: STOREFRONT_BOT_USER,
        title: 'نظر تازهٔ خریدار سایت', message: 'خریداری برای یکی از کالاها نظر نوشته است؛ آن را در «نظرهای خریداران» ببینید و بپذیرید یا رد کنید.',
        link: `/site-reviews?review=${reviewId}`,
      })));
    });
  } catch (err) {
    logger.error({ message: 'Error notifying colleagues of a site review', reviewId, error: err });
  }
}

/**
 * `PUT /account/reviews/:slug`: writes the buyer's review of a product on the site that a delivered order of theirs held,
 * or edits it. An edit that changes nothing changes nothing; any other edit waits for a decision again.
 */
export async function writeReview(rawToken: unknown, slug: string, input: StorefrontReviewWrite): Promise<StorefrontReviewState> {
  const account = await reviewAccount(rawToken);
  const stars = Number(input.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new ValidationError('از یک تا پنج ستاره بدهید.', { field: 'stars' }, 'STOREFRONT_REVIEW_FIELD_INVALID');
  const body = cleanReviewText(input.text ?? '');
  if ([...body].length > REVIEW_TEXT_MAX) {
    throw new ValidationError(`متن نظر حداکثر ${REVIEW_TEXT_MAX.toLocaleString('fa-IR')} نویسه است.`, { field: 'text' }, 'STOREFRONT_REVIEW_FIELD_INVALID');
  }
  const { product, onSite } = await onSaleBySlug(slug);
  const displayName = reviewFirstName(account.name);
  const productName = [...product.name].slice(0, 200).join('');
  return orm.transaction(async (tx) => {
    await lockReviews(tx, account.id, rawToken);
    if (await reviewedBefore(tx, account.id, product.itemId)) throw reviewedBeforeRefusal();
    const orderId = await deliveredOrderOf(tx, account.id, product.itemId);
    if (orderId === null) throw notEligible();
    const [existing] = await tx.select().from(storefrontReviews).where(and(ownLive(account.id), eq(storefrontReviews.itemId, product.itemId))).for('update');
    const now = systemNowUtcIso();
    let row: ReviewRecord;
    let changed = true;
    if (!existing) {
      const removedToday = await tx.select({ id: storefrontReviews.id, status: storefrontReviews.status }).from(storefrontReviews)
        .where(and(eq(storefrontReviews.accountId, account.id), eq(storefrontReviews.itemId, product.itemId), eq(storefrontReviews.isDeleted, 1),
          sql`${storefrontReviews.updatedAt} > ${now}::timestamptz - interval '1 day'`));
      const removedWaiting = removedToday.filter(r => r.status === 'pending').map(r => `/site-reviews?review=${r.id}`);
      if (removedToday.length >= REVIEW_REMOVALS_PER_DAY) {
        throw new ConflictError('امروز چند بار نظرتان را دربارهٔ این کالا پاک کرده‌اید؛ فردا دوباره بنویسید.', undefined, 'STOREFRONT_REVIEW_TOO_MANY');
      }
      [row] = await tx.insert(storefrontReviews).values({
        accountId: account.id, itemId: product.itemId, orderId, productName, productSlug: product.slug, stars, body, displayName, writtenAt: now,
      }).returning();
      await logActivity({
        tx, username: STOREFRONT_BOT_USER, action: 'CREATE', entity: AUDIT_ENTITY, entityId: row.id,
        description: 'خریدار سایت برای کالایی که به دستش رسیده نظر نوشت', details: { after: { accountId: account.id, itemId: product.itemId, orderId, stars } },
      });
      // one that replaces a waiting review removed today rings no second bell: the bells of the one it replaces lead to it
      // (when none is left to lead there, a colleague having decided the one between, it rings as any new review)
      const relinked = removedWaiting.length === 0 ? [] : await tx.update(notifications).set({ link: `/site-reviews?review=${row.id}` })
        .where(inArray(notifications.link, removedWaiting)).returning({ id: notifications.id });
      if (relinked.length === 0) await notifyWaiting(tx, row.id);
    } else if (existing.stars === stars && existing.body === body && existing.displayName === displayName) {
      row = existing;
      changed = false;
    } else {
      [row] = await tx.update(storefrontReviews).set({
        stars, body, displayName, orderId, productName, productSlug: product.slug, status: 'pending',
        reply: '', repliedBy: '', repliedAt: null, decidedBy: '', decidedAt: null, writtenAt: now, updatedAt: now,
        version: sql`${storefrontReviews.version} + 1`,
      }).where(eq(storefrontReviews.id, existing.id)).returning();
      await logActivity({
        tx, username: STOREFRONT_BOT_USER, action: 'UPDATE', entity: AUDIT_ENTITY, entityId: existing.id,
        description: 'خریدار سایت نظرش را ویرایش کرد؛ نظر دوباره منتظر تأیید است',
        details: { before: { stars: existing.stars, status: existing.status, replied: existing.reply !== '' }, after: { stars, status: 'pending', textChanged: existing.body !== body } },
      });
      // a review already waiting rings no second bell: only one that a colleague had decided starts waiting again
      if (existing.status !== 'pending') await notifyWaiting(tx, existing.id);
    }
    return { eligible: true, shownAs: displayName, mine: mineOf(row, onSite), changed };
  });
}

/** `DELETE /account/reviews/:id`: removes one of the buyer's own reviews (softly); it never comes back */
export async function deleteReview(rawToken: unknown, id: number): Promise<{ removed: true }> {
  const account = await reviewAccount(rawToken);
  return orm.transaction(async (tx) => {
    await lockReviews(tx, account.id, rawToken);
    const [row] = await tx.select().from(storefrontReviews).where(and(ownLive(account.id), eq(storefrontReviews.id, id))).for('update');
    if (!row) throw reviewGone();
    await tx.update(storefrontReviews).set({ isDeleted: 1, updatedAt: systemNowUtcIso(), version: sql`${storefrontReviews.version} + 1` })
      .where(eq(storefrontReviews.id, id));
    await logActivity({
      tx, username: STOREFRONT_BOT_USER, action: 'DELETE', entity: AUDIT_ENTITY, entityId: id,
      description: 'خریدار سایت نظرش را پاک کرد', details: { before: { accountId: account.id, itemId: row.itemId, stars: row.stars, status: row.status } },
    });
    return { removed: true as const };
  });
}
