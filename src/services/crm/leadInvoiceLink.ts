import { and, eq, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor, DbTransaction } from '../../db/drizzle.js';
import { crmLeads, customers, documents } from '../../db/schema.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { takesNoInvoice } from '../../lib/crm/leadInvoiceLink.js';
import { toPersianDigits } from '../../utils.js';
import { assertRecordVersion } from '../recordVersion.js';
import { markLeadWonByInvoice, type PermissionHolders } from './crmLeadOutcome.js';

type Lead = typeof crmLeads.$inferSelect;

/**
 * A final sales invoice that is already recorded takes the proforma place of an open sales file and closes it: by hand from
 * the file's window (request 24 of the 1405 data entry) or by «شماره پرونده» of the Excel import. Only the link and the file
 * change; the invoice's lines, amounts, stock, voucher and settlements stay as they are. Voiding the invoice releases the
 * file as it does a proforma's (`releaseLeadOfVoidedDocument`).
 */

export type LeadInvoiceRefusal =
  | { reason: 'no_customer' | 'other_customer' | 'lost' | 'closed' }
  /** `refNumber` is null when the file's proforma mark names no live document */
  | { reason: 'has_document'; refNumber: string | null };

/**
 * Why this file, read under its lock, takes no invoice of this customer, or null. `documentId` is the invoice itself, when
 * it is recorded: an invoice the form saved as final from the file already names it, and does not stand in its own way.
 */
export async function leadInvoiceRefusal(
  tx: DbExecutor,
  lead: Lead,
  invoice: { customerId: number | null; documentId?: number },
): Promise<LeadInvoiceRefusal | null> {
  if (!lead.customerId) return { reason: 'no_customer' };
  if (lead.customerId !== invoice.customerId) return { reason: 'other_customer' };
  if (lead.stage === 'lost' || lead.status === 'lost') return { reason: 'lost' };
  if (takesNoInvoice(lead)) return { reason: 'closed' };
  const marked = Number(lead.hasProforma) === 1 && lead.proformaId ? lead.proformaId : null;
  const named = and(eq(documents.crmLeadId, lead.id), inArray(documents.type, ['invoice', 'proforma']), ne(documents.status, 'voided'));
  const [other] = await tx.select({ refNumber: documents.refNumber }).from(documents)
    .where(and(eq(documents.isDeleted, 0), marked ? or(eq(documents.id, marked), named) : named, invoice.documentId ? ne(documents.id, invoice.documentId) : undefined))
    .orderBy(documents.id).limit(1);
  return marked || other ? { reason: 'has_document', refNumber: other?.refNumber || null } : null;
}

/**
 * The invoice takes the locked file's proforma place and the file moves to «فروش موفق» with its history, note and notice. An
 * invoice that names no seller takes the one of the file; the answer is the seller it has now.
 */
export async function linkInvoiceToLead(
  tx: DbTransaction,
  lead: Lead,
  invoice: { id: number; refNumber: string | null },
  actor: { id?: number | null; name: string },
  holders: PermissionHolders,
): Promise<{ sellerPersonnelId: number | null }> {
  const sellerOfFile = sql`(SELECT p.id FROM personnel p WHERE p.id = ${lead.assignedPersonnelId} AND p.is_deleted = 0)`;
  const [linked] = await tx.update(documents)
    .set({ crmLeadId: lead.id, sellerPersonnelId: sql`COALESCE(${documents.sellerPersonnelId}, ${sellerOfFile})`, version: sql`${documents.version} + 1` })
    .where(eq(documents.id, invoice.id)).returning({ sellerPersonnelId: documents.sellerPersonnelId });
  await tx.update(crmLeads).set({ hasProforma: 1, proformaId: invoice.id }).where(eq(crmLeads.id, lead.id));
  await markLeadWonByInvoice(tx, lead, invoice, actor, holders, 'linked');
  return { sellerPersonnelId: linked?.sellerPersonnelId ?? null };
}

/** Another live sales file has this row of `documents`: the document names the file, or is the file's proforma */
export const heldByAnotherLead = (leadId: number): SQL => sql`EXISTS (
  SELECT 1 FROM crm_leads other_lead
   WHERE other_lead.is_deleted = 0 AND other_lead.id <> ${leadId}
     AND (other_lead.id = ${documents.crmLeadId} OR (other_lead.has_proforma = 1 AND other_lead.proforma_id = ${documents.id})))`;

const refuse = (message: string, code: string): never => { throw new ValidationError(message, undefined, code); };

