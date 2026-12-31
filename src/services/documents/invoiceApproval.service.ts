import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents, invoiceApprovals, journalVouchers } from '../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { INVOICE_APPROVAL_TEXT_MAX, takesInvoiceApproval, type InvoiceApprovalRecord } from '../../lib/transactions/invoiceApproval.js';
import { nextVersion } from '../../lib/occHelper.js';
import { serverTimestampToUtcIso } from '../../lib/serverTimestamp.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { invoiceVoucherCondition } from '../accounting/invoiceApprovalGate.js';
import { voucherActiveReversals } from '../accounting/voucherSource.js';
import { assertRecordVersion } from '../recordVersion.js';
import type { DocumentAuditActor } from './documentAudit.js';

/**
 * v12 request 23: marks a final sales invoice «منتظر تأیید» and approves it later. Neither changes an amount, the stock or the
 * voucher; while the mark is open the voucher is not approved (`invoiceApprovalGate.ts` of accounting), and approving the
 * invoice leaves its voucher a draft for the accountant.
 */
export interface InvoiceApprovalChange {
  /** the state the invoice is to have: true waits for approval, false is approved */
  awaiting: boolean;
  /** why it waits, or the approver's note */
  text?: string | null;
}

export type InvoiceApprovalActor = DocumentAuditActor & { req?: unknown };

export const INVOICE_VOUCHER_APPROVED = 'INVOICE_VOUCHER_APPROVED';
export const INVOICE_APPROVAL_FINAL_ONLY = 'INVOICE_APPROVAL_FINAL_ONLY';

const openMark = (documentId: number) => and(eq(invoiceApprovals.documentId, documentId), isNull(invoiceApprovals.approvedAt));

/** The answer says the state the invoice has now and its version; a repeat changes nothing. */
export async function setInvoiceAwaiting(
  tx: DbExecutor, documentId: number, change: InvoiceApprovalChange, actor: InvoiceApprovalActor, expectedVersion?: number,
): Promise<{ awaiting: boolean; version: number }> {
  const [doc] = await tx.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0))).for('update');
  if (!doc) throw new NotFoundError('فاکتور یافت نشد.');
  const number = toPersianDigits(doc.refNumber || documentId);
  if (!takesInvoiceApproval(doc)) {
    throw new ValidationError('علامت «منتظر تأیید» فقط برای فاکتور فروش نهایی است.', { type: doc.type, status: doc.status }, INVOICE_APPROVAL_FINAL_ONLY);
  }
  assertRecordVersion(doc, expectedVersion, `فاکتور ${number}`);
  const text = (change.text ?? '').trim();
  if (text.length > INVOICE_APPROVAL_TEXT_MAX) throw new ValidationError(`توضیح حداکثر ${toPersianDigits(INVOICE_APPROVAL_TEXT_MAX)} نویسه است.`);

  const [mark] = await tx.select().from(invoiceApprovals).where(openMark(documentId));
  if (change.awaiting === Boolean(mark)) return { awaiting: change.awaiting, version: doc.version };

  const byName = actor.userFullName || actor.username || 'سیستم';
  if (change.awaiting) {
    // the same row lock the approval of a voucher takes, so the voucher read here is a draft until the mark is written
    const vouchers = await tx.select({ id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber, status: journalVouchers.status }).from(journalVouchers)
      .where(and(invoiceVoucherCondition(documentId, doc.refNumber), eq(journalVouchers.isDeleted, 0)))
      .orderBy(asc(journalVouchers.id)).for('update');
    // one that a reversal already took out of the books is no voucher of the invoice any more
    const reversals = await voucherActiveReversals(tx, vouchers);
    const approved = vouchers.find(v => v.status !== 'draft' && reversals.get(v.id)?.pending !== false);
    if (approved) {
      throw new ConflictError(
        `سند حسابداری فاکتور ${number} (شماره ${toPersianDigits(approved.voucherNumber)}) تأیید شده است؛ فقط فاکتوری که سندش هنوز پیش‌نویس است «منتظر تأیید» می‌شود.`,
        { voucherNumber: approved.voucherNumber }, INVOICE_VOUCHER_APPROVED,
      );
    }
    await tx.insert(invoiceApprovals).values({ documentId, reason: text, markedById: actor.userId ?? null, markedByName: byName });
  } else {
    await tx.update(invoiceApprovals)
      .set({ approvedById: actor.userId ?? null, approvedByName: byName, approvedAt: sql`now()`, approvalNote: text })
      .where(openMark(documentId));
  }
  const version = nextVersion(doc.version);
  await tx.update(documents).set({ version }).where(eq(documents.id, documentId));
  await logActivity({
    tx,
    req: actor.req,
    userId: actor.userId,
    username: actor.username,
    userFullName: actor.userFullName,
    action: 'UPDATE',
    entity: 'فاکتور فروش',
    entityId: documentId,
    description: change.awaiting ? `فاکتور فروش شماره "${doc.refNumber}" منتظر تأیید شد` : `تأیید فاکتور فروش شماره "${doc.refNumber}"`,
    details: { before: { awaitingApproval: !change.awaiting }, after: { awaitingApproval: change.awaiting }, ...(text ? { reason: text } : {}) },
  });
  return { awaiting: change.awaiting, version };
}

/** Every mark of these invoices, the oldest first */
export async function fetchInvoiceApprovals(db: DbExecutor, documentIds: number[]): Promise<Map<number, InvoiceApprovalRecord[]>> {
  const found = new Map<number, InvoiceApprovalRecord[]>();
  if (documentIds.length === 0) return found;
  const rows = await db.select().from(invoiceApprovals).where(inArray(invoiceApprovals.documentId, documentIds)).orderBy(asc(invoiceApprovals.id));
  for (const { id, documentId, reason, markedByName, markedAt, approvedByName, approvedAt, approvalNote } of rows) {
    const record = { id, reason, markedByName, markedAt: serverTimestampToUtcIso(markedAt) ?? markedAt, approvedByName, approvedAt: serverTimestampToUtcIso(approvedAt), approvalNote };
    found.set(documentId, [...(found.get(documentId) ?? []), record]);
  }
  return found;
}

/** The documents of the list that wait for their approval */
export const awaitingApprovalCondition = (): SQL =>
  sql`EXISTS (SELECT 1 FROM ${invoiceApprovals} WHERE ${invoiceApprovals.documentId} = ${documents.id} AND ${invoiceApprovals.approvedAt} IS NULL)`;
