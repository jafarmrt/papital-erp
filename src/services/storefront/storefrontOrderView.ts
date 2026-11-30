import { and, asc, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import {
  documentItems, documents, items, storefrontBuyerAccounts, storefrontDiscountCodes, storefrontBuyerGroups, storefrontOrders, storefrontPaymentReceipts, storefrontProducts,
} from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import {
  CANCEL_REASON_TITLES, NEXT_FULFILMENT, ORDER_STATUS_TITLES, PAYMENT_METHOD_TITLES, RECEIPTS_PENDING_MAX, RECEIPTS_PER_ORDER_MAX,
  RECEIPT_STATUS_TITLES, RECEIPT_TRANSFER_KIND_TITLES, isOrderStatus, isPaymentMethod, isReceiptTransferKind, tomanText, type CancelReason, type OrderStatus, type PaymentMethod, type ReceiptStatus,
} from '../../lib/storefront/storefrontOrderRules.js';
import type { AdminOrderDetail, AdminReceipt, BuyerOrder, BuyerOrderLine } from '../../lib/storefront/storefrontOrderContracts.js';
import type { StorefrontSettingsInput } from '../../lib/storefront/storefrontContracts.js';
import { rialText } from './storefrontShipping.service.js';
import { receiptIdsWithImage } from './storefrontReceiptImage.js';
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

async function linesOf(executor: DbExecutor, documentId: number): Promise<BuyerOrderLine[]> {
  const rows = await executor.select({
    slug: storefrontProducts.slug, sku: items.code, name: items.name,
    quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount,
  }).from(documentItems)
    .innerJoin(items, eq(items.id, documentItems.itemId))
    .leftJoin(storefrontProducts, eq(storefrontProducts.itemId, documentItems.itemId))
    .where(and(eq(documentItems.documentId, documentId), eq(documentItems.isDeleted, 0)))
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

function receiptStatus(value: string): ReceiptStatus {
  return value === 'accepted' || value === 'rejected' ? value : 'pending';
}

function cancelReasonOf(order: OrderRecord): CancelReason | null {
  return order.cancelReason === 'expired' || order.cancelReason === 'staff' ? order.cancelReason : null;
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
function pendingSum(order: OrderRecord, receipts: readonly ReceiptRecord[]) {
  const waiting = receipts.filter(r => r.status === 'pending');
  const sum = waiting.reduce((total, r) => total + BigInt(rialText(r.amount) || '0'), 0n);
  const left = BigInt(rialText(order.payableAmount) || '0') - sum;
  // only an order still to be paid by receipts has anything left to send (a paid, cancelled or on-account one has none)
  const payable = order.status === 'awaiting_payment' || order.status === 'payment_submitted';
  const remaining = (payable && left > 0n ? left : 0n).toString();
  return { waiting: waiting.length, covered: left === 0n, sums: { pendingAmount: sum.toString(), remainingAmount: remaining, remainingToman: tomanText(remaining) } };
}

export async function buyerOrderView(executor: DbExecutor, order: OrderRecord, settings: StorefrontSettingsInput): Promise<BuyerOrder> {
  const base = await common(executor, order);
  const receipts = await receiptsOf(executor, order.id);
  const { waiting, sums } = pendingSum(order, receipts);
  // an on-account order is never «awaiting_payment» or «payment_submitted», so it never shows the card; the card shows
  // while a receipt may be sent: before any waits, and while the waiting ones leave part of the amount unpaid
  const awaiting = base.status === 'awaiting_payment'
    || (base.status === 'payment_submitted' && sums.remainingAmount !== '0' && waiting < RECEIPTS_PENDING_MAX);
  return {
    ...base,
    payment: awaiting ? { cardNumber: settings.cardNumber, cardHolder: settings.cardHolder, bankName: settings.bankName, iban: settings.iban } : null,
    canSendReceipt: awaiting && sums.remainingAmount !== '0' && receipts.length < RECEIPTS_PER_ORDER_MAX,
    ...sums,
    receipts: receipts.map(buyerReceipt),
  };
}

export async function adminOrderView(executor: DbExecutor, order: OrderRecord): Promise<AdminOrderDetail> {
  const base = await common(executor, order);
  const receipts = await receiptsOf(executor, order.id);
  const [doc] = await executor.select({ refNumber: documents.refNumber, status: documents.status, isDeleted: documents.isDeleted })
    .from(documents).where(eq(documents.id, order.documentId));
  const withImage = await receiptIdsWithImage(executor, receipts.map(r => r.id));
  const { waiting, covered, sums } = pendingSum(order, receipts);
  const pending = waiting > 0;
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
    })),
    updatedBy: order.updatedBy,
    buyer: buyer ?? null,
    group: group ? { id: group.id, title: group.title, creditLimit: rialText(group.creditLimit) } : null,
    actions: {
      confirm: pending && covered && open, reject: pending && open, cancel: open, approveOnAccount: base.status === 'awaiting_approval',
      fulfil: NEXT_FULFILMENT[base.status] ?? null,
    },
  };
}
