import { and, asc, eq, inArray, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { orm, type DbTransaction } from '../../db/drizzle.js';
import { documents, storefrontOrderRefunds, storefrontOrders } from '../../db/schema.js';
import { logActivity } from '../../lib/auditLogger.js';
import { logger } from '../../middleware/logger.js';
import { LATE_CANCEL_REASONS } from '../../lib/storefront/storefrontOrderFollowUp.js';
import { qualifiedColumn } from '../../db/qualifiedColumn.js';
import { STOREFRONT_BOT_USER } from './storefrontCustomer.js';
import { cancelOpenOrder } from './storefrontOrderAdmin.service.js';
import { notifySiteOrder } from './storefrontOrderNotices.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';
import type { OrderRecord } from './storefrontOrderView.js';

/**
 * v12 (docs/rules/treasury.md «Site Orders: Late Payments, Refunds and Unanswered Receipts»), run by the minute timer of
 * `storefrontOrderExpiry.service.ts`: a waiting receipt stops the payment clock of its order (owner's decision, launch pack
 * part 6), so the shop has a clock of its own to answer it.
 * - `receiptReminderDays` after the last receipt the colleagues get one bell;
 * - `receiptEndDays` after that bell (0 = never) the order ends and its stock is free, its receipts still waiting: a late
 *   payment, which a colleague revives or sends back;
 * - an open refund rings once when it is due.
 * Each order is its own transaction, decided again under its lock, with its bell and its audit row; one that fails is
 * logged and tried the next minute, and never stops the others. The first two run while the site is on, as the expiry does.
 */
const BATCH = 50;

async function eachOrder(ids: readonly number[], what: string, work: (tx: DbTransaction, order: OrderRecord) => Promise<boolean>): Promise<number> {
  let done = 0;
  for (const id of ids) {
    try {
      const worked = await orm.transaction(async (tx) => {
        const [order] = await tx.select().from(storefrontOrders).where(eq(storefrontOrders.id, id)).for('update');
        return order ? work(tx, order) : false;
      });
      if (worked) done++;
    } catch (err) {
      logger.warn({ message: `[Storefront] order ${id}: ${what} failed`, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return done;
}

/** Orders holding a receipt that waits: under review, or ended by themselves with a late payment */
const holdsReceipt: SQL = or(
  eq(storefrontOrders.status, 'payment_submitted'),
  and(eq(storefrontOrders.status, 'cancelled'), inArray(storefrontOrders.cancelReason, [...LATE_CANCEL_REASONS])),
)!;
/** when the last receipt still waiting for the order was sent; null when none waits */
const lastWaiting = sql`(SELECT max(r.created_at) FROM storefront_payment_receipts r WHERE r.order_id = ${qualifiedColumn(storefrontOrders.id)} AND r.status = 'pending')`;

export async function remindWaitingReceiptsOnce(): Promise<number> {
  const settings = await storefrontSettingValues(orm);
  if (!settings.enabled) return 0;
  const due = and(holdsReceipt, isNull(storefrontOrders.receiptRemindedAt), sql`${lastWaiting} <= now() - make_interval(days => ${settings.receiptReminderDays})`);
  const rows = await orm.select({ id: storefrontOrders.id }).from(storefrontOrders).where(due).orderBy(asc(storefrontOrders.id)).limit(BATCH);
  return eachOrder(rows.map(r => r.id), 'the receipt reminder', async (tx, order) => {
    const [stamped] = await tx.update(storefrontOrders).set({ receiptRemindedAt: sql`now()` }).where(and(eq(storefrontOrders.id, order.id), due))
      .returning({ at: storefrontOrders.receiptRemindedAt });
    if (!stamped) return false;
    await notifySiteOrder(tx, 'receipt_waiting', order, { rethrow: true });
    await logActivity({
      tx, username: STOREFRONT_BOT_USER, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `یادآوری رسید بی‌جواب سفارش سایت ${order.orderNumber} به همکاران رفت`,
      details: { before: { receiptRemindedAt: null }, after: { receiptRemindedAt: stamped.at } },
    });
    return true;
  });
}

export async function endUnansweredReceiptsOnce(): Promise<number> {
  const settings = await storefrontSettingValues(orm);
  if (!settings.enabled || settings.receiptEndDays <= 0) return 0;
  const due = and(
    eq(storefrontOrders.status, 'payment_submitted'), isNotNull(storefrontOrders.receiptRemindedAt),
    lte(storefrontOrders.receiptRemindedAt, sql`now() - make_interval(days => ${settings.receiptEndDays})`),
  );
  // as the expiry: an order whose document became a final invoice is not picked, so it never fills the batch
  const rows = await orm.select({ id: storefrontOrders.id }).from(storefrontOrders)
    .innerJoin(documents, eq(documents.id, storefrontOrders.documentId))
    .where(and(due, or(eq(documents.isDeleted, 1), inArray(documents.status, ['proforma', 'draft']))))
    .orderBy(asc(storefrontOrders.receiptRemindedAt), asc(storefrontOrders.id)).limit(BATCH);
  return eachOrder(rows.map(r => r.id), 'the end of its unanswered receipt', async (tx, order) => {
    const [still] = await tx.select({ id: storefrontOrders.id }).from(storefrontOrders).where(and(eq(storefrontOrders.id, order.id), due));
    if (!still) return false;
    await cancelOpenOrder(tx, order, 'unanswered', { username: STOREFRONT_BOT_USER });
    await notifySiteOrder(tx, 'receipt_ended', order, { rethrow: true });
    await logActivity({
      tx, username: STOREFRONT_BOT_USER, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `رسید سفارش سایت ${order.orderNumber} در مهلت بررسی نشد؛ سفارش پایان یافت و رزرو آن آزاد شد`,
      details: { before: { status: order.status, receiptRemindedAt: order.receiptRemindedAt }, after: { status: 'cancelled', cancelReason: 'unanswered' } },
    });
    return true;
  });
}

/** Runs whether the site is on or off: the money is owed either way */
export async function remindDueRefundsOnce(): Promise<number> {
  const due = and(eq(storefrontOrderRefunds.status, 'open'), isNull(storefrontOrderRefunds.remindedAt), lte(storefrontOrderRefunds.dueAt, sql`now()`));
  const rows = await orm.select({ id: storefrontOrderRefunds.orderId }).from(storefrontOrderRefunds).where(due)
    .orderBy(asc(storefrontOrderRefunds.dueAt), asc(storefrontOrderRefunds.id)).limit(BATCH);
  return eachOrder(rows.map(r => r.id), 'the refund reminder', async (tx, order) => {
    const [stamped] = await tx.update(storefrontOrderRefunds).set({ remindedAt: sql`now()` }).where(and(eq(storefrontOrderRefunds.orderId, order.id), due))
      .returning({ at: storefrontOrderRefunds.remindedAt });
    if (!stamped) return false;
    await notifySiteOrder(tx, 'refund_due', order, { rethrow: true });
    await logActivity({
      tx, username: STOREFRONT_BOT_USER, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `یادآوری برگشت پول سفارش سایت ${order.orderNumber} به همکاران رفت`,
      details: { before: { remindedAt: null }, after: { remindedAt: stamped.at } },
    });
    return true;
  });
}
