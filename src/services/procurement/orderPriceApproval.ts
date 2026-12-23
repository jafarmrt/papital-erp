import { and, eq } from 'drizzle-orm';
import type { DbExecutor, DbTransaction } from '../../db/drizzle.js';
import { documentItems, documents, purchaseRequisitions, users } from '../../db/schema.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/customErrors.js';
import { actorDisplayName } from '../../lib/auth/actorDisplayName.js';
import { logActivity } from '../../lib/auditLogger.js';
import { netLineUnitPrice, normalizeCurrency, stockUnitPriceInIrr } from '../../lib/transactions/stockUnitPrice.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { orderPriceApprovalNotice, orderPriceApprovedNotice, PROCUREMENT_LINK } from '../../lib/notifications/notificationNotices.js';
import { checkOccVersion, nextVersion } from '../../lib/occHelper.js';
import { isSystemAdminRole, permissionDefinition } from '../../lib/permissions/permissionCatalog.js';
import {
  describeOrderPrices, ORDER_PRICE_APPROVE_PERMISSION, orderPriceOverruns, pendingOrderPrices, priceApprovalItem, pricesOthersSet,
  type OrderPriceApproval, type OrderPriceApprovalItem, type OrderPriceOverrun,
} from '../../lib/procurement/orderPriceLimit.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import type { PurchaseRequisitionItemRow } from '../../types.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { permissionHolderUserIdsWith } from '../auth/permissionHolders.js';
import { createNotifications } from '../notifications/notificationCreator.js';
import type { RequisitionActor } from './requisitionApproval.js';

/**
 * Full review fixes, package 2 (owner's decision, 2026-12-22: 20 percent): an order priced above the limit over the approved
 * estimate of its requisition enters stock only after another holder of the approve permission approved the price. The check reads
 * the stored lines at the finalize itself, so it holds on every path (delivery, «دریافت کالا», the document page, a workflow);
 * `documents.order_price_approval` keeps, for each item, who set the price and what was approved. The system admin may approve any
 * price, and one they set on an item that was not waiting is approved in their name.
 */

/** The money side of an order, as stored or about to be finalized */
export interface PricedOrder {
  currency: string | null;
  exchangeRate: DecimalValue;
  items: ReadonlyArray<{ itemId: number | null; quantity: DecimalValue; unitPrice: DecimalValue; discount: DecimalValue }>;
}

/**
 * The unit prices the goods would enter stock with: after the line's discount, in rial. Null for an old foreign-currency order
 * stored without a rate: it has no rial price, and its finalize asks for the rate anyway.
 */
export function orderUnitPrices(order: PricedOrder): Array<{ itemId: number; unitPrice: string }> | null {
  if (normalizeCurrency(order.currency) !== 'IRR' && !fin(order.exchangeRate).isPositive()) return null;
  return order.items.map(line => ({
    itemId: Number(line.itemId),
    unitPrice: stockUnitPriceInIrr(netLineUnitPrice(line.unitPrice ?? 0, line.quantity, line.discount), order.currency, order.exchangeRate).toString(),
  }));
}

/** The order as stored */
export async function storedOrderPrices(db: DbExecutor, documentId: number): Promise<PricedOrder | null> {
  const [doc] = await db.select({ currency: documents.currency, exchangeRate: documents.exchangeRate }).from(documents).where(eq(documents.id, documentId));
  if (!doc) return null;
  const items = await db.select({ itemId: documentItems.itemId, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount })
    .from(documentItems).where(and(eq(documentItems.documentId, documentId), eq(documentItems.isDeleted, 0))).orderBy(documentItems.id);
  return { ...doc, items };
}

async function requisitionRowsOf(db: DbExecutor, requisitionId: number): Promise<PurchaseRequisitionItemRow[]> {
  const [req] = await db.select({ items: purchaseRequisitions.items }).from(purchaseRequisitions).where(eq(purchaseRequisitions.id, requisitionId));
  return Array.isArray(req?.items) ? req.items as PurchaseRequisitionItemRow[] : [];
}

/** The stored approval with these items written over it */
function withItems(approval: OrderPriceApproval | null, items: readonly OrderPriceApprovalItem[]): OrderPriceApproval {
  const written = new Set(items.map(item => item.itemId));
  return { ...approval, items: [...(approval?.items ?? []).filter(item => !written.has(item.itemId)), ...items] };
}

async function auditPriceApproval(tx: DbTransaction, input: {
  documentId: number; refNumber: string | null; userId: number | null | undefined; username: string;
  before: OrderPriceApproval | null; after: OrderPriceApproval; prices: readonly OrderPriceOverrun[];
}): Promise<void> {
  await logActivity({
    tx,
    userId: input.userId ?? undefined,
    username: input.username,
    action: 'UPDATE',
    entity: 'اسناد انبار',
    entityId: input.documentId,
    description: `تأیید قیمت سفارش خرید ${input.refNumber ?? input.documentId} بالاتر از برآورد درخواست`,
    details: { operation: 'APPROVE_PROCUREMENT_ORDER_PRICE', prices: input.prices, before: input.before, after: input.after },
  });
}

