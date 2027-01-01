import { and, eq, inArray, or } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { crmLeads, documents, personnel } from '../../db/schema.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { fin } from '../../lib/financialDecimal.js';
import type { DocumentAuditActor } from './documentAudit.js';
import { DocumentLifecycleService } from './documentLifecycle.service.js';
import { payableOfDocuments, readDocumentPayableAndSettled } from './documentRemainingAmount.js';
import { assertOpenProforma, type OpenProformaOnly } from './openProformaGuard.js';

/**
 * v12 evaluation: the proforma of a sales file for those who sell: what the file shows of it, and its cancel. Before, a
 * seller could not cancel what they had issued («حذف فاکتور» is the manager's), and a lost file kept its goods reserved.
 */

/**
 * The document of a sales file as its window shows it. `payable` is in the document's own currency, never rounded.
 * Null when the document is voided or missing.
 */
export async function readLeadDocument(db: DbExecutor, documentId: number) {
  const [doc] = await db.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
  if (!doc) return null;
  return {
    id: doc.id, refNumber: doc.refNumber, type: doc.type, status: doc.status ?? '', date: doc.date, validUntil: doc.validUntil,
    currency: doc.currency || 'IRR', payable: fin((await readDocumentPayableAndSettled(db, doc.id))?.payable ?? 0).toNumber(), version: doc.version,
  };
}

/** What these documents sold for, by the same payable, of those that are live final invoices (`leadFinalInvoice`) */
export async function readLeadSales(db: DbExecutor, documentIds: number[]): Promise<Map<number, { amount: number; currency: string }>> {
  if (documentIds.length === 0) return new Map();
  const invoices = await db.select({ id: documents.id, currency: documents.currency }).from(documents)
    .where(and(inArray(documents.id, documentIds), eq(documents.isDeleted, 0), eq(documents.status, 'final')));
  const payable = await payableOfDocuments(db, invoices.map(doc => doc.id));
  return new Map(invoices.map(doc => [doc.id, { amount: fin(payable.get(doc.id)?.payable ?? 0).toNumber(), currency: doc.currency || 'IRR' }]));
}

/** The live sales file of a document, by either link (an older proforma is named only by `crm_leads.proforma_id`); more than one row on old data */
export const fileOfDocument = and(
  eq(crmLeads.isDeleted, 0),
  or(eq(crmLeads.id, documents.crmLeadId), and(eq(crmLeads.proformaId, documents.id), eq(crmLeads.hasProforma, 1))),
);

/** The user recorded this document, or its sales file is assigned to them */
export async function isOwnProforma(db: DbExecutor, documentId: number, userId: number | undefined): Promise<boolean> {
  if (!userId) return false;
  const rows = await db.select({ createdById: documents.createdById, sellerId: personnel.userId }).from(documents)
    .leftJoin(crmLeads, fileOfDocument)
    .leftJoin(personnel, eq(personnel.id, crmLeads.assignedPersonnelId))
    .where(eq(documents.id, documentId));
  return rows.some(row => row.createdById === userId || row.sellerId === userId);
}

/**
 * Voids an open proforma: its goods are free, its approval leaves the inbox and its sales file takes a new one, all in the
 * caller's transaction (`DocumentLifecycleService.deleteDocument`, whose guards for site orders and received money stand).
 */
export async function cancelOpenProforma(tx: DbExecutor, documentId: number, actor: DocumentAuditActor, note: string, only: OpenProformaOnly = {}): Promise<{ refNumber: string }> {
  const [doc] = await tx.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
  if (!doc) throw new NotFoundError('پیش‌فاکتور یافت نشد یا پیش از این باطل شده است.');
  assertOpenProforma(doc, only);
  await DocumentLifecycleService.deleteDocument(documentId, actor.username, tx, { actor, note, openOnly: only });
  return { refNumber: doc.refNumber };
}
