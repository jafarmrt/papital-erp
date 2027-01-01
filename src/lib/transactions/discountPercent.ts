import { amountDecimalsOf } from '../currencyScale.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';
import { toLatinDigits } from '../numericInput.js';

/**
 * v12 evaluation: the percent discount of a sales document. The money of a discount is always the amount on the line
 * (`document_items.discount`), which VAT, vouchers, returns and reports read; a percent only says how that amount was made:
 * - a line may have a percent of its own (`document_items.discount_percent`);
 * - the whole invoice may have one (`documents.discount_percent`), which every line without a discount of its own takes;
 * - a customer may have one (`customers.discount_percent`), which the invoice form proposes for the whole invoice.
 * The server makes the amount from the percent, as it does for VAT, so a screen and the document never disagree.
 */
export const LINE_DISCOUNT_PERCENT_LABEL = 'درصد تخفیف';
export const INVOICE_DISCOUNT_PERCENT_LABEL = 'تخفیف کل فاکتور (درصد)';
export const CUSTOMER_DISCOUNT_PERCENT_LABEL = 'تخفیف همیشگی (درصد)';
export const DISCOUNT_PERCENT_ERROR = 'درصد تخفیف عددی از ۰ تا ۱۰۰ و حداکثر با ۴ رقم اعشار است؛ اگر تخفیفی نیست، خالی بگذارید.';

const DISCOUNT_PERCENT_DOCUMENT_TYPES = ['invoice', 'proforma'];

export const takesDiscountPercent = (docType: string | null | undefined): boolean => DISCOUNT_PERCENT_DOCUMENT_TYPES.includes(docType ?? '');

/** What a field, a request or an Excel cell says: a percent, null for an empty one, 'invalid' for anything else */
export function readDiscountPercent(raw: unknown): number | null | 'invalid' {
  const text = toLatinDigits(String(raw ?? '')).trim().replace(/[%٪]$/, '').trim().replace('٫', '.');
  if (!text) return null;
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(text)) return 'invalid';
  const percent = Number(text);
  return percent <= 100 ? percent : 'invalid';
}

/** quantity × unit price × percent ÷ 100: whole rials, every stored decimal of another currency, and never above the line itself */
export function percentDiscountOf(quantity: DecimalValue, unitPrice: DecimalValue, percent: number, currency: string | null | undefined): FinancialDecimal {
  const gross = fin(quantity).multiply(fin(unitPrice));
  const discount = gross.multiply(percent).divide(100, 12).round(amountDecimalsOf(currency));
  const amount = gross.round(4);
  return discount.greaterThan(amount) ? amount : discount;
}

export interface DiscountedLine {
  quantity: DecimalValue;
  unitPrice: DecimalValue;
  discount?: DecimalValue | null;
  discountPercent?: number | null;
}

/** The discount of a line: of its own percent, else its own amount, else of the percent of the whole invoice */
export function lineDiscountOf(line: DiscountedLine, invoicePercent: number | null, currency: string | null | undefined): { discount: FinancialDecimal; discountPercent: number | null } {
  const own = line.discountPercent ?? null;
  const percent = own ?? (line.discount === undefined || line.discount === null ? invoicePercent : null);
  return percent === null
    ? { discount: fin(line.discount ?? 0), discountPercent: null }
    : { discount: percentDiscountOf(line.quantity, line.unitPrice, percent, currency), discountPercent: percent };
}

/**
 * The percent to show beside the discount of a recorded line, or null: only while its amount is still that percent of its
 * price. A price correction may have changed either; a price turned from the second unit may move the last decimal by one.
 */
export function shownDiscountPercent(line: DiscountedLine, currency: string | null | undefined): number | null {
  if (!line.discountPercent) return null;
  const unit = fin(1).divide(10 ** amountDecimalsOf(currency), 4);
  const expected = percentDiscountOf(line.quantity, line.unitPrice, line.discountPercent, currency);
  return expected.subtract(fin(line.discount ?? 0)).abs().greaterThan(unit) ? null : line.discountPercent;
}

/** The same for a row of a document as the server answers it */
export const recordedLinePercent = (
  line: { quantity?: DecimalValue | null; unit_price?: DecimalValue | null; discount?: DecimalValue | null; discountPercent?: number | null }, currency: string | null | undefined,
): number | null => shownDiscountPercent({ quantity: line.quantity ?? 0, unitPrice: line.unit_price ?? 0, discount: line.discount, discountPercent: line.discountPercent }, currency);
