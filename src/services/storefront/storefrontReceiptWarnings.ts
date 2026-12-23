import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { storefrontOrders, storefrontPaymentReceipts, treasuryTransactions } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { PAID_BEFORE_ORDER_SLACK_MINUTES, REVIEW_NOTE_MAX, type ReceiptWarning } from '../../lib/storefront/storefrontOrderFollowUp.js';
import { RECEIPT_STATUS_TITLES, cleanText, isReceiptStatus } from '../../lib/storefront/storefrontOrderRules.js';
import type { OrderRecord } from './storefrontOrderView.js';

/** How many other orders and treasury receipts one receipt names at most */
const TWINS_SHOWN = 5;

/** A tracking number as the site keeps it: Latin digits and no blanks (the treasury's form keeps what was typed) */
const plainReference = sql`regexp_replace(translate(${treasuryTransactions.trackingNumber}, '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'), '[[:space:]' || chr(8204) || ']', '', 'g')`;

type ReceiptRow = Pick<typeof storefrontPaymentReceipts.$inferSelect, 'id' | 'status' | 'reference'>;

/**
 * v12 (docs/rules/treasury.md «Site Orders: Late Payments, Refunds and Unanswered Receipts»): what a colleague should look at before
 * taking each of these waiting receipts of one order: another order's receipt with the same bank reference (in any state,
 * a rejected one too), a live receipt of the treasury with it, or a payment time before the order was placed.
 * Reviewed receipts carry none.
 */
export async function receiptWarnings(executor: DbExecutor, order: Pick<OrderRecord, 'id'>, receipts: readonly ReceiptRow[]): Promise<Map<number, ReceiptWarning[]>> {
  const warnings = new Map<number, ReceiptWarning[]>(receipts.map(r => [r.id, []]));
  const waiting = receipts.filter(r => r.status === 'pending');
  if (waiting.length === 0) return warnings;
  const references = [...new Set(waiting.map(r => r.reference))];
  const others = await executor.select({
    reference: storefrontPaymentReceipts.reference, status: storefrontPaymentReceipts.status, orderId: storefrontOrders.id, orderNumber: storefrontOrders.orderNumber,
  }).from(storefrontPaymentReceipts)
    .innerJoin(storefrontOrders, eq(storefrontOrders.id, storefrontPaymentReceipts.orderId))
    .where(and(inArray(storefrontPaymentReceipts.reference, references), ne(storefrontPaymentReceipts.orderId, order.id)))
    .orderBy(asc(storefrontPaymentReceipts.id));
  const posted = await executor.select({ reference: sql<string>`${plainReference}`, transactionNumber: treasuryTransactions.transactionNumber }).from(treasuryTransactions)
    .where(and(
      eq(treasuryTransactions.type, 'receipt'), eq(treasuryTransactions.isDeleted, 0), eq(treasuryTransactions.status, 'completed'),
      sql`${treasuryTransactions.reversalOfId} IS NULL`, inArray(plainReference, references),
    )).orderBy(asc(treasuryTransactions.id));
  const early = new Set((await executor.select({ id: storefrontPaymentReceipts.id }).from(storefrontPaymentReceipts)
    .innerJoin(storefrontOrders, eq(storefrontOrders.id, storefrontPaymentReceipts.orderId))
    .where(and(
      inArray(storefrontPaymentReceipts.id, waiting.map(r => r.id)),
      sql`${storefrontPaymentReceipts.paidAt} < ${storefrontOrders.createdAt} - make_interval(mins => ${PAID_BEFORE_ORDER_SLACK_MINUTES})`,
    ))).map(r => r.id));
  for (const receipt of waiting) {
    const list = warnings.get(receipt.id)!;
    for (const twin of others.filter(o => o.reference === receipt.reference).slice(0, TWINS_SHOWN)) {
      const status = isReceiptStatus(twin.status) ? twin.status : 'pending';
      list.push({ kind: 'other_order', orderId: twin.orderId, orderNumber: twin.orderNumber, status, statusTitle: RECEIPT_STATUS_TITLES[status] });
    }
    for (const row of posted.filter(p => p.reference === receipt.reference).slice(0, TWINS_SHOWN)) list.push({ kind: 'treasury', transactionNumber: row.transactionNumber });
    if (early.has(receipt.id)) list.push({ kind: 'before_order' });
  }
  return warnings;
}

/** The written reason a receipt's money is taken for ('' = none), refused when a receipt with a warning has none */
export async function takingReason(tx: DbExecutor, order: OrderRecord, receipts: readonly ReceiptRow[], note: string | undefined): Promise<string> {
  const text = String(note ?? '').trim();
  const reason = text ? cleanText(text, REVIEW_NOTE_MAX) : '';
  if (reason === null) throw new ValidationError(`دلیل باید یک نوشتهٔ ساده و حداکثر ${REVIEW_NOTE_MAX.toLocaleString('fa-IR')} نویسه باشد.`, undefined, 'STOREFRONT_REVIEW_NOTE_INVALID');
  const warned = [...(await receiptWarnings(tx, order, receipts)).values()].some(list => list.length > 0);
  if (warned && !reason) {
    throw new ValidationError(
      'این رسید هشدار دارد: شمارهٔ پیگیری‌اش جای دیگری هم آمده یا زمان واریزش پیش از ثبت سفارش است. اگر پول را در صورتحساب بانک دیده‌اید، دلیل پذیرفتنش را بنویسید.',
      undefined, 'STOREFRONT_RECEIPT_WARNINGS',
    );
  }
  return reason;
}
