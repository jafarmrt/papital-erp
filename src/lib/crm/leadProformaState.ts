/**
 * v10.0.177 (OBS-R2-30، TD-991): آنچه صفحه پرونده‌های فروش به فرم پیش‌فاکتور می‌فرستد، پس از ثبت مشتری پرونده. نشانی
 * خریدار فقط نشانی مشتری است؛ پیش‌تر اگر مشتری نشانی نداشت یادداشت پرونده فروش در نشانی خریدار پیش‌فاکتور چاپ می‌شد.
 */

import type { InvoiceDocItem } from '../invoices/invoiceForm';

export interface LeadForProforma {
  id: number;
  title: string;
  customerName?: string | null;
  company?: string | null;
  phone?: string | null;
  currency?: string | null;
  assignedPersonnelId?: number | null;
  assignedTo?: string | null;
}

export interface CustomerForProforma {
  id?: number | null;
  name?: string | null;
  phone?: string | null;
  address?: string | null;
}

/** v12 evaluation: the file is known by `crmLeadId`; its title is the seller's own and is not written in the notes the buyer reads */
export interface LeadProformaState {
  crmLeadId: number;
  customerId: number | undefined;
  buyerName: string;
  buyerPhone: string;
  buyerAddress: string;
  status: 'proforma';
  currency: string;
  /** v12: the personnel the file is assigned to, the seller the proforma starts with */
  sellerPersonnelId?: number;
  sellerName?: string;
  /** v12 evaluation: the goods picked in the stock tab of the file */
  lines?: InvoiceDocItem[];
}

/** What the notes of a proforma opened from a sales file began with before this */
const LEAD_ORIGIN = /صادره از پرونده فروش #[0-9۰-۹]+ - .*$/u;

/** The notes of a document as its buyer reads them: without what named the sales file, up to the end of its line (older documents have it) */
export function printedNotes(notes: string | null | undefined): string {
  return (notes ?? '').split(/\r?\n/)
    .flatMap(line => (LEAD_ORIGIN.test(line) ? [line.replace(LEAD_ORIGIN, '').trimEnd()].filter(Boolean) : [line]))
    .join('\n').trim();
}

/** A line of these notes is not printed: the screen says so, because something meant for the buyer may stand on it */
export function hidesNotesLine(notes: string | null | undefined): boolean {
  return (notes ?? '').split(/\r?\n/).some(line => LEAD_ORIGIN.test(line));
}

export function leadProformaState(lead: LeadForProforma, customer: CustomerForProforma | null | undefined, lines: InvoiceDocItem[] = []): LeadProformaState {
  return {
    crmLeadId: lead.id,
    // v9.0.336 (TD-778): پیش‌فاکتور به همان مشتری با شناسه وصل می‌شود
    customerId: customer?.id ?? undefined,
    buyerName: customer?.name || lead.customerName || lead.company || lead.title,
    buyerPhone: customer?.phone || lead.phone || '',
    buyerAddress: customer?.address || '',
    status: 'proforma',
    currency: lead.currency || 'IRR',
    ...(lead.assignedPersonnelId ? { sellerPersonnelId: lead.assignedPersonnelId, sellerName: lead.assignedTo ?? '' } : {}),
    ...(lines.length > 0 ? { lines } : {}),
  };
}
