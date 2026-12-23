import type { Request } from 'express';
import { and, asc, eq, sql } from 'drizzle-orm';
import { orm, type DbTransaction } from '../../db/drizzle.js';
import { documentItems, documents, items, storefrontOrderRefunds, storefrontPaymentReceipts } from '../../db/schema.js';
import { ConflictError, ForbiddenError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { userHasRoleOrPermission } from '../../middleware/authorize.js';
import { REVIEW_NOTE_MAX } from '../../lib/storefront/storefrontOrderFollowUp.js';
import { cleanText, normalizeReference } from '../../lib/storefront/storefrontOrderRules.js';
import type { AdminOrderDetail } from '../../lib/storefront/storefrontOrderContracts.js';
import type { StorefrontSettingValues } from '../../lib/storefront/storefrontContracts.js';
import { lockStockItems } from '../inventory/stockItemLocks.js';
import { DocumentService } from '../document.service.js';
import { TreasuryTransactionService } from '../accounting/treasury/treasuryTransaction.service.js';
import { reuseDiscount } from './storefrontDiscountApply.js';
import { actorOf, lockedOrder, moveOrder, type OrderActor } from './storefrontOrderLock.js';
import { acceptReceipts, acceptedMoney, orderParty, postReceipts, siteTreasuryAccount, type ReceiptRow } from './storefrontOrderMoney.js';
import { adminOrderView, endedByItself, type OrderRecord } from './storefrontOrderView.js';
import { takingReason } from './storefrontReceiptWarnings.js';
import { refundOfOrder } from './storefrontRefunds.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';
import { rialText } from './storefrontShipping.service.js';
import { storefrontSellable, storefrontWarehouseCode } from './storefrontStock.js';

/**
 * v12 (docs/rules/treasury.md «Site Orders: Late Payments, Refunds and Unanswered Receipts»): what a colleague does on
 * «سفارش‌های سایت» about money that arrived for an order that ended. Every action locks the order first and checks the
 * version its screen was opened with, in one transaction with its audit row.
 * - revive: a late payment whose items are still there goes on, on a new proforma that is the voided one's twin.
 * - take the late money: the items are gone; the money is booked on the buyer and owed back (one refund per order).
 * - refund paid: a treasury payment to that same party. Refund closed: settled another way, with a reason.
 */
export async function assertMayMoveMoney(req: Request): Promise<void> {
  if (await userHasRoleOrPermission(req.user, 'accounting.treasury')) return;
  throw new ForbiddenError('گرفتن و برگرداندن پول سفارش سایت در خزانه ثبت می‌شود؛ مجوز «عملیات خزانه‌داری» هم لازم است.', undefined, 'STOREFRONT_REFUND_FORBIDDEN');
}

async function waitingReceipts(tx: DbTransaction, order: OrderRecord): Promise<ReceiptRow[]> {
  return tx.select().from(storefrontPaymentReceipts)
    .where(and(eq(storefrontPaymentReceipts.orderId, order.id), eq(storefrontPaymentReceipts.status, 'pending')))
    .orderBy(asc(storefrontPaymentReceipts.id)).for('update');
}

async function latePayment(tx: DbTransaction, order: OrderRecord): Promise<ReceiptRow[]> {
  const receipts = endedByItself(order) ? await waitingReceipts(tx, order) : [];
  if (receipts.length === 0) throw new ConflictError('این سفارش پرداخت دیرهنگامی در انتظار بررسی ندارد.', undefined, 'STOREFRONT_NO_LATE_PAYMENT');
  return receipts;
}

/**
 * The waiting receipts' money, which the colleague says arrived, booked on the buyer with no document, and one open refund
 * for its sum. A caller that voids the order's document too locks its items first and voids it after, as a confirm does.
 */
export async function oweBack(
  tx: DbTransaction, req: Request, actor: OrderActor, settings: StorefrontSettingValues, order: OrderRecord, receipts: readonly ReceiptRow[], note: string | undefined,
): Promise<{ amount: string; receipts: Array<{ receiptId: number; treasuryTransactionId: number }>; reviewNote: string }> {
  const reviewNote = await takingReason(tx, order, receipts, note);
  const posted = await postReceipts(tx, req, actor, siteTreasuryAccount(settings), order, await orderParty(tx, order), receipts, null);
  await acceptReceipts(tx, posted, actor.username, reviewNote);
  const amount = receipts.reduce((total, r) => total + BigInt(rialText(r.amount)), 0n).toString();
  await tx.insert(storefrontOrderRefunds).values({
    orderId: order.id, amount: money(amount), dueAt: sql`now() + make_interval(days => ${settings.refundDays})`, createdBy: actor.username,
  });
  return { amount, receipts: posted, reviewNote };
}

export async function takeLateMoney(req: Request, id: number, input: { note?: string; version: number }): Promise<AdminOrderDetail> {
  await assertMayMoveMoney(req);
  const actor = actorOf(req);
  const settings = await storefrontSettingValues(orm);
  return orm.transaction(async (tx) => {
    const order = await lockedOrder(tx, id, input.version);
    const owed = await oweBack(tx, req, actor, settings, order, await latePayment(tx, order), input.note);
    const updated = await moveOrder(tx, order, actor.username, {});
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `پول دیررسیدهٔ سفارش سایت ${order.orderNumber} در خزانه ثبت شد و باید برگردد`,
      details: { before: { refund: null }, after: { refund: 'open', ...owed } },
    });
    return adminOrderView(tx, updated);
  });
}

