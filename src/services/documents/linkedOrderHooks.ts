import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents } from '../../db/schema.js';
import type { DecimalValue } from '../../lib/financialDecimal.js';
import type { OrderPriceApproval } from '../../lib/procurement/orderPriceLimit.js';

/** سطر سفارش پیش و پس از ویرایش، برای قاعده «سفارش بیش از درخواست» */
export interface LinkedOrderLine { itemId: number; quantity: number | string }

export interface LinkedOrderEdit {
  documentId: number;
  requisitionId: number;
  oldLines: LinkedOrderLine[];
  newLines: LinkedOrderLine[];
  overOrderReason?: string;
  user: string;
}

/** The money side of an order: its lines as stored, with its currency and rate */
export interface LinkedOrderPrices {
  currency: string | null;
  exchangeRate: DecimalValue;
  items: ReadonlyArray<{ itemId: number | null; quantity: DecimalValue; unitPrice: DecimalValue; discount: DecimalValue }>;
}

/** `issuedBy`: `documents.user` before the write, the name of who issued or last edited the order; `actorId`: the user of the write */
interface LinkedOrderPriceFacts {
  documentId: number; refNumber: string | null; requisitionId: number; approval: OrderPriceApproval | null; issuedBy: string | null; actorId: number | null;
}

type LinkedOrderCorrection = LinkedOrderPriceFacts & { prices: LinkedOrderPrices };

/**
 * v10.0.237 / v10.0.238 (TD-912 / TD-913، تصمیم ت۹ الف): کاری که ابطال یا ویرایش سند سفارشِ وصل به درخواست خرید
 * (`documents.procurement_requisition_id`) با خود درخواست می‌کند. بسته اسناد بسته تدارکات را import نمی‌کند (مرز بسته‌ها،
 * تصمیم ت۳ الف فاز ۲)؛ ریشه ترکیب (`registerWorkflowDomainActions`) پیاده‌سازی تدارکات (`procurementOrderHooks`) را ثبت می‌کند.
 */
export interface LinkedOrderHooks {
  /** قفل ردیف درخواست، پیش از قفل کالاها و ردیف سند (همان ترتیب تحویل و تبدیل به سفارش) */
  lockRequisition(tx: DbExecutor, requisitionId: number): Promise<void>;
  /** ویرایش سطرهای سفارش: سفارش بیش از درخواست بی دلیل ۴۲۲؛ یادداشتی که به سند افزوده می‌شود */
  editOrder(tx: DbExecutor, edit: LinkedOrderEdit): Promise<{ note: string }>;
  /** پس از ابطال سفارش: مقدار سفارش‌شده و دریافتی درخواست از اسناد زنده دوباره ساخته می‌شود */
  voidOrder(tx: DbExecutor, voided: { documentId: number; requisitionId: number; user: string }): Promise<void>;
  /** After an edit wrote the order: a new price far above the approved estimate waits for another user's approval */
  recordOrderPrice(tx: DbExecutor, edit: LinkedOrderPriceFacts & { before: LinkedOrderPrices | null; after: LinkedOrderPrices }): Promise<unknown>;
  /** Before the finalize: 409 `ORDER_PRICE_NOT_APPROVED` while such a price waits; `order` has the rate of the finalize */
  assertOrderPriceApproved(tx: DbExecutor, order: LinkedOrderPriceFacts & { order: LinkedOrderPrices; storedRate: DecimalValue }): Promise<void>;
  /** A price corrected after the receipt: above the limit only by a user who may approve it and had no part in the price of the order */
  assertCorrectedPrice(tx: DbExecutor, correction: LinkedOrderCorrection): Promise<void>;
}

let hooks: LinkedOrderHooks | null = null;

/** v11 phase 7.2 (TD-1391): whether the procurement package rebuilds a linked requisition after a void */
export function hasLinkedOrderHooks(): boolean {
  return hooks !== null;
}

export function registerLinkedOrderHooks(next: LinkedOrderHooks): void {
  hooks = next;
}

/** درخواست خرید سند (بی قفل خوانده می‌شود) و قفل ردیف آن؛ `null` برای سندی که سفارش تدارکات نیست */
export async function lockLinkedRequisition(tx: DbExecutor, documentId: number): Promise<number | null> {
  if (!hooks) return null;
  const [row] = await tx.select({ requisitionId: documents.procurementRequisitionId }).from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
  const requisitionId = row?.requisitionId ?? null;
  if (requisitionId !== null) await hooks.lockRequisition(tx, requisitionId);
  return requisitionId;
}

/** ویرایش سطرهای سفارش وصل؛ سطرهای ذخیره‌شده پیش از نوشتن سطرهای تازه خوانده می‌شوند */
export async function editLinkedOrder(
  tx: DbExecutor,
  edit: Omit<LinkedOrderEdit, 'oldLines'>,
): Promise<{ note: string }> {
  if (!hooks) return { note: '' };
  const oldLines = await tx.select({ itemId: documentItems.itemId, quantity: documentItems.quantity }).from(documentItems)
    .where(and(eq(documentItems.documentId, edit.documentId), eq(documentItems.isDeleted, 0)));
  return hooks.editOrder(tx, { ...edit, oldLines: oldLines.map(l => ({ itemId: l.itemId, quantity: l.quantity.toString() })) });
}

export async function voidLinkedOrder(tx: DbExecutor, voided: { documentId: number; requisitionId: number | null; user: string }): Promise<void> {
  if (!hooks || voided.requisitionId === null) return;
  await hooks.voidOrder(tx, { ...voided, requisitionId: voided.requisitionId });
}

/** The document must be a linked order for these two; any other document has no requisition to be compared with */
export async function recordLinkedOrderPrice(tx: DbExecutor, edit: Parameters<LinkedOrderHooks['recordOrderPrice']>[1]): Promise<void> {
  await hooks?.recordOrderPrice(tx, edit);
}

export async function assertLinkedOrderPriceApproved(tx: DbExecutor, order: Parameters<LinkedOrderHooks['assertOrderPriceApproved']>[1]): Promise<void> {
  await hooks?.assertOrderPriceApproved(tx, order);
}

/** v12: the corrected prices of a received order (`purchaseCorrection.service.ts`); a receipt without a requisition has no estimate */
export async function assertLinkedOrderCorrectedPrice(
  tx: DbExecutor,
  correction: Omit<LinkedOrderCorrection, 'requisitionId'> & { requisitionId: number | null },
): Promise<void> {
  if (!hooks || correction.requisitionId === null) return;
  await hooks.assertCorrectedPrice(tx, { ...correction, requisitionId: correction.requisitionId });
}