/** Whether a write gave an item a price (also none), a discount or a rate the order did not have; a line taken off or another quantity is no price */
function givesPrices(before: PricedOrder | null, after: PricedOrder): boolean {
  const pricesOf = (order: PricedOrder | null) => new Set((order?.items ?? []).map(line => {
    const currency = normalizeCurrency(order?.currency);
    return [line.itemId, fin(line.unitPrice ?? 0), fin(line.discount ?? 0), currency, currency === 'IRR' ? '' : fin(order?.exchangeRate ?? 0)].join(' ');
  }));
  const known = pricesOf(before);
  return [...pricesOf(after)].some(price => !known.has(price));
}

/** Who had a part in the prices of an order is kept with it, for a later correction of a price */
async function keepPricedBy(tx: DbTransaction, order: {
  documentId: number; before: PricedOrder | null; after: PricedOrder; approval: OrderPriceApproval | null; issuedBy: string | null; actorId: number | null;
}): Promise<OrderPriceApproval | null> {
  const { approval, before, actorId } = order;
  const known = approval?.pricedByIds;
  const added = actorId !== null && !known?.includes(actorId) && givesPrices(before, order.after) ? [actorId] : [];
  if (added.length === 0 && (known || !before)) return approval;
  const name = !known && before && order.issuedBy ? { pricedByName: order.issuedBy } : {};
  const kept: OrderPriceApproval = { ...approval, items: approval?.items ?? [], pricedByIds: [...(known ?? []), ...added], ...name };
  await tx.update(documents).set({ orderPriceApproval: kept }).where(eq(documents.id, order.documentId));
  return kept;
}

/**
 * After an order got its prices (issue, or an edit that has written its lines): the user of an item whose waiting price this write
 * changed is kept with it, beside those who changed it while it waited, and the approvers who were not told yet are told. An item
 * whose price stayed keeps its users. A price the system admin sets on an item that was not waiting is approved in their name.
 * Returns the prices that wait for approval.
 */
export async function recordOrderPrice(tx: DbTransaction, input: {
  documentId: number;
  refNumber: string | null;
  requisitionId: number;
  before: PricedOrder | null;
  after: PricedOrder;
  approval: OrderPriceApproval | null;
  /** the name on the order before this write */
  issuedBy: string | null;
  actorId: number | null;
}): Promise<OrderPriceOverrun[]> {
  const stored = await keepPricedBy(tx, input);
  const prices = orderUnitPrices(input.after);
  if (!prices) return [];
  const requisitionRows = await requisitionRowsOf(tx, input.requisitionId);
  const pending = pendingOrderPrices(orderPriceOverruns(requisitionRows, prices), input.approval);
  if (pending.length === 0) return [];
  const waitedBefore = pendingOrderPrices(orderPriceOverruns(requisitionRows, (input.before && orderUnitPrices(input.before)) ?? []), input.approval);
  const priceBefore = new Map(waitedBefore.map(o => [o.itemId, o.exactPrice]));
  const changed = pending.filter(o => priceBefore.get(o.itemId) !== o.exactPrice);
  if (changed.length === 0) return pending;

  const [actor] = input.actorId ? await tx.select({ role: users.role, fullName: users.fullName, username: users.username }).from(users).where(eq(users.id, input.actorId)) : [];
  const byAdmin = actor !== undefined && isSystemAdminRole(actor.role);
  const actorIds = input.actorId ? [input.actorId] : [];
  const ownPrices = byAdmin ? changed.filter(o => !priceBefore.has(o.itemId)) : [];
  const approval = withItems(stored, changed.map((o): OrderPriceApprovalItem => {
    const known = priceApprovalItem(input.approval, o.itemId);
    if (ownPrices.includes(o)) {
      return { itemId: o.itemId, setByIds: actorIds, approvedPrice: o.exactPrice, approvedById: input.actorId, approvedByName: actor?.fullName || actor?.username || '', approvedAt: new Date().toISOString() };
    }
    const setByIds = priceBefore.has(o.itemId) ? [...new Set([...(known?.setByIds ?? []), ...actorIds])] : actorIds;
    return { ...(known ?? { approvedPrice: null, approvedById: null, approvedByName: '', approvedAt: null }), itemId: o.itemId, setByIds };
  }));
  await tx.update(documents).set({ orderPriceApproval: approval }).where(eq(documents.id, input.documentId));
  if (ownPrices.length > 0) {
    await auditPriceApproval(tx, { ...input, userId: input.actorId, username: actor?.username ?? '', before: stored, after: approval, prices: ownPrices });
  }
  const waiting = pendingOrderPrices(pending, approval);
  if (waiting.length === 0) return [];

  // an approver who already had a waiting price of this order to look at was told then
  const toldOf = waitedBefore.filter(o => priceApprovalItem(input.approval, o.itemId));
  const holders = await permissionHolderUserIdsWith(tx, ORDER_PRICE_APPROVE_PERMISSION);
  const toTell = holders.filter(id => id !== input.actorId
    && pricesOthersSet(waiting, approval, id).length > 0 && pricesOthersSet(toldOf, input.approval, id).length === 0);
  const notice = orderPriceApprovalNotice(String(input.refNumber ?? input.documentId));
  await createNotifications(tx, toTell.map(userId => ({
    userId, category: 'workflow_task' as const, type: 'task', senderId: null, senderName: 'تدارکات', ...notice, link: PROCUREMENT_LINK, bellOnly: true,
  })));
  return waiting;
}

