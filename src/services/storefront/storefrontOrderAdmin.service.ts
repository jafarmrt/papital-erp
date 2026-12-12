import fs from 'fs';
import type { Request } from 'express';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { and, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { customers, documentItems, documents, personnel, storefrontOrders, storefrontPaymentReceipts } from '../../db/schema.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { OptimisticLockError } from '../../lib/occHelper.js';
import { phoneSearchKey } from '../../lib/search/phoneMatchKey.js';
import { foldedContains } from '../../lib/search/searchSql.js';
import { toLatinDigits } from '../../lib/numericInput.js';
import { userHasRoleOrPermission } from '../../middleware/authorize.js';
import {
  OPEN_ORDER_STATUSES, REJECT_REASON_MAX, TRACKING_CODE_MAX, cleanText, isOrderStatus, type OrderStatus,
} from '../../lib/storefront/storefrontOrderRules.js';
import type { AdminOrderDetail, AdminOrderPage } from '../../lib/storefront/storefrontOrderContracts.js';
import { lockStockItems } from '../inventory/stockItemLocks.js';
import { documentAuditDetails } from '../documents/documentAudit.js';
import { DocumentService } from '../document.service.js';
import { TreasuryTransactionService } from '../accounting/treasury/treasuryTransaction.service.js';
import { adminOrderView, paymentMethodOf, type OrderRecord } from './storefrontOrderView.js';
import { receiptImageFile } from './storefrontReceiptImage.js';
import { rialText } from './storefrontShipping.service.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';
import { queueOrderSms } from './storefrontSms.service.js';
import { releaseDiscount } from './storefrontDiscountApply.js';
import { qualifiedColumn } from '../../db/qualifiedColumn.js';

/**
 * v11 phase 8.2a (start plan §5): the «سفارش‌های سایت» screen of the ERP. Every action locks the order row first and
 * checks the version the screen was opened with (`AGENTS.md` §2.7), then works in one transaction with one audit row:
 * - confirm: the receipts still waiting (up to three since launch pack part 6, all of them, named by the screen) must add
 *   up to the order's payable amount; the stock rows of the order are locked, then one treasury receipt per transfer is
 *   posted into the chosen account through the one treasury path, linked to the proforma (bank, then document, the
 *   treasury's lock order), and the proforma is finalized into the invoice through the documents service
 *   (stock out of the site's warehouse, the draft voucher). It needs, besides `site_orders.manage`, the treasury and
 *   finalize permissions, since it moves money and stock.
 * - reject: the receipt gets its reason; with no other receipt waiting, the order waits for payment again with a fresh
 *   reservation window.
 * - cancel: the proforma is voided (its reservation released) through the documents service.
 * - approve on account (8.2b part 2): an on-account order's proforma becomes the invoice, with no treasury row.
 * - fulfil: «ارسال‌شده» with the post's tracking code, then «تحویل‌شده».
 */
export const ADMIN_ORDER_PAGE_MAX = 100;

export interface AdminOrderQuery {
  page: number;
  limit: number;
  status: OrderStatus | 'open' | '';
  q: string;
}

const actorOf = (req: Request) => ({
  userId: req.user?.id, username: req.user?.fullName || req.user?.username || 'کاربر', userFullName: req.user?.fullName,
});

export async function listOrders(query: AdminOrderQuery): Promise<AdminOrderPage> {
  const page = Math.max(1, query.page);
  const limit = Math.min(ADMIN_ORDER_PAGE_MAX, Math.max(1, query.limit));
  const conditions: SQL[] = [];
  if (query.status === 'open') conditions.push(inArray(storefrontOrders.status, [...OPEN_ORDER_STATUSES]));
  else if (query.status) conditions.push(eq(storefrontOrders.status, query.status));
  const q = query.q.trim();
  if (q) {
    const phoneKey = phoneSearchKey(q);
    const matches: SQL[] = [eq(storefrontOrders.orderNumber, toLatinDigits(q))];
    const text = foldedContains([storefrontOrders.recipientName, storefrontOrders.city], q);
    if (text) matches.push(text);
    if (phoneKey) matches.push(foldedContains([storefrontOrders.phoneKey], phoneKey)!);
    conditions.push(or(...matches)!);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const [{ total }] = await orm.select({ total: sql<number>`count(*)::int` }).from(storefrontOrders).where(where);
  const rows = await orm.select({
    id: storefrontOrders.id, number: storefrontOrders.orderNumber, createdAt: storefrontOrders.createdAt,
    recipientName: storefrontOrders.recipientName, phone: storefrontOrders.phone, city: storefrontOrders.city, status: storefrontOrders.status,
    payableAmount: storefrontOrders.payableAmount, reserveUntil: storefrontOrders.reserveUntil,
    paymentMethod: storefrontOrders.paymentMethod,
    hasPendingReceipt: sql<boolean>`EXISTS (SELECT 1 FROM storefront_payment_receipts r WHERE r.order_id = ${qualifiedColumn(storefrontOrders.id)} AND r.status = 'pending')`,
  }).from(storefrontOrders).where(where)
    .orderBy(desc(storefrontOrders.createdAt), desc(storefrontOrders.id))
    .limit(limit).offset((page - 1) * limit);
  return {
    data: rows.map(r => {
      const status: OrderStatus = isOrderStatus(r.status) ? r.status : 'awaiting_payment';
      return {
        id: r.id, number: r.number, createdAt: r.createdAt, recipientName: r.recipientName, phone: r.phone, city: r.city, status,
        payableAmount: rialText(r.payableAmount), hasPendingReceipt: Boolean(r.hasPendingReceipt),
        payBefore: status === 'awaiting_payment' || status === 'awaiting_approval' ? r.reserveUntil : null,
        paymentMethod: paymentMethodOf(r),
      };
    }),
    total, page, limit,
  };
}

async function orderById(executor: DbExecutor, id: number, lock = false): Promise<OrderRecord> {
  const query = executor.select().from(storefrontOrders).where(eq(storefrontOrders.id, id));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw new NotFoundError('سفارش سایت پیدا نشد.', undefined, 'STOREFRONT_ORDER_NOT_FOUND');
  return row;
}

export async function orderDetail(id: number): Promise<AdminOrderDetail> {
  return adminOrderView(orm, await orderById(orm, id));
}

/** Locks the order and checks the screen's version (stale = 409) */
async function lockedOrder(tx: DbExecutor, id: number, version: number): Promise<OrderRecord> {
  const order = await orderById(tx, id, true);
  if (order.version !== version) {
    throw new OptimisticLockError({ entityType: 'StorefrontOrder', entityId: String(id), expectedVersion: version, currentVersion: order.version });
  }
  return order;
}

async function moveOrder(tx: DbExecutor, order: OrderRecord, by: string, set: PgUpdateSetSource<typeof storefrontOrders>): Promise<OrderRecord> {
  const [row] = await tx.update(storefrontOrders).set({ ...set, updatedAt: systemNowUtcIso(), updatedBy: by, version: sql`${storefrontOrders.version} + 1` })
    .where(eq(storefrontOrders.id, order.id)).returning();
  return row;
}

/**
 * v12 phase 10 (launch pack part 6): the receipts a confirm names must be every receipt of the order still waiting, so
 * the screen confirms the sum it showed; any other set (one left out, a reviewed one, another order's) is refused
 */
async function pendingReceipts(tx: DbExecutor, order: OrderRecord, receiptIds: readonly number[]) {
  const waiting = await tx.select().from(storefrontPaymentReceipts)
    .where(and(eq(storefrontPaymentReceipts.orderId, order.id), eq(storefrontPaymentReceipts.status, 'pending')))
    .orderBy(storefrontPaymentReceipts.id).for('update');
  const named = new Set(receiptIds);
  if (named.size !== receiptIds.length || waiting.length !== named.size || waiting.some(r => !named.has(r.id))) {
    throw new ConflictError('رسیدهای در انتظار این سفارش تغییر کرده‌اند؛ سفارش را دوباره باز کنید.', undefined, 'STOREFRONT_RECEIPTS_CHANGED');
  }
  return waiting;
}

async function pendingReceipt(tx: DbExecutor, order: OrderRecord, receiptId: number) {
  const [receipt] = await tx.select().from(storefrontPaymentReceipts)
    .where(and(eq(storefrontPaymentReceipts.id, receiptId), eq(storefrontPaymentReceipts.orderId, order.id))).for('update');
  if (!receipt) throw new NotFoundError('رسید پیدا نشد.', undefined, 'STOREFRONT_RECEIPT_NOT_FOUND');
  if (receipt.status !== 'pending') throw new ConflictError('این رسید پیش‌تر بررسی شده است.', undefined, 'STOREFRONT_RECEIPT_REVIEWED');
  return receipt;
}

const assertOpen = (order: OrderRecord) => {
  if (!OPEN_ORDER_STATUSES.includes(order.status as OrderStatus)) {
    throw new ConflictError('این سفارش دیگر در انتظار پرداخت نیست.', undefined, 'STOREFRONT_ORDER_NOT_OPEN');
  }
};

/** The order's document must still be its live proforma (a colleague may have voided or finalized it in the ERP) */
async function assertLiveProforma(tx: DbExecutor, order: OrderRecord): Promise<void> {
  const [doc] = await tx.select({ status: documents.status, isDeleted: documents.isDeleted }).from(documents).where(eq(documents.id, order.documentId));
  if (!doc || doc.isDeleted === 1 || doc.status !== 'proforma') {
    throw new ConflictError('پیش‌فاکتور این سفارش در ERP باطل یا قطعی شده است؛ سفارش را از همان سند پیگیری کنید.', undefined, 'STOREFRONT_PROFORMA_CHANGED');
  }
}

export async function confirmPayment(req: Request, id: number, input: { receiptIds: number[]; version: number }): Promise<AdminOrderDetail> {
  const mayPost = await userHasRoleOrPermission(req.user, 'accounting.treasury');
  const mayFinalize = await userHasRoleOrPermission(req.user, 'documents.finalize');
  if (!mayPost || !mayFinalize) {
    throw new ForbiddenError('تأیید پرداخت دریافت خزانه ثبت می‌کند و فاکتور را قطعی می‌کند؛ مجوز خزانه و قطعی کردن سند هم لازم است.', undefined, 'STOREFRONT_CONFIRM_FORBIDDEN');
  }
  const actor = actorOf(req);
  const settings = await storefrontSettingValues(orm);
  if (!settings.treasuryAccountId) {
    throw new ValidationError('حساب دریافت کارت‌به‌کارت در تنظیمات «فروشگاه سایت» انتخاب نشده است.', undefined, 'STOREFRONT_TREASURY_ACCOUNT_UNSET');
  }
  return orm.transaction(async (tx) => {
    const order = await lockedOrder(tx, id, input.version);
    assertOpen(order);
    const receipts = await pendingReceipts(tx, order, input.receiptIds);
    const payable = rialText(order.payableAmount);
    const sum = receipts.reduce((total, r) => total + BigInt(rialText(r.amount)), 0n).toString();
    if (sum !== payable) {
      throw new ValidationError(
        receipts.length > 1
          ? 'جمع رسیدهای در انتظار با مبلغ قابل پرداخت سفارش برابر نیست؛ منتظر رسید دیگر خریدار بمانید، رسید نادرست را رد کنید یا با خریدار هماهنگ کنید.'
          : 'مبلغ رسید با مبلغ قابل پرداخت سفارش برابر نیست؛ منتظر رسید دیگر خریدار بمانید، رسید را رد کنید یا با خریدار هماهنگ کنید.',
        { receipts: sum, payable }, 'STOREFRONT_RECEIPT_AMOUNT_MISMATCH',
      );
    }
    // the document's items first (its finalize locks them again), then the treasury's bank and document locks
    const lines = await tx.select({ itemId: documentItems.itemId }).from(documentItems)
      .where(and(eq(documentItems.documentId, order.documentId), eq(documentItems.isDeleted, 0)));
    await lockStockItems(tx, lines.map(l => l.itemId));
    await assertLiveProforma(tx, order);
    // v12 phase 8c review: the receipt names the order's ERP customer as the ERP keeps it (an existing customer found by
    // the phone keeps its own name, whatever name the buyer typed), as the invoice's voucher row does
    // the link is read under a share lock (delta review of #508): a party edit that drops or changes it waits for this
    // confirm, so the receipt's form and the invoice's stamp read the same link (items, then the customer, then the bank;
    // the party edit itself locks a newly linked personnel row and then writes the customer row, and confirm locks no
    // personnel row, so the two never wait on each other in a cycle)
    const [party] = await tx.select({ name: customers.name, personnelId: customers.personnelId, runningAccount: customers.runningAccount })
      .from(customers).where(eq(customers.id, order.customerId)).for('share');
    // v12 colleague sales: a buyer linked to a colleague has the invoice settled from their running account at its finalize,
    // so the money they paid goes to that same running account («حساب جاری همکار», 3208, on their detail), not on the invoice
    const colleagueBuyer = party?.runningAccount === 'colleague' && !!party.personnelId;
    const [colleague] = colleagueBuyer
      ? await tx.select({ fullName: personnel.fullName }).from(personnel).where(eq(personnel.id, party.personnelId!))
      : [];
    const colleagueName = colleague?.fullName ?? '';
    if (party?.runningAccount === 'partner') {
      throw new ConflictError(
        'خریدار این سفارش به یک شریک وصل است و بدهی شریک به یورو است، ولی سفارش سایت ریالی است و فاکتورش قطعی نمی‌شود. سفارش را لغو کنید و فروش به شریک را در ERP با فاکتور یورویی ثبت کنید؛ پولش را در خزانه با کاربرد «حساب جاری شریک» بگیرید.',
        undefined, 'STOREFRONT_ORDER_PARTNER_BUYER',
      );
    }
    // v12 phase 7 and phase 10 (TD-1393): the order leaves the open statuses before the receipt is linked to its proforma
    // and the proforma is finalized, so the guards for an open site order's proforma (the documents package's
    // siteOrderLock.ts, the treasury's siteOrderSettlement.ts) let this, its own path, through; one transaction either way
    const now = systemNowUtcIso();
    const updated = await moveOrder(tx, order, actor.username, { status: 'paid', paidAt: now });
    // launch pack part 6: one treasury receipt per bank transfer, each with its own reference, so the bank statement
    // reconciles line by line; together they settle the proforma's whole amount
    const posted: Array<{ receiptId: number; treasuryTransactionId: number }> = [];
    for (const [index, receipt] of receipts.entries()) {
      const kind = receipt.transferKind === 'sheba' ? 'پایا/ساتنا (شبا)' : 'کارت‌به‌کارت';
      const part = receipts.length > 1 ? ` (${index + 1} از ${receipts.length})` : '';
      const row = await TreasuryTransactionService.createTreasuryTransaction({
        type: 'receipt', method: 'bank_transfer', amount: Number(rialText(receipt.amount)), currency: 'IRR', bankAccountId: settings.treasuryAccountId,
        ...(colleagueBuyer
          ? { partyType: 'personnel', partyId: party.personnelId!, purpose: 'colleague_account', partyName: colleagueName || party.name }
          : { partyType: 'customer', partyId: order.customerId, partyName: party?.name || order.buyerName || order.recipientName, documentId: order.documentId }),
        trackingNumber: receipt.reference,
        description: `دریافت ${kind} سفارش سایت ${order.orderNumber}${part}`,
        userId: actor.userId, username: actor.username, audit: { req, userFullName: actor.userFullName },
      }, tx);
      posted.push({ receiptId: receipt.id, treasuryTransactionId: row.id });
    }
    const change = await DocumentService.finalizeDocument(order.documentId, actor.username, tx);
    if (change) {
      await logActivity({
        req, tx, action: 'UPDATE', entity: 'اسناد انبار', entityId: order.documentId,
        description: `نهایی‌سازی پیش‌فاکتور سفارش سایت ${order.orderNumber} با تأیید پرداخت (فاکتور "${change.after?.refNumber ?? order.documentId}")`,
        details: documentAuditDetails(change.before, change.after),
      });
    }
    for (const row of posted) {
      await tx.update(storefrontPaymentReceipts).set({
        status: 'accepted', reviewedBy: actor.username, reviewedAt: now, treasuryTransactionId: row.treasuryTransactionId,
      }).where(eq(storefrontPaymentReceipts.id, row.receiptId));
    }
    await queueOrderSms(tx, updated, 'order_paid');
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `پرداخت سفارش سایت ${order.orderNumber} تأیید شد` + (receipts.length > 1 ? ` (${receipts.length} رسید)` : ''),
      details: { before: { status: order.status }, after: { status: 'paid', receipts: posted, amount: payable } },
    });
    return adminOrderView(tx, updated);
  });
}

