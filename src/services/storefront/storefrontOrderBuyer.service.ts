import { and, eq, sql } from 'drizzle-orm';
import { orm, type DbTransaction } from '../../db/drizzle.js';
import { storefrontOrders, storefrontPaymentReceipts } from '../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { rialAmountText } from '../../lib/storefront/storefrontRules.js';
import { rialText } from './storefrontShipping.service.js';
import { money } from '../../lib/money.js';
import {
  RECEIPTS_PENDING_MAX, RECEIPTS_PER_ORDER_MAX, RECEIPT_TRANSFER_KIND_TITLES, isReceiptTransferKind, normalizeCardLast4, normalizeReference,
} from '../../lib/storefront/storefrontOrderRules.js';
import type { BuyerOrder, ReceiptRequest } from '../../lib/storefront/storefrontOrderContracts.js';
import { STOREFRONT_BOT_USER } from './storefrontCustomer.js';
import { orderForKey } from './storefrontOrderPlace.service.js';
import { buyerOrderView, takesLateReceipt, type OrderRecord } from './storefrontOrderView.js';
import { notifySiteOrder } from './storefrontOrderNotices.js';
import { receiptImageOf, storeReceiptImage } from './storefrontReceiptImage.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';

/**
 * v11 phase 8.2a (start plan §5): what the buyer who holds an order's key does with it: read the order and send a
 * card-to-card receipt. A receipt is taken only while the order waits for payment and before its reservation ends; it
 * moves the order to «در انتظار تأیید پرداخت», which stops the reservation clock until a colleague decides (§5).
 *
 * v12 phase 10 (launch pack part 6, site review 2.1): a bank caps what one card sends in a day, so while the receipts
 * waiting for review add up to less than the payable amount the buyer may send another, card to card or by PAYA or SATNA
 * to the Sheba number, up to three waiting at once; a colleague confirms them together by their sum. One that would make
 * the sum pass the payable amount is still taken (the colleague decides, as with a single wrong amount before), but once
 * the sum reaches it no more is taken, so a form sent twice does not add a second copy; nor is one with the reference of
 * a receipt still waiting.
 *
 * v12 (docs/rules/treasury.md «Site Orders: Late Payments, Refunds and Unanswered Receipts»): an order that ended by itself takes a
 * receipt for `lateReceiptDays` more, since a card-to-card transfer is often sent or seen late. It stays cancelled and holds
 * no stock; a colleague revives it or sends the money back.
 */
const RECEIPT_PAST_DAYS = 30;
const RECEIPT_FUTURE_SLACK_MS = 10 * 60_000;

/**
 * v12 phase 7 (site review 1.5): the order switch closes only new orders; while the site is on, a buyer still reads an open
 * order and sends its receipt, so turning orders off for a holiday or a stock count never strands a buyer who has paid.
 */
async function siteOn() {
  const settings = await storefrontSettingValues(orm);
  if (!settings.enabled) throw new NotFoundError('پیدا نشد');
  return settings;
}

export async function buyerOrder(orderNumber: string, accessKey: string): Promise<BuyerOrder> {
  const settings = await siteOn();
  const order = await orderForKey(orm, orderNumber, accessKey);
  return buyerOrderView(orm, order, settings);
}

const fieldError = (field: string, message: string) => new ValidationError(message, { field }, 'STOREFRONT_RECEIPT_FIELD_INVALID');

function cleanReceipt(input: ReceiptRequest, nowMs: number) {
  const reference = normalizeReference(input.reference);
  if (!reference) throw fieldError('reference', 'شمارهٔ پیگیری یا ارجاع واریز را درست بنویسید (۴ تا ۴۰ رقم یا حرف لاتین).');
  const transferKind = input.transferKind ?? 'card';
  if (!isReceiptTransferKind(transferKind)) throw fieldError('transferKind', 'روش واریز را انتخاب کنید.');
  const cardLast4 = transferKind === 'card' ? normalizeCardLast4(input.cardLast4 ?? '') : '';
  if (cardLast4 === null) throw fieldError('cardLast4', 'چهار رقم آخر کارتی را که با آن پرداخت کردید بنویسید.');
  const amount = rialAmountText(input.amount, { allowZero: false });
  if (!amount) throw fieldError('amount', 'مبلغ واریزی را به ریال بنویسید.');
  const paidMs = Date.parse(String(input.paidAt ?? ''));
  if (!Number.isFinite(paidMs)) throw fieldError('paidAt', 'تاریخ و ساعت واریز را بنویسید.');
  if (paidMs > nowMs + RECEIPT_FUTURE_SLACK_MS) throw fieldError('paidAt', 'زمان واریز نمی‌تواند در آینده باشد.');
  if (paidMs < nowMs - RECEIPT_PAST_DAYS * 86_400_000) throw fieldError('paidAt', 'زمان واریز بیش از یک ماه پیش است؛ با فروشگاه تماس بگیرید.');
  return { reference, transferKind, cardLast4, amount, paidAt: new Date(paidMs).toISOString() };
}

export async function sendReceipt(orderNumber: string, accessKey: string, input: ReceiptRequest): Promise<BuyerOrder> {
  return receiptFor((tx) => orderForKey(tx, orderNumber, accessKey, { lock: true }), input);
}

