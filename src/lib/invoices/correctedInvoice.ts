import { formatPersianDate } from '../../utils/dateUtils';
import { fin } from '../financialDecimal';
import { valuedLines } from '../documents/itemConversion';
import { addLineNet, documentPayableOf, type InvoiceListDocument, type InvoiceListLine } from './invoiceListDocuments';

/** The invoice in its prices now, and a line with the one it was issued with where that differs */
export interface CorrectedInvoiceLine extends InvoiceListLine {
  issued?: { unit_price: number; discount: number };
}

/** On the page and the print of a corrected invoice */
export const salesCorrectionNote = (date: string): string => `قیمت‌های این فاکتور در تاریخ ${formatPersianDate(date)} اصلاح شده است.`;

/** v12: what the row of `correctedAmount` is called, on the page and the print of the document */
export const correctedAmountLabel = (doc: Pick<InvoiceListDocument, 'salesCorrection'>): string =>
  (doc.salesCorrection ? 'تفاوت قیمت کالای برگشتی' : 'اصلاح بهای خرید');

/**
 * v12 request 9: a sales invoice whose price was corrected, as its page and its print show it: each line at the price of the
 * last correction, and the VAT of the new amount. Goods that came back before the correction kept their old price, so where the
 * lines do not make up the amount of the invoice, the rest is left in `correctedAmount`. Any other document comes back as it is.
 */
export function correctedInvoice<T extends InvoiceListDocument>(doc: T): T {
  const correction = doc.salesCorrection;
  if (!correction || !doc.items) return doc;
  const items = doc.items.map((line): CorrectedInvoiceLine => {
    const { corrected } = line;
    if (!corrected) return line;
    const issued = { unit_price: fin(line.unit_price).toNumber(), discount: fin(line.discount).toNumber() };
    const changed = !fin(issued.unit_price).equals(corrected.unitPrice) || !fin(issued.discount).equals(corrected.discount);
    return { ...line, unit_price: corrected.unitPrice, discount: corrected.discount, corrected: undefined, ...(changed ? { issued } : {}) };
  });
  const vatAmount = fin(doc.vatAmount).add(correction.vatAmount).toNumber();
  const net = valuedLines(items).reduce(addLineNet, 0);
  const correctedAmount = fin(documentPayableOf(doc)).subtract(net).subtract(vatAmount).subtract(doc.serviceChargeAmount).round(4).toNumber();
  return { ...doc, items, vatAmount, vat_amount: vatAmount, correctedAmount };
}
