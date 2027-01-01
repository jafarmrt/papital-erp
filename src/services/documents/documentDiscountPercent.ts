import { ValidationError } from '../../errors/customErrors.js';
import { DISCOUNT_PERCENT_ERROR, lineDiscountOf, readDiscountPercent, takesDiscountPercent } from '../../lib/transactions/discountPercent.js';
import { assertLineDiscountsWithinAmount } from './lineDiscount.js';
import type { DocumentLineItemInput } from './types.js';

/** v12 evaluation: the percent discounts a sales document is recorded with (`src/lib/transactions/discountPercent.ts`) */

function percentInput(docType: string, raw: unknown): number | null {
  const percent = readDiscountPercent(raw);
  if (percent === 'invalid') throw new ValidationError(DISCOUNT_PERCENT_ERROR, undefined, 'DISCOUNT_PERCENT_INVALID');
  if (percent !== null && !takesDiscountPercent(docType)) {
    throw new ValidationError('درصد تخفیف فقط روی فاکتور و پیش‌فاکتور فروش ثبت می‌شود.', { docType }, 'DISCOUNT_PERCENT_TYPE');
  }
  return percent;
}

/** The percent of the whole document a request names: null for none, `undefined` when the request does not say */
export const documentDiscountPercentInput = (docType: string, raw: unknown): number | null | undefined => (raw === undefined ? undefined : percentInput(docType, raw));

/**
 * The lines with the discount amount each is recorded with. It runs on what was written, before a second unit is turned, so the
 * amount is the percent of the price the user sees. A discount above its line is refused (`assertLineDiscountsWithinAmount`).
 */
export function linesWithDiscounts(docType: string, lines: DocumentLineItemInput[], documentPercent: number | null, currency: string | null | undefined): DocumentLineItemInput[] {
  if (!Array.isArray(lines)) return lines;
  const priced = lines.map(line => {
    const own = percentInput(docType, line.discountPercent);
    if (own === null && (documentPercent === null || line.discount !== undefined)) return line.discountPercent === undefined ? line : { ...line, discountPercent: null };
    const { discount, discountPercent } = lineDiscountOf(
      { quantity: line.quantity ?? 0, unitPrice: line.unit_price ?? line.unitPrice ?? line.price ?? 0, discount: line.discount, discountPercent: own }, documentPercent, currency,
    );
    return { ...line, discount: discount.toString(), discountPercent };
  });
  assertLineDiscountsWithinAmount(priced);
  return priced;
}

/** The percent a document keeps after an edit: another one moves the amounts of its lines, so it comes with them */
export function editedDiscountPercent(stored: number | null, requested: number | null | undefined, withLines: boolean): number | null {
  if (requested === undefined || requested === stored) return stored;
  if (!withLines) throw new ValidationError('تخفیف کل فاکتور همراه ردیف‌های آن عوض می‌شود.', undefined, 'DISCOUNT_PERCENT_NEEDS_LINES');
  return requested;
}

/** The column of a document line that keeps the percent its discount was made from */
export const discountColumns = (line: { discountPercent?: number | string | null }): { discountPercent: number | null } => ({ discountPercent: line.discountPercent === undefined || line.discountPercent === null ? null : Number(line.discountPercent) });