/**
 * A receipt for the order `lockOrder` finds and locks: by its tracking key (`sendReceipt`), or, v11 phase 8.2, as one
 * of a signed-in account's own orders (`sendAccountReceipt`), so an account holder pays from any phone.
 */
export async function receiptFor(lockOrder: (tx: DbTransaction) => Promise<OrderRecord>, input: ReceiptRequest): Promise<BuyerOrder> {
  const settings = await siteOn();
  const receipt = cleanReceipt(input, Date.parse(systemNowUtcIso()));
  const image = receiptImageOf(input.image);
  return orm.transaction(async (tx) => {
    const order = await lockOrder(tx);
    const late = await takesLateReceipt(tx, order, settings.lateReceiptDays);
    if (order.status !== 'awaiting_payment' && order.status !== 'payment_submitted' && !late) {
      throw new ConflictError('برای این سفارش اکنون رسید پذیرفته نمی‌شود.', undefined, 'STOREFRONT_RECEIPT_NOT_EXPECTED');
    }
    // v12: past its time but not ended by the sweep yet, it still holds its items, so a receipt keeps it going; with late
    // receipts off it is refused, as an ended one is
    if (order.status === 'awaiting_payment' && settings.lateReceiptDays <= 0) {
      const [{ due }] = (await tx.execute(sql`SELECT (${order.reserveUntil}::timestamptz <= now()) AS due`)).rows as Array<{ due: boolean }>;
      if (due) throw new ConflictError('مهلت پرداخت این سفارش گذشته است.', undefined, 'STOREFRONT_ORDER_EXPIRED');
    }
    const [sent] = await tx.select({
      count: sql<number>`count(*)::int`,
      pending: sql<number>`count(*) FILTER (WHERE ${storefrontPaymentReceipts.status} = 'pending')::int`,
      pendingAmount: sql<string>`COALESCE(sum(${storefrontPaymentReceipts.amount}) FILTER (WHERE ${storefrontPaymentReceipts.status} = 'pending'), 0)::numeric(18, 0)::text`,
    }).from(storefrontPaymentReceipts).where(eq(storefrontPaymentReceipts.orderId, order.id));
    if (sent.count >= RECEIPTS_PER_ORDER_MAX || sent.pending >= RECEIPTS_PENDING_MAX) {
      throw new ConflictError('برای این سفارش بیش از این رسید پذیرفته نمی‌شود؛ با فروشگاه تماس بگیرید.', undefined, 'STOREFRONT_RECEIPTS_LIMIT');
    }
    const payable = BigInt(rialText(order.payableAmount));
    const remaining = payable - BigInt(sent.pendingAmount);
    if (remaining <= 0n) {
      throw new ConflictError('رسیدهای فرستاده‌شده همهٔ مبلغ سفارش را پوشش می‌دهند و در انتظار بررسی فروشگاه‌اند.', undefined, 'STOREFRONT_RECEIPTS_COVER_ORDER');
    }
    const [twin] = await tx.select({ id: storefrontPaymentReceipts.id }).from(storefrontPaymentReceipts).where(and(
      eq(storefrontPaymentReceipts.orderId, order.id), eq(storefrontPaymentReceipts.status, 'pending'), eq(storefrontPaymentReceipts.reference, receipt.reference),
    ));
    if (twin) throw fieldError('reference', 'رسیدی با همین شمارهٔ پیگیری پیش‌تر فرستاده شده و در انتظار بررسی است.');
    const [created] = await tx.insert(storefrontPaymentReceipts).values({ orderId: order.id, ...receipt, amount: money(receipt.amount) }).returning({ id: storefrontPaymentReceipts.id });
    if (image) await storeReceiptImage(tx, created.id, image);
    // v12: a late receipt does not bring its order back (its items may be sold): a colleague does. A new receipt starts the
    // wait for the shop's answer again
    const nextStatus = late ? order.status : 'payment_submitted';
    const [updated] = await tx.update(storefrontOrders).set({
      status: nextStatus, receiptRemindedAt: null, updatedAt: systemNowUtcIso(), updatedBy: STOREFRONT_BOT_USER, version: sql`${storefrontOrders.version} + 1`,
    }).where(eq(storefrontOrders.id, order.id)).returning();
    const left = remaining - BigInt(receipt.amount);
    await logActivity({
      tx, username: STOREFRONT_BOT_USER, action: 'CREATE', entity: 'سفارش سایت', entityId: order.id,
      description: `رسید ${late ? 'دیرهنگام ' : ''}${RECEIPT_TRANSFER_KIND_TITLES[receipt.transferKind]} سفارش سایت ${order.orderNumber} ثبت شد`,
      details: {
        receiptId: created.id, hasImage: Boolean(image), before: { status: order.status, pendingReceipts: sent.pending, pendingAmount: sent.pendingAmount },
        after: { status: nextStatus, amount: receipt.amount, transferKind: receipt.transferKind, cardLast4: receipt.cardLast4, remaining: (left > 0n ? left : 0n).toString() },
      },
    });
    await notifySiteOrder(tx, late ? 'late_receipt' : 'receipt', updated);
    return buyerOrderView(tx, updated, settings);
  });
}