/**
 * v11 phase 8.2b part 2 (start plan §6): «تأیید سفارش به حساب». An on-account order needs no receipt: the colleague,
 * having looked at the customer's balance and the group's credit limit in the ERP, turns its proforma into the invoice
 * on the customer's account (stock out of the site's warehouse, the draft voucher), in one transaction. No treasury row
 * is made, so only the finalize permission is needed besides `site_orders.manage`. The balance never goes to the site.
 */
export async function approveOnAccount(req: Request, id: number, input: { version: number }): Promise<AdminOrderDetail> {
  if (!(await userHasRoleOrPermission(req.user, 'documents.finalize'))) {
    throw new ForbiddenError('تأیید سفارش به حساب فاکتور را قطعی می‌کند؛ مجوز قطعی کردن سند هم لازم است.', undefined, 'STOREFRONT_CONFIRM_FORBIDDEN');
  }
  const actor = actorOf(req);
  return orm.transaction(async (tx) => {
    const order = await lockedOrder(tx, id, input.version);
    if (order.status !== 'awaiting_approval' || paymentMethodOf(order) !== 'on_account') {
      throw new ConflictError('این سفارش در انتظار تأیید به حساب نیست.', undefined, 'STOREFRONT_ORDER_NOT_OPEN');
    }
    const lines = await tx.select({ itemId: documentItems.itemId }).from(documentItems)
      .where(and(eq(documentItems.documentId, order.documentId), eq(documentItems.isDeleted, 0)));
    await lockStockItems(tx, lines.map(l => l.itemId));
    await assertLiveProforma(tx, order);
    // v12 phase 7: out of the open statuses first, so the open site order guard of the documents package lets this through
    const updated = await moveOrder(tx, order, actor.username, { status: 'confirmed', confirmedAt: systemNowUtcIso() });
    const change = await DocumentService.finalizeDocument(order.documentId, actor.username, tx);
    if (change) {
      await logActivity({
        req, tx, action: 'UPDATE', entity: 'اسناد انبار', entityId: order.documentId,
        description: `نهایی‌سازی پیش‌فاکتور سفارش سایت ${order.orderNumber} با تأیید سفارش به حساب (فاکتور "${change.after?.refNumber ?? order.documentId}")`,
        details: documentAuditDetails(change.before, change.after),
      });
    }
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `سفارش سایت ${order.orderNumber} به حساب تأیید شد`,
      details: { before: { status: order.status }, after: { status: 'confirmed', paymentMethod: 'on_account', payable: rialText(order.payableAmount) } },
    });
    return adminOrderView(tx, updated);
  });
}

