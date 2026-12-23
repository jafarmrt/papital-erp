import { formatPersianCode } from '../../utils';
import { PROJECT_LINK_DOCUMENT_TYPES } from '../transactions/documentProject';
import type { RialDisplay } from '../rialDisplay';
import { docAmountFormatOf, documentPayableOf, type InvoiceListDocument } from './invoiceListDocuments';

/** v12 (full review fixes, package 11): how a project's page names the sales documents it lists and offers */

/** `types` of `GET /documents` for the documents a project's page lists */
export const SALES_DOCUMENT_TYPES = PROJECT_LINK_DOCUMENT_TYPES.join(',');

export function salesDocumentName(doc: InvoiceListDocument): string {
  const kind = doc.type === 'proforma' || doc.status === 'proforma' ? 'پیش‌فاکتور' : 'فاکتور';
  return `${kind} ${formatPersianCode(doc.ref_number)}`;
}

export function salesDocumentAmount(doc: InvoiceListDocument, rial: RialDisplay): string {
  const format = docAmountFormatOf(doc.currency, rial);
  return `${format.number(documentPayableOf(doc))} ${format.label}`;
}
