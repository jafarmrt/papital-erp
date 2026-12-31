import { fin, type DecimalValue } from '../financialDecimal';
import { normalizeDecimalString } from '../numericInput';

/**
 * OBS-R2-39 (TD-992): عدد و مبلغ رابط تدارکات. مبلغ ردیف و جمع‌ها با FinancialDecimal حساب می‌شوند، نه با `*` و `+`
 * عدد جاوااسکریپت (۰٫۱ × ۳ = ۰٫۳۰۰۰۰۰۰۰۰۰۰۰۰۰۰۰۴)، و مقدار و برآورد قیمت فرم درخواست خرید متن خوانده می‌شوند، با
 * ارقام فارسی، نه کادر `type=number` که ارقام فارسی را دور می‌ریزد.
 */

const toDecimal = (value: DecimalValue | null | undefined) => {
  const n = typeof value === 'number' ? value : Number(normalizeDecimalString(String(value ?? '')));
  return fin(Number.isFinite(n) ? n : 0);
};

/** مقدار × قیمت واحد */
export function lineAmount(quantity: DecimalValue | null | undefined, unitPrice: DecimalValue | null | undefined): number {
  return toDecimal(quantity).multiply(toDecimal(unitPrice)).toNumber();
}

/** جمع مبلغ ردیف‌ها */
export function sumAmounts<T>(rows: readonly T[], amountOf: (row: T) => DecimalValue | null | undefined): number {
  return (Array.isArray(rows) ? rows : []).reduce((sum, row) => sum.add(toDecimal(amountOf(row))), fin(0)).toNumber();
}

/** The sum of the rows in each currency, rial first: an amount in another currency is never added to rials */
export function amountsByCurrency<T extends { currency?: string | null }>(rows: readonly T[], amountOf: (row: T) => DecimalValue | null | undefined): Array<{ currency: string; amount: number }> {
  const groups = new Map<string, T[]>([['IRR', []]]);
  for (const row of rows) groups.set(row.currency || 'IRR', [...(groups.get(row.currency || 'IRR') ?? []), row]);
  return [...groups].filter(([currency, group]) => group.length > 0 || (currency === 'IRR' && groups.size === 1))
    .map(([currency, group]) => ({ currency, amount: sumAmounts(group, amountOf) }));
}

/** حداکثر رقم اعشار مقدار درخواست خرید */
export const REQUISITION_QTY_SCALE = 4;

export type DecimalTextResult = { ok: true; value: number } | { ok: false; error: string };

const DECIMAL_TEXT = /^\d*(\.\d*)?$/;
const persianDigits = (n: number) => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

/** متن کادر عدد نامنفی؛ خالی صفر است و متن نامعتبر خطا، هرگز صفرِ بی‌صدا */
export function readDecimalText(raw: string, scale: number, noun: string): DecimalTextResult {
  const text = normalizeDecimalString(String(raw ?? ''));
  if (text === '') return { ok: true, value: 0 };
  if (!DECIMAL_TEXT.test(text) || text === '.') return { ok: false, error: `${noun} فقط رقم و ممیز می‌پذیرد.` };
  const fraction = text.split('.')[1] ?? '';
  if (fraction.length > scale) {
    return { ok: false, error: scale === 0 ? `${noun} اعشار ندارد.` : `${noun} حداکثر ${persianDigits(scale)} رقم اعشار دارد.` };
  }
  return { ok: true, value: Number(text) };
}