export async function rejectReceipt(req: Request, id: number, input: { receiptId: number; reason: string; version: number }): Promise<AdminOrderDetail> {
  const reason = cleanText(input.reason, REJECT_REASON_MAX);
  if (!reason) throw new ValidationError('دلیل رد رسید را بنویسید؛ خریدار آن را می‌بیند.', undefined, 'STOREFRONT_REJECT_REASON_REQUIRED');
  const actor = actorOf(req);
  const settings = await storefrontSettingValues(orm);
  return orm.transaction(async (tx) => {
    const order = await lockedOrder(tx, id, input.version);
    assertOpen(order);
    const receipt = await pendingReceipt(tx, order, input.receiptId);
    await tx.update(storefrontPaymentReceipts).set({ status: 'rejected', rejectReason: reason, reviewedBy: actor.username, reviewedAt: systemNowUtcIso() })
      .where(eq(storefrontPaymentReceipts.id, receipt.id));
    // launch pack part 6: while another receipt of the order still waits, the order keeps waiting for review (its clock
    // stays stopped) and the buyer may send one in place of this; with none left, the buyer gets a fresh window to pay or
    // send the right receipt, and the proforma keeps its reservation meanwhile
    const [{ waiting }] = await tx.select({ waiting: sql<number>`count(*)::int` }).from(storefrontPaymentReceipts)
      .where(and(eq(storefrontPaymentReceipts.orderId, order.id), eq(storefrontPaymentReceipts.status, 'pending')));
    const updated = await moveOrder(tx, order, actor.username, waiting > 0 ? { status: 'payment_submitted' } : {
      status: 'awaiting_payment', reserveUntil: sql`GREATEST(${storefrontOrders.reserveUntil}, now() + make_interval(hours => ${settings.reservationHours}))`,
    });
    await queueOrderSms(tx, updated, 'receipt_rejected');
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `رسید سفارش سایت ${order.orderNumber} رد شد`,
      details: { before: { status: order.status }, after: { status: updated.status, receiptId: receipt.id, reason, pendingReceipts: waiting } },
    });
    return adminOrderView(tx, updated);
  });
}

