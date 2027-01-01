import { and, eq, inArray, lt } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { customers, documents } from '../../db/schema.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { nextVersion } from '../../lib/occHelper.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { defaultDueDay, DUE_DATE_LABEL, dueDateError, isOverdue, OVERDUE_DOCUMENT_TYPES, takesDueDate } from '../../lib/transactions/documentDueDate.js';
import { assertRecordVersion } from '../recordVersion.js';
import { documentAuditSnapshot, type DocumentAuditChange } from './documentAudit.js';
import { remainingOfDocuments } from './documentRemainingAmount.js';
import { assertNoOpenSiteOrder } from './siteOrderLock.js';

/**
 * v12 (full review fixes, package 11): the due day of a sales or purchase document, chosen on its form or changed on a recorded
 * one (`src/lib/transactions/documentDueDate.ts`).
 */

/** The due day a request names: an ISO day, `null` for none, `undefined` when the request does not say */
export function documentDueDateInput(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || String(raw).trim() === '') return null;
  return requireStorageDate(raw, DUE_DATE_LABEL);
}

/** The due day a document of this type and day is stored with; a type that owes nothing, or a day before its own, is refused. */
export function checkedDueDate(docType: string, documentDate: string, dueDate: string | null | undefined): string | null {
  if (!dueDate) return null;
  if (!takesDueDate(docType)) {
    throw new ValidationError('مهلت پرداخت فقط روی فاکتور و پیش‌فاکتور فروش و رسید خرید ثبت می‌شود.', { docType }, 'DOCUMENT_DUE_DATE_TYPE');
  }
  const problem = dueDateError(dueDate, documentDate);
  if (problem) throw new ValidationError(problem, { dueDate, documentDate }, 'DOCUMENT_DUE_DATE_BEFORE_DOCUMENT');
  return dueDate;
}

/**
 * The due day a document keeps after an edit. It is checked again only when the edit names it or moves the document's own day:
 * an invoice made from an older proforma may be due before its own day, and stays editable.
 */
export function editedDueDate(
  doc: { type: string; date: string; dueDate: string | null },
  requested: string | null | undefined,
  newDate: string | null,
): string | null {
  const next = requested === undefined ? doc.dueDate : requested;
  const day = newDate ?? doc.date;
  if (next === doc.dueDate && String(day).slice(0, 10) === String(doc.date).slice(0, 10)) return next;
  return checkedDueDate(doc.type, day, next);
}

/**
 * The due day of a new final sales invoice nobody wrote one on: its own day and the payment days of its customer
 * (`customers.payment_days`), or null when the customer has none.
 */
export async function customerDueDate(db: DbExecutor, docType: string, partyId: number | null, documentDate: string): Promise<string | null> {
  if (docType !== 'invoice' || partyId === null) return null;
  const [party] = await db.select({ paymentDays: customers.paymentDays }).from(customers).where(eq(customers.id, partyId));
  return defaultDueDay(documentDate, party?.paymentDays) || null;
}

/** Changes the due day of a recorded document (`null`: no due day). Its amounts, stock and voucher stay as they are. */
export async function updateDocumentDueDate(tx: DbExecutor, id: number, dueDate: string | null, expectedVersion?: number): Promise<DocumentAuditChange> {
  const [doc] = await tx.select().from(documents).where(and(eq(documents.id, id), eq(documents.isDeleted, 0))).for('update');
  if (!doc) throw new NotFoundError('سند مورد نظر یافت نشد.');
  assertRecordVersion(doc, expectedVersion, `سند ${doc.refNumber || id}`);
  const next = editedDueDate(doc, dueDate, null);
  await assertNoOpenSiteOrder(tx, id);
  const before = await documentAuditSnapshot(tx, id);
  if (next === doc.dueDate) return { before, after: before };
  await tx.update(documents).set({ dueDate: next, version: nextVersion(doc.version) }).where(eq(documents.id, id));
  return { before, after: await documentAuditSnapshot(tx, id) };
}

/** documents asked about in one query: each is a parameter of it, and PostgreSQL takes 65,535 */
const OVERDUE_CHUNK = 5_000;

/**
 * The documents that are overdue on this day (`isOverdue`): final, past their due day and with an unpaid part. What is unpaid is
 * worked out by the rule of the document list (`remainingOfDocuments`), so the filter and the figures of its rows agree.
 */
export async function overdueDocumentIds(db: DbExecutor, todayIso: string): Promise<number[]> {
  const past = await db.select({ id: documents.id, type: documents.type, status: documents.status, dueDate: documents.dueDate })
    .from(documents)
    .where(and(
      eq(documents.isDeleted, 0), eq(documents.status, 'final'),
      inArray(documents.type, [...OVERDUE_DOCUMENT_TYPES]), lt(documents.dueDate, todayIso),
    ));
  const overdue: number[] = [];
  for (let from = 0; from < past.length; from += OVERDUE_CHUNK) {
    const chunk = past.slice(from, from + OVERDUE_CHUNK);
    const remaining = await remainingOfDocuments(db, chunk.map(d => d.id));
    overdue.push(...chunk.filter(d => isOverdue({ ...d, remainingAmount: remaining.get(d.id) }, todayIso)).map(d => d.id));
  }
  return overdue;
}
