import { lineDiscountOf, readDiscountPercent } from '../transactions/discountPercent';
import type { InvoiceDocItem, InvoiceSavePayload } from './invoiceForm';

/**
 * v12 evaluation: the discounts of the invoice form. A line has an amount or a percent of its own, or takes the percent of the
 * whole invoice (`src/lib/transactions/discountPercent.ts`); what is shown is computed from these, never kept beside them.
 */
export type LineDiscountKind = 'amount' | 'percent';

type OwnDiscount = Pick<InvoiceDocItem, 'discount' | 'discountPercent' | 'ownDiscount'>;

/** What the picker's discount field says: empty takes the percent of the invoice, and a written 0 is «no discount» */
export function ownDiscountOf(kind: LineDiscountKind, value: number | ''): OwnDiscount {
  if (value === '') return { discount: 0 };
  return kind === 'percent' ? { discount: 0, discountPercent: value } : { discount: value, ownDiscount: true };
}

/** The line has no discount of its own, so it takes that of the whole invoice; a line of an older form draft says it by its amount alone */
export const takesInvoiceDiscount = (line: OwnDiscount): boolean => (line.discountPercent ?? null) === null && !line.ownDiscount && !(line.discount > 0);

/** The lines as the invoice has them: each with its discount amount, and the percent it was made from */
export const discountedLines = (lines: readonly InvoiceDocItem[], invoicePercent: number | null, currency: string): InvoiceDocItem[] => lines.map(line => {
  const { discount, discountPercent } = lineDiscountOf({ ...line, discount: takesInvoiceDiscount(line) ? null : line.discount }, invoicePercent, currency);
  return { ...line, discount: discount.toNumber(), discountPercent };
});

/** The own discount of a recorded line: one of the percent of its document, or with none at all, takes that of the invoice */
export function recordedOwnDiscount(line: { discount: number; discountPercent: number | null }, invoicePercent: number | null): OwnDiscount {
  if (line.discountPercent !== null) return line.discountPercent === invoicePercent ? { discount: 0 } : { discount: 0, discountPercent: line.discountPercent };
  return line.discount > 0 || invoicePercent !== null ? { discount: line.discount, ownDiscount: true } : { discount: 0 };
}

/** How a line says its discount to the server, which makes the amount of a percent itself */
export function sentDiscount(line: OwnDiscount, invoicePercent: number | null): Pick<InvoiceSavePayload['items'][number], 'discount' | 'discountPercent'> {
  if (takesInvoiceDiscount(line)) return invoicePercent === null ? { discount: 0 } : {};
  return line.discountPercent === null || line.discountPercent === undefined ? { discount: line.discount } : { discountPercent: line.discountPercent };
}

/** The percent in a form field, null for an empty or unreadable one (the field itself says what is wrong with it) */
export function percentOfField(text: string): number | null {
  const percent = readDiscountPercent(text);
  return percent === 'invalid' ? null : percent;
}