/**
 * Before the goods of an order enter stock: every price above the limit is approved, else 409 `ORDER_PRICE_NOT_APPROVED`. The user
 * who gives another rate than the stored one here has a part in its prices.
 */
export async function assertOrderPriceApproved(tx: DbTransaction, input: {
  refNumber: string | null; documentId: number; requisitionId: number; approval: OrderPriceApproval | null; order: PricedOrder;
  storedRate: DecimalValue; issuedBy: string | null; actorId: number | null;
}): Promise<void> {
  const pending = pendingOrderPrices(orderPriceOverruns(await requisitionRowsOf(tx, input.requisitionId), orderUnitPrices(input.order) ?? []), input.approval);
  if (pending.length === 0) {
    const stored = { ...input.order, exchangeRate: input.storedRate };
    if (givesPrices(stored, input.order)) await keepPricedBy(tx, { ...input, before: stored, after: input.order });
    return;
  }
  // an order in another currency is compared at the rate sent with the finalize, which the stored order may not have yet
  const rateHint = normalizeCurrency(input.order.currency) === 'IRR' ? '' : ' اگر نرخ ارز را هنگام قطعی کردن عوض می‌کنید، نخست همان نرخ را در سفارش ذخیره کنید.';
  throw new ConflictError(
    `قیمت سفارش خرید «${toPersianDigits(input.refNumber ?? input.documentId)}» از برآورد تأییدشده خیلی بالاتر است (${describeOrderPrices(pending)}). پیش از ورود کالا به انبار، کاربر دیگری که مجوز «${permissionDefinition(ORDER_PRICE_APPROVE_PERMISSION)?.title ?? ORDER_PRICE_APPROVE_PERMISSION}» دارد قیمت را در میز تدارکات، بخش سفارش‌های خرید، تأیید کند.${rateHint}`,
    { items: pending.map(o => ({ itemId: o.itemId, percent: o.percent })) }, 'ORDER_PRICE_NOT_APPROVED',
  );
}

/**
 * v12: a price corrected after the goods entered stock (the supplier's real invoice). Above the limit it needs a second user as
 * the order itself did: the one who corrects it holds the approve permission and had no part in the price of the order
 * (`pricedByIds` and `pricedByName`, else the name on the order). The system admin may always.
 */
export async function assertCorrectedPrice(tx: DbExecutor, input: {
  refNumber: string | null; documentId: number; requisitionId: number; approval: OrderPriceApproval | null; issuedBy: string | null; prices: PricedOrder; actorId: number | null;
}): Promise<void> {
  const above = pendingOrderPrices(orderPriceOverruns(await requisitionRowsOf(tx, input.requisitionId), orderUnitPrices(input.prices) ?? []), input.approval);
  if (above.length === 0) return;
  const [actor] = input.actorId === null ? [] : await tx.select({ role: users.role, username: users.username, fullName: users.fullName }).from(users).where(eq(users.id, input.actorId));
  if (actor && isSystemAdminRole(actor.role)) return;
  const named = (name: string | null | undefined) => Boolean(name) && [actor?.username, actor?.fullName].includes(name ?? '');
  const known = input.approval?.pricedByIds;
  const priced = known
    ? known.some(id => id === input.actorId) || named(input.approval?.pricedByName)
    : named(input.issuedBy) && above.some(o => !priceApprovalItem(input.approval, o.itemId));
  const holds = input.actorId !== null && (await permissionHolderUserIdsWith(tx, ORDER_PRICE_APPROVE_PERMISSION)).includes(input.actorId);
  if (holds && !priced && pricesOthersSet(above, input.approval, input.actorId).length === above.length) return;
  throw new AppError(
    `قیمت تازه از برآورد تأییدشدهٔ درخواست خرید خیلی بالاتر است (${describeOrderPrices(above)}). این اصلاح را کاربری ثبت کند که مجوز «${permissionDefinition(ORDER_PRICE_APPROVE_PERMISSION)?.title ?? ORDER_PRICE_APPROVE_PERMISSION}» دارد و قیمت سفارش «${toPersianDigits(input.refNumber ?? input.documentId)}» را خودش نگذاشته است.`,
    403, 'PURCHASE_CORRECTION_ABOVE_ESTIMATE',
  );
}

