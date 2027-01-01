import { and, eq, inArray, isNull, or, sql, type AnyColumn } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents, invoiceApprovals, journalVouchers, salesCorrections } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { toPersianDigits } from '../../utils/persianNumber.js';

/**
 * v12 request 23: the voucher of a sales invoice marked «منتظر تأیید» is neither approved nor finalized, on any path (alone, in
 * a list, by its workflow), until the invoice itself is approved. The caller holds the voucher row lock, which marking an
 * invoice takes too, so a mark and an approval never pass each other.
 */
export const INVOICE_AWAITING_APPROVAL = 'INVOICE_AWAITING_APPROVAL';

/**
 * The vouchers a sales invoice issued: by `source_document_id`, or, on one from before that column, by the reference it was
 * issued with (the same ones the void of the invoice takes back); and those of its price corrections (request 9), which wait
 * for its approval too.
 */
export const invoiceVoucherCondition = (id: number | AnyColumn, refNumber: string | AnyColumn) => or(
  eq(journalVouchers.sourceDocumentId, id),
  and(isNull(journalVouchers.sourceDocumentId), eq(journalVouchers.referenceModule, 'invoice'), eq(journalVouchers.referenceId, id), eq(journalVouchers.referenceNumber, refNumber)),
  sql`EXISTS (SELECT 1 FROM ${salesCorrections} WHERE ${salesCorrections.voucherId} = ${journalVouchers.id} AND ${salesCorrections.documentId} = ${id})`,
);

/** Of these vouchers, the ones whose invoice still waits: the voucher's id and the invoice's number */
export async function invoicesAwaitingApproval(db: DbExecutor, voucherIds: number[]): Promise<Map<number, string>> {
  if (voucherIds.length === 0) return new Map();
  const rows = await db.select({ voucherId: journalVouchers.id, refNumber: documents.refNumber })
    .from(journalVouchers)
    .innerJoin(documents, and(invoiceVoucherCondition(documents.id, documents.refNumber), eq(documents.isDeleted, 0)))
    .innerJoin(invoiceApprovals, and(eq(invoiceApprovals.documentId, documents.id), isNull(invoiceApprovals.approvedAt)))
    .where(inArray(journalVouchers.id, voucherIds));
  return new Map(rows.map(row => [row.voucherId, row.refNumber]));
}

export function awaitingInvoiceMessage(refNumber: string): string {
  return `فاکتور فروش شماره «${toPersianDigits(refNumber)}» منتظر تأیید است؛ اول خود فاکتور را در «فاکتورها» تأیید کنید، بعد سندش را`;
}

export async function assertInvoiceApproved(db: DbExecutor, voucherId: number): Promise<void> {
  const refNumber = (await invoicesAwaitingApproval(db, [voucherId])).get(voucherId);
  if (refNumber !== undefined) throw new ConflictError(`${awaitingInvoiceMessage(refNumber)}.`, { voucherId, refNumber }, INVOICE_AWAITING_APPROVAL);
}
