import { toLatinDigits } from '../numericInput.js';
import { IRAN_PROVINCES, digitsOnly, rialAmountText } from './storefrontRules.js';

/**
 * v11 phase 8.2a (docs/roadmap/V11_STOREFRONT_8_2_START_PLAN.md §4, §5, §9الف): the rules of a site order shared by the
 * server, the ERP orders screen and the storefront app. Nothing here reads the database. Every field a buyer types on a
 * phone takes Persian, Arabic or Latin digits (§9الف), and each error is one Persian sentence for that field.
 */
export const ORDER_STATUSES = [
  'awaiting_payment', 'payment_submitted', 'paid', 'awaiting_approval', 'confirmed', 'shipped', 'delivered', 'cancelled',
] as const;
export type OrderStatus = typeof ORDER_STATUSES[number];
export const ORDER_STATUS_TITLES: Readonly<Record<OrderStatus, string>> = {
  awaiting_payment: 'در انتظار پرداخت',
  payment_submitted: 'در انتظار تأیید پرداخت',
  paid: 'پرداخت‌شده',
  awaiting_approval: 'در انتظار تأیید فروشگاه',
  confirmed: 'تأییدشده (به حساب)',
  shipped: 'ارسال‌شده',
  delivered: 'تحویل‌شده',
  cancelled: 'لغوشده',
};
export const isOrderStatus = (value: unknown): value is OrderStatus => ORDER_STATUSES.includes(value as OrderStatus);

/** Orders whose proforma still holds stock: they count towards the open-orders limit and the expiry sweep reads them */
export const OPEN_ORDER_STATUSES: readonly OrderStatus[] = ['awaiting_payment', 'payment_submitted', 'awaiting_approval'];
/** Open orders the expiry sweep cancels when their window ends: no receipt is waiting for a colleague */
export const EXPIRING_ORDER_STATUSES: readonly OrderStatus[] = ['awaiting_payment', 'awaiting_approval'];

/**
 * v11 phase 8.2b part 2: how an order is paid. «کارت‌به‌کارت» is open to everyone; «به حساب» only to a signed-in account
 * of a buyer group that allows it. An on-account order sends no receipt: a colleague confirms it into the invoice.
 */
export const PAYMENT_METHODS = ['card', 'on_account'] as const;
export type PaymentMethod = typeof PAYMENT_METHODS[number];
export const PAYMENT_METHOD_TITLES: Readonly<Record<PaymentMethod, string>> = { card: 'کارت‌به‌کارت', on_account: 'به حساب' };
export const isPaymentMethod = (value: unknown): value is PaymentMethod => PAYMENT_METHODS.includes(value as PaymentMethod);

/** v12: 'unanswered': its receipt stayed unanswered past the shop's own waiting period (`storefrontOrderFollowUp.ts`) */
export const CANCEL_REASONS = ['expired', 'staff', 'unanswered'] as const;
export type CancelReason = typeof CANCEL_REASONS[number];
export const CANCEL_REASON_TITLES: Readonly<Record<CancelReason, string>> = {
  expired: 'مهلت پرداخت گذشت',
  staff: 'لغو به دست فروشگاه',
  unanswered: 'رسید پرداخت در مهلت بررسی نشد',
};
export const isCancelReason = (value: unknown): value is CancelReason => CANCEL_REASONS.includes(value as CancelReason);

export const RECEIPT_STATUSES = ['pending', 'accepted', 'rejected'] as const;
export type ReceiptStatus = typeof RECEIPT_STATUSES[number];
export const isReceiptStatus = (value: unknown): value is ReceiptStatus => RECEIPT_STATUSES.includes(value as ReceiptStatus);
export const RECEIPT_STATUS_TITLES: Readonly<Record<ReceiptStatus, string>> = {
  pending: 'در انتظار بررسی',
  accepted: 'تأییدشده',
  rejected: 'ردشده',
};

