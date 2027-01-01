import { useState } from 'react';
import { percentOfField } from '../../lib/invoices/invoiceDiscount';
import { readDiscountPercent } from '../../lib/transactions/discountPercent';

/**
 * v12 evaluation: «تخفیف کل فاکتور (درصد)». It starts with the percent of the chosen customer and follows the buyer until
 * somebody writes or empties the field.
 */
export function useInvoiceDiscount(customerPercent: number | null) {
  /** null until the field is touched; '' when it was emptied by hand */
  const [written, setWritten] = useState<string | null>(null);
  const proposed = customerPercent ? String(customerPercent) : '';
  const text = written ?? proposed;
  return {
    text,
    written,
    setWritten,
    percent: percentOfField(text),
    invalid: readDiscountPercent(text) === 'invalid',
    /** the percent of the customer that fills the field now */
    filledBy: written === null && proposed ? customerPercent : null,
  };
}
