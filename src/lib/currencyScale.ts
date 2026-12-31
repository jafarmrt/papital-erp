/**
 * v12: decimals of a foreign price or amount as it is typed, stored (`numeric(18,4)`) and shown. The owner's rule: a
 * euro or dollar price is never rounded within three decimals, so a screen, print or field never cuts what the column holds.
 */
export const FOREIGN_AMOUNT_DECIMALS = 4;

const WHOLE_UNIT_CURRENCIES = new Set(['', 'IRR', 'ریال', 'TOMAN', 'تومان']);

/** Decimals of a typed or shown amount: none for rial (and no currency), every stored decimal for another currency */
export function amountDecimalsOf(currency: string | null | undefined): number {
  return WHOLE_UNIT_CURRENCIES.has(String(currency ?? '').trim().toUpperCase()) ? 0 : FOREIGN_AMOUNT_DECIMALS;
}

/**
 * The unit a computed amount is rounded to (VAT of a percent, a share of a discount, half of a remaining): never a price
 * or an amount someone entered; those keep `amountDecimalsOf` decimals.
 * کوچک‌ترین واحد مبلغ یک ارز: ریال بی‌اعشار، ارز خارجی دو رقم اعشار (سِنت). v8.0.41 (TD-297) برای جمع دقیق ردیف‌های
 * ووکامرس؛ از v8.0.105 (TD-382) گرد کردن مالیات درصدی سند هم با همین قاعده است (سرور و فرم فاکتور فروش).
 */
export function currencyScale(currency: string | null | undefined): number {
  return String(currency || 'IRR').trim().toUpperCase() === 'IRR' ? 0 : 2;
}