/**
 * v12 phase 10 launch pack part 6 (site review 2.1): a bank caps what one card sends in a day, so an order may be paid in
 * up to `RECEIPTS_PENDING_MAX` transfers whose receipts wait together and are confirmed by their sum. All the receipts an
 * order ever gets, rejected ones too, stop at `RECEIPTS_PER_ORDER_MAX`, so a rejected one may be sent again.
 */
export const RECEIPTS_PENDING_MAX = 3;
export const RECEIPTS_PER_ORDER_MAX = 6;
/** how the buyer paid: card to card, or a PAYA or SATNA transfer to the shop's Sheba number (no card) */
export const RECEIPT_TRANSFER_KINDS = ['card', 'sheba'] as const;
export type ReceiptTransferKind = typeof RECEIPT_TRANSFER_KINDS[number];
export const RECEIPT_TRANSFER_KIND_TITLES: Readonly<Record<ReceiptTransferKind, string>> = {
  card: 'کارت‌به‌کارت',
  sheba: 'پایا یا ساتنا (شبا)',
};
export const isReceiptTransferKind = (value: unknown): value is ReceiptTransferKind =>
  typeof value === 'string' && (RECEIPT_TRANSFER_KINDS as readonly string[]).includes(value);
/** the largest receipt photo the ERP keeps (the site shrinks a phone photo before sending it) */
export const RECEIPT_IMAGE_BYTES_MAX = 3 * 1024 * 1024;
/** Distinct items in one order, and units of one item */
export const ORDER_LINES_MAX = 50;
export const ORDER_LINE_QUANTITY_MAX = 99;
/** The open (unpaid) orders one phone number may hold at once (start plan §8: orders made only to lock stock) */
export const OPEN_ORDERS_PER_PHONE_DEFAULT = 3;
export const OPEN_ORDERS_PER_PHONE_MAX = 20;

/**
 * v12 phase 8a (site review 2.4): what the buyer pays with one shipping method, in whole rial as text: the items, less the
 * discount, plus the method's cost (nothing when the courier is paid on delivery). The order the ERP places and the
 * checkout's summary above «ثبت سفارش» both use this, so the sum the buyer sees is the order's.
 */
export function payableWith(itemsAmount: string, discountAmount: string, shipping: { kind: string; amount: string }): string {
  const cost = shipping.kind === 'cost' ? BigInt(shipping.amount) : 0n;
  return (BigInt(itemsAmount) - BigInt(discountAmount) + cost).toString();
}

export const RECIPIENT_NAME_MAX = 80;
export const CITY_MAX = 60;
export const ADDRESS_MIN = 10;
export const ADDRESS_MAX = 400;
export const BUYER_NOTE_MAX = 500;
/** v12 phase 8c (owner's decision 13): the message of a gift's card, free, on the order only */
export const GIFT_MESSAGE_MAX = 200;
/** v12 phase 8c: the addresses one buyer account keeps in its address book */
export const BUYER_ADDRESSES_MAX = 10;
/**
 * v12 phase 8d (site review 2.2): the tries a visitor gets, and the tries an order gets from everyone, to open a guest
 * order on another phone with its buyer's phone and a code, per hour; a try that opens the order does not count.
 */
export const ORDER_TRACK_TRIES_PER_VISITOR_HOUR = 10;
export const ORDER_TRACK_TRIES_PER_ORDER_HOUR = 5;
export const REJECT_REASON_MAX = 300;
export const TRACKING_CODE_MAX = 40;

/** An Iranian mobile number as `09xxxxxxxxx`, from any of 0912…, +98912…, 0098912…, 912… with any digits; else null */
export function normalizeMobile(raw: string): string | null {
  const digits = digitsOnly(String(raw ?? '')).replace(/^\+/, '');
  const national = digits.startsWith('0098') ? digits.slice(4) : digits.startsWith('98') && digits.length === 12 ? digits.slice(2) : digits.startsWith('0') ? digits.slice(1) : digits;
  return /^9\d{9}$/.test(national) ? `0${national}` : null;
}

