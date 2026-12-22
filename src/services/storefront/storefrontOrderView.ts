import { and, asc, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import {
  documentItems, documents, items, storefrontBuyerAccounts, storefrontDiscountCodes, storefrontBuyerGroups, storefrontOrderRefunds, storefrontOrders,
  storefrontPaymentReceipts, storefrontProducts, treasuryTransactions,
} from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import {
  CANCEL_REASON_TITLES, NEXT_FULFILMENT, ORDER_STATUS_TITLES, PAYMENT_METHOD_TITLES, RECEIPTS_PENDING_MAX, RECEIPTS_PER_ORDER_MAX,
  RECEIPT_STATUS_TITLES, RECEIPT_TRANSFER_KIND_TITLES, isCancelReason, isOrderStatus, isPaymentMethod, isReceiptStatus, isReceiptTransferKind, tomanText, type CancelReason, type OrderStatus, type PaymentMethod, type ReceiptStatus,
} from '../../lib/storefront/storefrontOrderRules.js';
import { LATE_CANCEL_REASONS, REFUND_STATUS_TITLES, isRefundStatus } from '../../lib/storefront/storefrontOrderFollowUp.js';
import type { AdminOrderDetail, AdminReceipt, AdminRefund, BuyerOrder, BuyerOrderLine } from '../../lib/storefront/storefrontOrderContracts.js';
import type { StorefrontSettingValues } from '../../lib/storefront/storefrontContracts.js';
import { rialText } from './storefrontShipping.service.js';
import { receiptIdsWithImage } from './storefrontReceiptImage.js';
import { receiptWarnings } from './storefrontReceiptWarnings.js';
import { appliedDiscount } from './storefrontDiscountApply.js';
import type { AppliedDiscount } from '../../lib/storefront/storefrontDiscountContracts.js';

/**
 * v11 phase 8.2a: what a buyer and the ERP orders screen see of an order. The lines are read from the order's document
 * (the proforma, or the invoice it became), so the site shows exactly what the ERP sold; the payment card is shown only
 * while the order waits for payment, and the buyer's answer has no ERP id, document number or reviewer.
 */
export type OrderRecord = typeof storefrontOrders.$inferSelect;
type ReceiptRecord = typeof storefrontPaymentReceipts.$inferSelect;

const status = (order: OrderRecord): OrderStatus => (isOrderStatus(order.status) ? order.status : 'awaiting_payment');
export const paymentMethodOf = (order: Pick<OrderRecord, 'paymentMethod'>): PaymentMethod => (isPaymentMethod(order.paymentMethod) ? order.paymentMethod : 'card');

/** v12: the lines of a voided proforma are soft-deleted with it, and are still what a cancelled order had */
async function linesOf(executor: DbExecutor, documentId: number): Promise<BuyerOrderLine[]> {
  const rows = await executor.select({
    slug: storefrontProducts.slug, sku: items.code, name: items.name,
    quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount,
  }).from(documentItems)
    .innerJoin(items, eq(items.id, documentItems.itemId))
    .innerJoin(documents, eq(documents.id, documentItems.documentId))
    .leftJoin(storefrontProducts, eq(storefrontProducts.itemId, documentItems.itemId))
    .where(and(eq(documentItems.documentId, documentId), sql`COALESCE(${documentItems.isDeleted}, 0) = COALESCE(${documents.isDeleted}, 0)`))
    .orderBy(asc(documentItems.id));
  return rows.map(r => {
    const unit = r.unitPrice ?? fin(0);
    const line = unit.multiply(r.quantity).subtract(r.discount ?? fin(0));
    return { slug: r.slug ?? '', sku: r.sku, name: r.name, quantity: Number(r.quantity), unitPrice: unit.round(0).toString(), lineAmount: line.round(0).toString() };
  });
}

async function receiptsOf(executor: DbExecutor, orderId: number): Promise<ReceiptRecord[]> {
  return executor.select().from(storefrontPaymentReceipts).where(eq(storefrontPaymentReceipts.orderId, orderId)).orderBy(asc(storefrontPaymentReceipts.id));
}

const receiptStatus = (value: string): ReceiptStatus => (isReceiptStatus(value) ? value : 'pending');
const cancelReasonOf = (order: OrderRecord): CancelReason | null => (isCancelReason(order.cancelReason) ? order.cancelReason : null);

/** v12: a card order that ended with no colleague's cancel: a receipt of it is a late payment, and it may be revived */
export const endedByItself = (order: Pick<OrderRecord, 'status' | 'cancelReason' | 'paymentMethod'>): boolean =>
  order.status === 'cancelled' && paymentMethodOf(order) === 'card' && LATE_CANCEL_REASONS.includes(order.cancelReason as CancelReason);

type RefundRecord = typeof storefrontOrderRefunds.$inferSelect;
async function refundOf(executor: DbExecutor, orderId: number): Promise<RefundRecord | null> {
  const [refund] = await executor.select().from(storefrontOrderRefunds).where(eq(storefrontOrderRefunds.orderId, orderId));
  return refund ?? null;
}

/**
 * v12: whether an ended order still takes a receipt: for `lateReceiptDays` after it ended (0 = never), until its money is
 * taken to go back
 */
export async function takesLateReceipt(executor: DbExecutor, order: OrderRecord, lateReceiptDays: number): Promise<boolean> {
  if (!endedByItself(order) || lateReceiptDays <= 0 || order.cancelledAt === null) return false;
  const [{ open }] = (await executor.execute(sql`SELECT (${order.cancelledAt}::timestamptz + make_interval(days => ${lateReceiptDays}) > now()) AS open`)).rows as Array<{ open: boolean }>;
  return open && await refundOf(executor, order.id) === null;
}

/** v11 phase 8.2c: the code the order used (its title as it is now) and the amount taken off its lines */
async function discountOf(executor: DbExecutor, order: OrderRecord): Promise<AppliedDiscount | null> {
  if (order.discountCodeId === null) return null;
  const [code] = await executor.select({ title: storefrontDiscountCodes.title }).from(storefrontDiscountCodes)
    .where(eq(storefrontDiscountCodes.id, order.discountCodeId));
  return appliedDiscount(order.discountCode, code?.title ?? '', rialText(order.discountAmount));
}

async function common(executor: DbExecutor, order: OrderRecord) {
  const orderStatus = status(order);
  const reason = cancelReasonOf(order);
  const payable = rialText(order.payableAmount);
  return {
    number: order.orderNumber,
    status: orderStatus,
    statusTitle: ORDER_STATUS_TITLES[orderStatus],
    createdAt: order.createdAt,
    payBefore: orderStatus === 'awaiting_payment' ? order.reserveUntil : null,
    // v12 phase 8c (site review 2.5): the recipient's own phone when another person gave one, else the buyer's
    recipient: {
      name: order.recipientName, phone: order.recipientPhone || order.phone, province: order.province, city: order.city, address: order.address,
      postalCode: order.postalCode,
    },
    orderedBy: { name: order.buyerName || order.recipientName, phone: order.phone, email: order.email },
    gift: order.isGift === 1 ? { message: order.giftMessage } : null,
    note: order.buyerNote,
    shipping: {
      code: order.shippingMethodCode, title: order.shippingMethodTitle,
      kind: order.shippingOnDelivery === 1 ? 'on_delivery' as const : 'cost' as const, amount: rialText(order.shippingAmount),
    },
    lines: await linesOf(executor, order.documentId),
    itemsAmount: rialText(order.itemsAmount),
    saleAmount: rialText(order.saleAmount),
    payableAmount: payable,
    payableToman: tomanText(payable),
    trackingCode: order.trackingCode,
    cancelReason: reason,
    cancelReasonTitle: reason ? CANCEL_REASON_TITLES[reason] : '',
    paymentMethod: paymentMethodOf(order),
    paymentMethodTitle: PAYMENT_METHOD_TITLES[paymentMethodOf(order)],
    wholesale: order.buyerGroupId !== null,
    discount: await discountOf(executor, order),
  };
}

const buyerReceipt = (r: ReceiptRecord) => {
  const s = receiptStatus(r.status);
  const kind = isReceiptTransferKind(r.transferKind) ? r.transferKind : 'card';
  return {
    reference: r.reference, paidAt: r.paidAt, transferKind: kind, transferKindTitle: RECEIPT_TRANSFER_KIND_TITLES[kind], cardLast4: r.cardLast4,
    amount: rialText(r.amount),
    status: s, statusTitle: RECEIPT_STATUS_TITLES[s], rejectReason: r.rejectReason, createdAt: r.createdAt,
  };
};

/**
 * v12 phase 10 (launch pack part 6): the receipts waiting for review, what they add up to and what is still to be sent
 * (never below zero), in whole rial
 */
function pendingSum(order: OrderRecord, receipts: readonly ReceiptRecord[], late: boolean) {
  const waiting = receipts.filter(r => r.status === 'pending');
  const sum = waiting.reduce((total, r) => total + BigInt(rialText(r.amount) || '0'), 0n);
  const left = BigInt(rialText(order.payableAmount) || '0') - sum;
  // only an order still to be paid by receipts has anything left to send (a paid, cancelled or on-account one has none);
  // v12: and one that ended by itself while it still takes a receipt
  const payable = late || order.status === 'awaiting_payment' || order.status === 'payment_submitted';
  const remaining = (payable && left > 0n ? left : 0n).toString();
  return { waiting: waiting.length, covered: left === 0n, sums: { pendingAmount: sum.toString(), remainingAmount: remaining, remainingToman: tomanText(remaining) } };
}

export async function buyerOrderView(executor: DbExecutor, order: OrderRecord, settings: StorefrontSettingValues): Promise<BuyerOrder> {
  const base = await common(executor, order);
  const receipts = await receiptsOf(executor, order.id);
  const late = await takesLateReceipt(executor, order, settings.lateReceiptDays);
  const refund = order.status === 'cancelled' ? await refundOf(executor, order.id) : null;
  const { waiting, sums } = pendingSum(order, receipts, late);
  // an on-account order is never «awaiting_payment» or «payment_submitted», so it never shows the card; the card shows
  // while a receipt may be sent: before any waits, and while the waiting ones leave part of the amount unpaid
  const awaiting = base.status === 'awaiting_payment'
    || (base.status === 'payment_submitted' && sums.remainingAmount !== '0' && waiting < RECEIPTS_PENDING_MAX);
  return {
    ...base,
    payment: awaiting ? { cardNumber: settings.cardNumber, cardHolder: settings.cardHolder, bankName: settings.bankName, iban: settings.iban } : null,
    // v12: an ended order takes a late receipt but shows no card: nothing more should be paid for it
    canSendReceipt: (awaiting || (late && waiting < RECEIPTS_PENDING_MAX)) && sums.remainingAmount !== '0' && receipts.length < RECEIPTS_PER_ORDER_MAX,
    // one closed without paying it back (settled another way) is between the shop and the buyer, not on the page
    refund: refund && refund.status !== 'closed' ? { amount: rialText(refund.amount), returned: refund.status === 'paid' } : null,
    ...sums,
    receipts: receipts.map(buyerReceipt),
  };
}

async function adminRefund(executor: DbExecutor, orderId: number): Promise<AdminRefund | null> {
  const [row] = await executor.select({ refund: storefrontOrderRefunds, treasuryNumber: treasuryTransactions.transactionNumber }).from(storefrontOrderRefunds)
    .leftJoin(treasuryTransactions, eq(treasuryTransactions.id, storefrontOrderRefunds.treasuryTransactionId))
    .where(eq(storefrontOrderRefunds.orderId, orderId));
  if (!row) return null;
  const { refund } = row;
  const refundStatus = isRefundStatus(refund.status) ? refund.status : 'open';
  return {
    amount: rialText(refund.amount), status: refundStatus, statusTitle: REFUND_STATUS_TITLES[refundStatus], dueAt: refund.dueAt, note: refund.note,
    createdBy: refund.createdBy, createdAt: refund.createdAt, closedBy: refund.closedBy, closedAt: refund.closedAt, treasuryNumber: row.treasuryNumber ?? '',
  };
}

export async function adminOrderView(executor: DbExecutor, order: OrderRecord): Promise<AdminOrderDetail> {
  const base = await common(executor, order);
  const receipts = await receiptsOf(executor, order.id);
  const [doc] = await executor.select({ refNumber: documents.refNumber, status: documents.status, isDeleted: documents.isDeleted })
    .from(documents).where(eq(documents.id, order.documentId));
  const withImage = await receiptIdsWithImage(executor, receipts.map(r => r.id));
  const { waiting, covered, sums } = pendingSum(order, receipts, false);
  const pending = waiting > 0;
  const late = pending && endedByItself(order);
  const warnings = await receiptWarnings(executor, order, receipts);
  const refund = await adminRefund(executor, order.id);
  const open = base.status === 'awaiting_payment' || base.status === 'payment_submitted' || base.status === 'awaiting_approval';
  const [buyer] = order.buyerAccountId === null ? [] : await executor.select({
    accountId: storefrontBuyerAccounts.id, name: storefrontBuyerAccounts.name, companyName: storefrontBuyerAccounts.companyName,
  }).from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.id, order.buyerAccountId));
  const [group] = order.buyerGroupId === null ? [] : await executor.select({
    id: storefrontBuyerGroups.id, title: storefrontBuyerGroups.title, creditLimit: storefrontBuyerGroups.creditLimit,
  }).from(storefrontBuyerGroups).where(eq(storefrontBuyerGroups.id, order.buyerGroupId));
  return {
    ...base,
    ...sums,
    id: order.id,
    version: order.version,
    customerId: order.customerId,
    documentId: order.documentId,
    documentRef: doc?.refNumber ?? '',
    documentStatus: doc ? (doc.isDeleted === 1 ? 'voided' : String(doc.status ?? '')) : '',
    receipts: receipts.map((r): AdminReceipt => ({
      ...buyerReceipt(r), id: r.id, hasImage: withImage.has(r.id), reviewedBy: r.reviewedBy, reviewedAt: r.reviewedAt, treasuryTransactionId: r.treasuryTransactionId,
      warnings: warnings.get(r.id) ?? [], reviewNote: r.reviewNote,
    })),
    updatedBy: order.updatedBy,
    buyer: buyer ?? null,
    group: group ? { id: group.id, title: group.title, creditLimit: rialText(group.creditLimit) } : null,
    actions: {
      confirm: pending && covered && open, reject: pending && (open || late), cancel: open, approveOnAccount: base.status === 'awaiting_approval',
      fulfil: NEXT_FULFILMENT[base.status] ?? null, latePayment: late, refund: refund?.status === 'open',
    },
    refund,
  };
}