/** Voids the order's proforma (its reservation is released) and cancels the order; used by the screen and the expiry sweep */
export async function cancelOpenOrder(tx: DbExecutor, order: OrderRecord, reason: 'staff' | 'expired', actor: { userId?: number; username: string; userFullName?: string }): Promise<OrderRecord> {
  const [doc] = await tx.select({ status: documents.status, isDeleted: documents.isDeleted }).from(documents).where(eq(documents.id, order.documentId));
  // a proforma or a draft (made one in the ERP before v12) is voided with the order; a final invoice is the sales return's
  if (doc && doc.isDeleted === 0 && doc.status === 'final') {
    throw new ConflictError('پیش‌فاکتور این سفارش در ERP قطعی شده است؛ لغو آن از مسیر برگشت از فروش است.', undefined, 'STOREFRONT_PROFORMA_CHANGED');
  }
  // v12 phase 7: the order is cancelled before its proforma is voided, so the documents package's open site order guard
  // lets this, its own path, through (one transaction: a refused void rolls the cancel back)
  const cancelled = await moveOrder(tx, order, actor.username, { status: 'cancelled', cancelReason: reason, cancelledAt: systemNowUtcIso() });
  if (doc && doc.isDeleted === 0) {
    await DocumentService.deleteDocument(order.documentId, actor.username, tx, {
      actor, note: reason === 'expired' ? `مهلت پرداخت سفارش سایت ${order.orderNumber} گذشت` : `لغو سفارش سایت ${order.orderNumber}`,
    });
  }
  await tx.update(storefrontPaymentReceipts).set({ status: 'rejected', rejectReason: 'سفارش لغو شد', reviewedBy: actor.username, reviewedAt: systemNowUtcIso() })
    .where(and(eq(storefrontPaymentReceipts.orderId, order.id), eq(storefrontPaymentReceipts.status, 'pending')));
  // v11 phase 8.2c: a cancelled order (by a colleague or when its time ran out) gives its discount code's use back
  await releaseDiscount(tx, order.id);
  await queueOrderSms(tx, cancelled, 'order_cancelled');
  return cancelled;
}