/** A ten-digit Iranian postal code (any digits, spaces and hyphens read), or null */
export function normalizePostalCode(raw: string): string | null {
  const digits = digitsOnly(String(raw ?? ''));
  return /^\d{10}$/.test(digits) ? digits : null;
}

/** The last four digits of the paying card, or null */
export function normalizeCardLast4(raw: string): string | null {
  const digits = digitsOnly(String(raw ?? ''));
  return /^\d{4}$/.test(digits) ? digits : null;
}

/** A bank reference (پیگیری / ارجاع): 4 to 40 Latin letters, digits or hyphens, Persian digits read; else null */
export function normalizeReference(raw: string): string | null {
  const text = toLatinDigits(String(raw ?? '')).replace(/[\s‌]/g, '');
  return /^[0-9A-Za-z-]{4,40}$/.test(text) ? text : null;
}

/** One trimmed line of text with inner runs of spaces folded, or null when empty or too long */
export function cleanText(raw: unknown, max: number, options: { multiline?: boolean } = {}): string | null {
  const text = String(raw ?? '').replace(options.multiline ? /[^\S\n]+/g : /\s+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return text && text.length <= max ? text : null;
}

export const isIranProvince = (value: string): boolean => (IRAN_PROVINCES as readonly string[]).includes(value);

export interface CartLineInput {
  slug: string;
  quantity: number;
}

/** The lines of a cart, or the first reason they cannot be ordered: each item once, whole quantities 1..99 */
export function cartLinesError(lines: readonly CartLineInput[]): string | null {
  if (lines.length === 0) return 'سبد خرید خالی است.';
  if (lines.length > ORDER_LINES_MAX) return `هر سفارش حداکثر ${ORDER_LINES_MAX.toLocaleString('fa-IR')} کالای جدا دارد.`;
  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(line.slug)) return 'هر کالا فقط یک بار در سفارش می‌آید؛ تعدادش را بیشتر کنید.';
    seen.add(line.slug);
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > ORDER_LINE_QUANTITY_MAX) {
      return `تعداد هر کالا باید عددی از ۱ تا ${ORDER_LINE_QUANTITY_MAX.toLocaleString('fa-IR')} باشد.`;
    }
  }
  return null;
}

/**
 * v12 phase 7 (site review 1.3, 2.10): units of one item a retail buyer (no live buyer group) orders at once. A
 * wholesale group keeps `ORDER_LINE_QUANTITY_MAX`. Together with the sellable gate at placement, a guest cannot hold a
 * whole shelf with one order.
 */
export const RETAIL_LINE_QUANTITY_MAX = 5;

/** The first line a retail buyer may not order (more than `RETAIL_LINE_QUANTITY_MAX` units), as its slug, or null */
export function retailLineOverCap(lines: readonly CartLineInput[]): string | null {
  return lines.find(line => line.quantity > RETAIL_LINE_QUANTITY_MAX)?.slug ?? null;
}

export const RETAIL_LINE_CAP_MESSAGE = `در خرید تکی از هر کالا حداکثر ${RETAIL_LINE_QUANTITY_MAX.toLocaleString('fa-IR')} عدد سفارش داده می‌شود؛ برای تعداد بیشتر با فروشگاه تماس بگیرید.`;

/** Rials as tomans for the buyer's eyes (whole rials only; the remainder below ten rials is dropped) */
export function tomanText(rial: string): string {
  const clean = rialAmountText(rial, { allowZero: true });
  if (clean === null) return '';
  return clean.length > 1 ? clean.slice(0, -1) : '0';
}

/** The transitions the ERP orders screen offers for each status */
export const NEXT_FULFILMENT: Readonly<Partial<Record<OrderStatus, 'shipped' | 'delivered'>>> = {
  paid: 'shipped', confirmed: 'shipped', shipped: 'delivered',
};