/** The lines of an ended order's voided proforma, which must still be what the order sold */
async function soldLines(tx: DbTransaction, order: OrderRecord) {
  const [doc] = await tx.select().from(documents).where(eq(documents.id, order.documentId));
  const lines = await tx.select({
    itemId: documentItems.itemId, name: items.name, isDeleted: items.isDeleted, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount,
  }).from(documentItems).innerJoin(items, eq(items.id, documentItems.itemId))
    .where(and(eq(documentItems.documentId, order.documentId), eq(documentItems.isDeleted, 1))).orderBy(asc(documentItems.id));
  const sum = lines.reduce((total, l) => total.add((l.unitPrice ?? fin(0)).multiply(l.quantity)).subtract(l.discount ?? fin(0)), fin(0));
  if (!doc || doc.isDeleted !== 1 || lines.length === 0 || !sum.add(order.shippingAmount).equals(order.payableAmount)) {
    throw new ConflictError('پیش‌فاکتور باطل‌شدهٔ این سفارش با خود سفارش یکی نیست، پس سفارش زنده نمی‌شود؛ پول را برای برگشت ثبت کنید یا فروش را با فاکتور خودش بزنید.', undefined, 'STOREFRONT_REVIVE_DOCUMENT_CHANGED');
  }
  return { doc, lines };
}

export async function reviveOrder(req: Request, id: number, input: { version: number }): Promise<AdminOrderDetail> {
  const actor = actorOf(req);
  const settings = await storefrontSettingValues(orm);
  return orm.transaction(async (tx) => {
    const order = await lockedOrder(tx, id, input.version);
    await latePayment(tx, order);
    const { doc, lines } = await soldLines(tx, order);
    const itemIds = [...new Set(lines.map(l => l.itemId))];
    await lockStockItems(tx, itemIds);
    const sellable = await storefrontSellable(tx, itemIds, settings.warehouseCode);
    const wanted = new Map<number, number>();
    for (const l of lines) wanted.set(l.itemId, (wanted.get(l.itemId) ?? 0) + Number(l.quantity));
    const short = lines.filter(l => l.isDeleted === 1 || (sellable.get(l.itemId) ?? 0) < (wanted.get(l.itemId) ?? 0));
    if (short.length > 0) {
      throw new ConflictError(
        `${[...new Set(short.map(l => `«${l.name}»`))].join('، ')} دیگر به تعداد این سفارش موجود نیست، پس سفارش زنده نمی‌شود. پول را برای برگشت ثبت کنید یا با خریدار هماهنگ کنید.`,
        undefined, 'STOREFRONT_REVIVE_OUT_OF_STOCK',
      );
    }
    // the buyer paid the price of the order, so the new proforma keeps the voided one's prices, discounts and shipping
    const warehouse = await storefrontWarehouseCode(tx, settings.warehouseCode);
    const documentId = await DocumentService.createDocument({
      docType: 'invoice', status: 'proforma', inOut: 'out', user: actor.username,
      partyId: doc.partyId, buyerName: doc.buyerName ?? '', buyerPhone: doc.buyerPhone ?? '', buyerCity: doc.buyerCity ?? '', buyerAddress: doc.buyerAddress ?? '',
      notes: doc.notes ?? '', currency: 'IRR', vatAmount: 0, vatPercent: 0, serviceChargeAmount: rialText(order.shippingAmount),
      items: lines.map(l => ({
        itemId: l.itemId, quantity: Number(l.quantity), unit_price: Number((l.unitPrice ?? fin(0)).toString()), location: warehouse,
        ...((l.discount ?? fin(0)).isPositive() ? { discount: (l.discount ?? fin(0)).toString() } : {}),
      })),
      location: warehouse, externalTx: tx,
    });
    const stored = await DocumentService.documentAuditSnapshot(tx, documentId);
    await logActivity({
      req, tx, action: 'CREATE', entity: 'اسناد انبار', entityId: documentId,
      description: `ثبت پیش‌فاکتور فروش شماره "${stored?.refNumber ?? documentId}" برای زنده کردن سفارش سایت ${order.orderNumber}`,
      details: { after: stored, storefrontOrder: order.orderNumber, ...DocumentService.documentLineSummary(stored) },
    });
    await reuseDiscount(tx, order.id);
    // the colleague has just looked at the receipt, so its reminder is spent and its end is counted from now
    const updated = await moveOrder(tx, order, actor.username, {
      status: 'payment_submitted', cancelReason: '', cancelledAt: null, documentId, receiptRemindedAt: sql`now()`,
      reserveUntil: sql`now() + make_interval(hours => ${settings.reservationHours})`,
    });
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `سفارش سایت ${order.orderNumber} با پرداخت دیرهنگام دوباره زنده شد`,
      details: {
        before: { status: order.status, cancelReason: order.cancelReason, documentId: order.documentId },
        after: { status: updated.status, documentId, reserveUntil: updated.reserveUntil },
      },
    });
    return adminOrderView(tx, updated);
  });
}