export async function cancelOrder(req: Request, id: number, input: { version: number }): Promise<AdminOrderDetail> {
  const actor = actorOf(req);
  return orm.transaction(async (tx) => {
    const order = await lockedOrder(tx, id, input.version);
    assertOpen(order);
    const updated = await cancelOpenOrder(tx, order, 'staff', actor);
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `سفارش سایت ${order.orderNumber} لغو شد`,
      details: { before: { status: order.status }, after: { status: 'cancelled', cancelReason: 'staff' } },
    });
    return adminOrderView(tx, updated);
  });
}

export async function fulfilOrder(req: Request, id: number, input: { status: 'shipped' | 'delivered'; trackingCode: string; version: number }): Promise<AdminOrderDetail> {
  const actor = actorOf(req);
  const trackingText = String(input.trackingCode ?? '').trim();
  const trackingCode = trackingText ? cleanText(trackingText, TRACKING_CODE_MAX) : '';
  if (trackingCode === null) throw new ValidationError(`کد رهگیری حداکثر ${TRACKING_CODE_MAX.toLocaleString('fa-IR')} نویسه است.`, undefined, 'STOREFRONT_TRACKING_CODE_INVALID');
  return orm.transaction(async (tx) => {
    const order = await lockedOrder(tx, id, input.version);
    const from: readonly string[] = input.status === 'shipped' ? ['paid', 'confirmed'] : ['shipped'];
    if (!from.includes(order.status)) {
      throw new ConflictError(input.status === 'shipped' ? 'فقط سفارش پرداخت‌شده یا تأییدشده به حساب ارسال می‌شود.' : 'فقط سفارش ارسال‌شده تحویل می‌شود.', undefined, 'STOREFRONT_ORDER_STEP_INVALID');
    }
    const now = systemNowUtcIso();
    const updated = await moveOrder(tx, order, actor.username, input.status === 'shipped'
      ? { status: 'shipped', shippedAt: now, trackingCode: trackingCode || order.trackingCode }
      : { status: 'delivered', deliveredAt: now, ...(trackingCode ? { trackingCode } : {}) });
    await queueOrderSms(tx, updated, input.status === 'shipped' ? 'order_shipped' : 'order_delivered');
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'سفارش سایت', entityId: order.id,
      description: `سفارش سایت ${order.orderNumber} ${input.status === 'shipped' ? 'ارسال' : 'تحویل'} شد`,
      details: { before: { status: order.status, trackingCode: order.trackingCode }, after: { status: updated.status, trackingCode: updated.trackingCode } },
    });
    return adminOrderView(tx, updated);
  });
}

/** The photo a buyer sent with a receipt of this order (at most 3 MB, so it is read whole); 404 when there is none */
export async function receiptImage(orderId: number, receiptId: number): Promise<{ buffer: Buffer; mime: string }> {
  const notFound = new NotFoundError('تصویری برای این رسید نیست.', undefined, 'STOREFRONT_RECEIPT_IMAGE_NOT_FOUND');
  const [receipt] = await orm.select({ id: storefrontPaymentReceipts.id }).from(storefrontPaymentReceipts)
    .where(and(eq(storefrontPaymentReceipts.id, receiptId), eq(storefrontPaymentReceipts.orderId, orderId)));
  if (!receipt) throw notFound;
  const file = await receiptImageFile(orm, receipt.id);
  if (!file) throw notFound;
  try {
    return { buffer: await fs.promises.readFile(file.absolutePath), mime: file.mime };
  } catch {
    throw notFound;
  }
}
