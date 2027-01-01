import { toLatinDigits } from '../numericInput.js';

/**
 * v12 evaluation: «مهلت پرداخت (روز)» of a customer (`customers.payment_days`), after how many days its sales invoices are to be
 * paid. A new final invoice takes its payment due day from it when none is written (`defaultDueDay`); recorded documents stay as
 * they are. 0 is the day of the invoice itself; empty means none was agreed.
 */
export const PAYMENT_DAYS_LABEL = 'مهلت پرداخت (روز)';
export const PAYMENT_DAYS_MAX = 365;
export const PAYMENT_DAYS_ERROR = '«مهلت پرداخت» یک عدد درست از ۰ تا ۳۶۵ روز است؛ اگر مهلتی ندارد، خالی بگذارید.';

/** What a form field or an Excel cell says: whole days, null for an empty one, 'invalid' for anything else */
export function readPaymentDays(raw: unknown): number | null | 'invalid' {
  const text = toLatinDigits(String(raw ?? '')).trim();
  if (!text) return null;
  if (!/^\d{1,3}$/.test(text)) return 'invalid';
  const days = Number(text);
  return days <= PAYMENT_DAYS_MAX ? days : 'invalid';
}