async function openRefund(tx: DbTransaction, order: OrderRecord) {
  const refund = await refundOfOrder(tx, order.id, true);
  if (refund?.status !== 'open') throw new ConflictError('برای این سفارش برگشت پول بازی نمانده است.', undefined, 'STOREFRONT_REFUND_NOT_OPEN');
  return refund.row;
}

export async function payRefund(req: Request, id: number, input: { reference: string; version: number }): Promise<AdminOrderDetail> {
  await assertMayMoveMoney(req);
  const reference = normalizeReference(input.reference);
  if (!reference) throw new ValidationError('شمارهٔ پیگیری واریز به خریدار را درست بنویسید (۴ تا ۴۰ رقم یا حرف لاتین).', undefined, 'STOREFRONT_REFUND_REFERENCE_INVALID');
  const actor = actorOf(req);
  const bankAccountId = siteTreasuryAccount(await storefrontSettingValues(orm));
  return orm.transaction(async (tx) => {
    const order = await lockedOrder(tx, id, input.version);
    const refund = await openRefund(tx, order);
    const { party, voided } = await acceptedMoney(tx, order.id);
    if (!party || voided) {
      throw new ConflictError('دریافت پول این سفارش در خزانه باطل شده است، پس برگشتی برایش ثبت نمی‌شود؛ پیگیری را با نوشتن دلیل ببندید.', undefined, 'STOREFRONT_REFUND_RECEIPT_VOIDED');
    }
    const amount = rialText(refund.amount);
    const row = await TreasuryTransactionService.createTreasuryTransaction({
      type: 'payment', method: 'bank_transfer', amount: Number(amount), currency: 'IRR', bankAccountId, ...party, trackingNumber: reference,
      description: `برگشت پول سفارش سایت ${order.orderNumber}`,
      userId: actor.userId, username: actor.username, audit: { req, userFullName: actor.userFullName },
    }, tx);
    await tx.update(storefrontOrderRefunds).set({ status: 'paid', treasuryTransactionId: row.id, closedBy: actor.username, closedAt: systemNowUtcIso() })
      .where(eq(storefrontOrderRefunds.id, refund.id));
    const updated = await moveOrder(tx, order, actor.username, {});
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `پول سفارش سایت ${order.orderNumber} به خریدار برگشت داده شد`,
      details: { before: { refund: 'open' }, after: { refund: 'paid', amount, treasuryTransactionId: row.id } },
    });
    return adminOrderView(tx, updated);
  });
}

export async function closeRefund(req: Request, id: number, input: { note: string; version: number }): Promise<AdminOrderDetail> {
  await assertMayMoveMoney(req);
  const note = cleanText(input.note, REVIEW_NOTE_MAX);
  if (!note) throw new ValidationError(`دلیل بستن بی برگشت پول را بنویسید (حداکثر ${REVIEW_NOTE_MAX.toLocaleString('fa-IR')} نویسه).`, undefined, 'STOREFRONT_REFUND_NOTE_REQUIRED');
  const actor = actorOf(req);
  return orm.transaction(async (tx) => {
    const order = await lockedOrder(tx, id, input.version);
    const refund = await openRefund(tx, order);
    await tx.update(storefrontOrderRefunds).set({ status: 'closed', treasuryTransactionId: null, note, closedBy: actor.username, closedAt: systemNowUtcIso() }).where(eq(storefrontOrderRefunds.id, refund.id));
    const updated = await moveOrder(tx, order, actor.username, {});
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `پیگیری پول سفارش سایت ${order.orderNumber} بی برگشت بسته شد`,
      details: { before: { refund: 'open' }, after: { refund: 'closed', amount: rialText(refund.amount), note } },
    });
    return adminOrderView(tx, updated);
  });
}
