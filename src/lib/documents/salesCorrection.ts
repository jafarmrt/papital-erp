/**
 * v12 request 9: the price of a final sales invoice corrected by a record of its own («اصلاح قیمت فروش»). The contract of the
 * three answers of `/documents/:id/sales-corrections` (the sheet, the preview and the recorded correction), shared with the
 * window of the invoice. Every amount is in the currency of the invoice.
 */
export const SALES_CORRECTION_PERMISSION = 'accounting.sales_correction';
export const SALES_CORRECTION_LABEL = 'اصلاح قیمت فروش';

/** Only a final sales invoice; an online order's is refused by the server */
export const takesSalesCorrection = (doc: { type?: string | null; status?: string | null }): boolean => doc.type === 'invoice' && doc.status === 'final';

export interface SalesCorrectionLineInput {
  documentItemId: number;
  unitPrice: number | string;
  /** the second unit `unitPrice` is given in, the one the line was written in; the main unit when empty */
  enteredUnit?: string | null;
  /** the discount of the whole line, as on the invoice */
  discount: number | string;
}

export interface SalesCorrectionInput {
  /** the version of the invoice the user saw */
  version: number;
  date: string;
  reason: string;
  lines: SalesCorrectionLineInput[];
}

export interface SalesCorrectionSheetLine {
  documentItemId: number;
  itemId: number;
  itemCode: string;
  itemName: string;
  unit: string;
  quantity: number;
  /** the line was written in the second unit of the item, and every price below is of that unit */
  enteredUnit?: string;
  enteredQuantity?: number;
  /** of the same goods on the whole invoice, what came back already: no difference is counted for them */
  returned: number;
  sold: number;
  /** as the invoice was issued */
  issuedUnitPrice: number;
  issuedDiscount: number;
  /** after the corrections so far */
  unitPrice: number;
  discount: number;
  /** v12 evaluation: the percent the discount was made from when the invoice was written, null for an amount */
  discountPercent: number | null;
}

export interface SalesCorrectionRecord {
  id: number;
  date: string;
  reason: string;
  amount: number;
  vatAmount: number;
  voucherId: number | null;
  voucherNumber: number | null;
  voucherStatus: string | null;
  createdByName: string;
  createdAt: string;
  lines: Array<{ documentItemId: number; itemName: string; oldUnitPrice: number; oldDiscount: number; newUnitPrice: number; newDiscount: number }>;
}

export interface SalesCorrectionSheet {
  documentId: number;
  refNumber: string;
  date: string;
  partyName: string;
  currency: string;
  version: number;
  /** the first day a correction may take: that of the invoice or of its last correction */
  earliestDate: string;
  lines: SalesCorrectionSheetLine[];
  corrections: SalesCorrectionRecord[];
}

export interface SalesCorrectionPreview {
  currency: string;
  /** what the invoice is worth, VAT and service charge included */
  invoiceBefore: number;
  invoiceAfter: number;
  /** what the customer owes on all their invoices and receipts, drafts included; null for a buyer who is not in the list of parties */
  debtBefore: number | null;
  debtAfter: number | null;
  vatChange: number;
  /** paid beyond the new amount: it leaves the invoice and stays on account */
  onAccount: number;
  /** the same for a receipt of a closed fiscal year, which stays on the invoice */
  keptOnInvoice: number;
  /** a colleague's or partner's invoice: the account whose «تسویه از حساب جاری» follows the new amount */
  runningAccount: string | null;
}

/** With a corrected invoice itself (`GET /documents/:id`): its lines keep the price they were issued with, and carry this one beside it */
export interface CorrectedLinePrice {
  unitPrice: number;
  discount: number;
  /** what a return of the goods is credited by now */
  returnUnitPrice: number;
}

export interface DocumentSalesCorrection {
  /** of the last correction */
  date: string;
  /** what the corrections added to the VAT of the invoice */
  vatAmount: number;
}