/** The invoice's customer by the rule of the party's documents (`documentPartyCondition`): its id, else the same name */
async function isInvoiceOf(tx: DbExecutor, customerId: number, doc: { partyId: number | null; buyerName: string | null }): Promise<boolean> {
  if (doc.partyId) return doc.partyId === customerId;
  const [party] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, customerId));
  const name = (party?.name ?? '').trim();
  return name !== '' && name === (doc.buyerName ?? '').trim();
}

/**
 * Request 24: links a recorded final invoice to an open sales file. The file is locked before the document, the order of the
 * invoice form, the finalize and the void; two users who give one invoice to two files wait for each other on the document,
 * and the second is refused. `invoice` in the answer holds the link and version it had before, for its audit row.
 */
export async function linkRecordedInvoice(
  tx: DbTransaction,
  leadId: number,
  input: { documentId: number; version: number },
  actor: { id?: number | null; name: string },
  holders: PermissionHolders,
): Promise<{ before: Lead; after: Lead; invoice: { id: number; refNumber: string; crmLeadId: number | null; version: number; seller: { before: number | null; after: number | null } } }> {
  const [lead] = await tx.select().from(crmLeads).where(and(eq(crmLeads.id, leadId), eq(crmLeads.isDeleted, 0))).for('update');
  if (!lead) throw new NotFoundError('پرونده فروش یافت نشد');
  assertRecordVersion(lead, input.version, `پروندهٔ فروش «${lead.title}»`);

  const [doc] = await tx.select({
    id: documents.id, type: documents.type, status: documents.status, isDeleted: documents.isDeleted, refNumber: documents.refNumber,
    partyId: documents.partyId, buyerName: documents.buyerName, crmLeadId: documents.crmLeadId, sellerPersonnelId: documents.sellerPersonnelId, version: documents.version,
  }).from(documents).where(eq(documents.id, input.documentId)).for('update');
  if (!doc || doc.isDeleted !== 0 || doc.status === 'voided') return refuse('این فاکتور در برنامه نیست یا باطل شده است؛ فاکتور دیگری انتخاب کنید.', 'CRM_LEAD_INVOICE_NOT_FOUND');
  const ref = toPersianDigits(doc.refNumber || String(doc.id));
  if (doc.type !== 'invoice' || doc.status !== 'final') return refuse(`سند شمارهٔ ${ref} فاکتور فروش قطعی نیست و به پرونده وصل نمی‌شود.`, 'CRM_LEAD_INVOICE_NOT_FINAL');

  const ofCustomer = lead.customerId ? await isInvoiceOf(tx, lead.customerId, doc) : false;
  const refusal = await leadInvoiceRefusal(tx, lead, { customerId: ofCustomer ? lead.customerId : null, documentId: doc.id });
  switch (refusal?.reason) {
    case 'no_customer':
      return refuse('این پرونده مشتری ندارد؛ اول با «ویرایش» مشتری پرونده را تعیین کنید.', 'CRM_LEAD_NO_CUSTOMER');
    case 'other_customer':
      return refuse(`فاکتور ${ref} مال مشتری دیگری است. اگر این مشتری دو بار ثبت شده، اول با «ویرایش» مشتری پرونده را همان مشتری فاکتور کنید.`, 'CRM_LEAD_INVOICE_OTHER_CUSTOMER');
    case 'lost':
      return refuse('این پرونده «از دست رفته» است؛ اگر فروش انجام شده، اول پرونده را به یک مرحلهٔ باز برگردانید.', 'CRM_LEAD_LOST');
    case 'closed':
      return refuse('این پرونده بسته یا بایگانی است و فاکتور به آن وصل نمی‌شود.', 'CRM_LEAD_CLOSED');
    case 'has_document':
      return refuse(`این پرونده پیش‌فاکتور یا فاکتور دیگری${refusal.refNumber ? ` (شمارهٔ ${toPersianDigits(refusal.refNumber)})` : ''} دارد؛ هر پرونده فقط یک فاکتور می‌گیرد.`, 'CRM_LEAD_HAS_INVOICE');
    default:
  }
  const [taken] = await tx.select({ id: documents.id }).from(documents).where(and(eq(documents.id, doc.id), heldByAnotherLead(lead.id)));
  if (taken) return refuse(`فاکتور ${ref} به پرونده فروش دیگری وصل است.`, 'CRM_LEAD_INVOICE_TAKEN');

  const { sellerPersonnelId } = await linkInvoiceToLead(tx, lead, doc, actor, holders);
  const [after] = await tx.select().from(crmLeads).where(eq(crmLeads.id, lead.id));
  return { before: lead, after, invoice: { id: doc.id, refNumber: doc.refNumber, crmLeadId: doc.crmLeadId, version: Number(doc.version), seller: { before: doc.sellerPersonnelId, after: sellerPersonnelId } } };
}
