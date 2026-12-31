import { isClosedLead, type LeadStageRef } from './leadProformaRule.js';

/**
 * Request 24 of the 1405 data entry: a final sales invoice that is already recorded is put on the open sales file it closed.
 * The contract of `GET /crm/leads/:id/linkable-invoices` and `POST /crm/leads/:id/link-invoice`, shared with the screens.
 */

/** One final invoice of the file's customer that no other sales file has */
export interface LinkableInvoice {
  id: number;
  refNumber: string;
  date: string;
  currency: string;
  /** the payable amount in the invoice's own currency */
  payableAmount: number;
}

export interface LinkableInvoicePage {
  data: LinkableInvoice[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/** An archived file is no open deal either: it is moved to a stage first */
export function takesNoInvoice(lead: LeadStageRef): boolean {
  return isClosedLead(lead) || lead.status === 'archived';
}

/** Whether the file's window offers «وصل کردن فاکتور»; the server checks again under the locks */
export function canLinkLeadInvoice(lead: LeadStageRef & { hasProforma?: number | boolean | null }): boolean {
  return !takesNoInvoice(lead) && Number(lead.hasProforma ?? 0) !== 1;
}