/** «تأیید قیمت» of the order list: the prices of the order as the approver saw them (`version`) */
export async function approveOrderPrice(documentId: number, version: number, user: RequisitionActor): Promise<{ success: boolean; message: string }> {
  return idempotentTransaction(async (tx) => {
    const [link] = await tx.select({ requisitionId: documents.procurementRequisitionId, refNumber: documents.refNumber }).from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
    if (!link) throw new NotFoundError(`سند خرید با شناسه ${toPersianDigits(documentId)} یافت نشد.`);
    if (link.requisitionId === null) {
      throw new AppError(`سند «${toPersianDigits(link.refNumber ?? documentId)}» سفارش تدارکات نیست و تأیید قیمت ندارد.`, 422, 'PROCUREMENT_ORDER_NOT_LINKED');
    }
    // the requisition first, then the order: the lock order of delivery, conversion and an order edit
    await tx.select({ id: purchaseRequisitions.id }).from(purchaseRequisitions).where(eq(purchaseRequisitions.id, link.requisitionId)).for('update');
    const [doc] = await tx.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0))).for('update');
    if (!doc) throw new NotFoundError(`سند خرید با شناسه ${toPersianDigits(documentId)} یافت نشد.`);
    const refNumber = toPersianDigits(doc.refNumber ?? documentId);
    if (doc.status === 'final') throw new ConflictError(`سفارش خرید «${refNumber}» تحویل انبار شده است و تأیید قیمت نمی‌خواهد.`, undefined, 'ORDER_PRICE_NOTHING_TO_APPROVE');
    checkOccVersion(doc, { entityType: 'Document', entityId: documentId, expectedVersion: version });
    const order = await storedOrderPrices(tx, documentId);
    const overruns = orderPriceOverruns(await requisitionRowsOf(tx, link.requisitionId), (order && orderUnitPrices(order)) ?? []);
    const pending = pendingOrderPrices(overruns, doc.orderPriceApproval);
    if (pending.length === 0) throw new ConflictError(`قیمت سفارش خرید «${refNumber}» منتظر تأیید نیست؛ صفحه را تازه کنید.`, undefined, 'ORDER_PRICE_NOTHING_TO_APPROVE');
    const mayApprove = isSystemAdminRole(user.role) ? pending : pricesOthersSet(pending, doc.orderPriceApproval, user.id);
    if (mayApprove.length === 0) {
      throw new ForbiddenError(`قیمت سفارش خرید «${refNumber}» را خودتان گذاشته‌اید؛ تأیید آن با کاربر دیگری است.`, undefined, 'ORDER_PRICE_OWN_APPROVAL');
    }
    const approvedByName = actorDisplayName(user, 'کاربر تدارکات');
    const approvedAt = new Date().toISOString();
    const approval = withItems(doc.orderPriceApproval, mayApprove.map(o => ({
      itemId: o.itemId, setByIds: priceApprovalItem(doc.orderPriceApproval, o.itemId)?.setByIds ?? [], approvedPrice: o.exactPrice, approvedById: user.id ?? null, approvedByName, approvedAt,
    })));
    await tx.update(documents).set({ orderPriceApproval: approval, version: nextVersion(doc.version) }).where(eq(documents.id, documentId));
    await auditPriceApproval(tx, {
      documentId, refNumber: doc.refNumber, userId: user.id, username: user.username || 'سیستم', before: doc.orderPriceApproval, after: approval, prices: mayApprove,
    });
    if (mayApprove.length < pending.length) {
      return { success: true, message: `قیمت کالاهایی از سفارش خرید ${refNumber} که دیگری گذاشته بود تأیید شد؛ قیمت‌هایی که خودتان گذاشته‌اید منتظر کاربر دیگری است.` };
    }
    const setters = new Set(overruns.flatMap(o => priceApprovalItem(approval, o.itemId)?.setByIds ?? []).filter(id => id !== user.id));
    await createNotifications(tx, [...setters].map(userId => ({
      userId, category: 'workflow_task' as const, type: 'task', senderId: null, senderName: 'تدارکات', ...orderPriceApprovedNotice(String(doc.refNumber)), link: PROCUREMENT_LINK, bellOnly: true,
    })));
    return { success: true, message: `قیمت سفارش خرید ${refNumber} تأیید شد و سفارش آمادهٔ تحویل به انبار است.` };
  });
}
