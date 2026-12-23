import type { CancelReason, ReceiptStatus } from './storefrontOrderRules.js';

/**
 * v12: what is left to do on a site order whose money and state are out of step (docs/rules/treasury.md «Site Orders:
 * Late Payments, Refunds and Unanswered Receipts»), shared by the server, the ERP's «سفارش‌های سایت» and its settings form.
 *
 * - Late payment: an order that ended by itself (its time ran out, or its receipt stayed unanswered) with a receipt still
 *   waiting. It keeps the status «لغوشده»; a colleague revives it, refunds it or rejects the receipt.
 * - Refund: money of a cancelled order that arrived, taken into the treasury on the buyer's account and owed back.
 *
 * Nothing here reads the database.
 */

/** The four waiting periods, whole days, each a setting of «فروشگاه سایت»; 0 where allowed turns that step off */
export const FOLLOW_UP_DAYS_DEFAULT = 2;
export const FOLLOW_UP_DAYS_MAX = 30;
export const FOLLOW_UP_DAY_FIELDS = ['lateReceiptDays', 'receiptReminderDays', 'receiptEndDays', 'refundDays'] as const;
export type FollowUpDayField = typeof FOLLOW_UP_DAY_FIELDS[number];
export const FOLLOW_UP_DAY_RULES: Readonly<Record<FollowUpDayField, { min: 0 | 1; title: string }>> = {
  lateReceiptDays: { min: 0, title: 'پذیرش رسید پس از پایان مهلت پرداخت' },
  receiptReminderDays: { min: 1, title: 'یادآوری رسید بی‌جواب' },
  receiptEndDays: { min: 0, title: 'پایان سفارشی که رسیدش بی‌جواب مانده' },
  refundDays: { min: 1, title: 'یادآوری برگشت پول' },
};

/** What is wrong with one of the periods, or null */
export function followUpDaysError(field: FollowUpDayField, value: number): string | null {
  const { min, title } = FOLLOW_UP_DAY_RULES[field];
  if (Number.isInteger(value) && value >= min && value <= FOLLOW_UP_DAYS_MAX) return null;
  return `«${title}» باید ${min.toLocaleString('fa-IR')} تا ${FOLLOW_UP_DAYS_MAX.toLocaleString('fa-IR')} روز باشد.`;
}

/** The orders that ended by themselves: only these take a late receipt and may be revived (a colleague's cancel is final) */
export const LATE_CANCEL_REASONS: readonly CancelReason[] = ['expired', 'unanswered'];

export const REFUND_STATUSES = ['open', 'paid', 'closed'] as const;
export type RefundStatus = typeof REFUND_STATUSES[number];
export const REFUND_STATUS_TITLES: Readonly<Record<RefundStatus, string>> = {
  open: 'برگشت پول مانده',
  paid: 'پول برگشت داده شد',
  closed: 'بسته‌شده بی برگشت',
};
export const isRefundStatus = (value: unknown): value is RefundStatus => REFUND_STATUSES.includes(value as RefundStatus);

/** Why a receipt with a warning was taken, and why a refund was closed without paying it */
export const REVIEW_NOTE_MAX = 300;

/** A buyer types the transfer's clock by hand, so a few minutes before the order is not «before the order» */
export const PAID_BEFORE_ORDER_SLACK_MINUTES = 10;

export type FollowUpKind = 'late_payment' | 'refund';
export const FOLLOW_UP_TITLES: Readonly<Record<FollowUpKind, string>> = {
  late_payment: 'پرداخت دیرهنگام',
  refund: REFUND_STATUS_TITLES.open,
};

/**
 * What a colleague should look at before taking a receipt: its reference is on another order's receipt or on a receipt of
 * the treasury, or it was paid before the order was placed. Bank references repeat now and then, so it is a warning: the
 * receipt may still be taken, with a written reason.
 */
export type ReceiptWarning =
  | { kind: 'other_order'; orderId: number; orderNumber: string; status: ReceiptStatus; statusTitle: string }
  | { kind: 'treasury'; transactionNumber: string }
  | { kind: 'before_order' };
