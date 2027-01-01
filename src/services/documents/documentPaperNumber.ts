import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents } from '../../db/schema.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { cleanPaperNumber, PAPER_NUMBER_MAX, PAPER_NUMBER_TOO_LONG, takesPaperNumber } from '../../lib/transactions/paperNumber.js';
import { nextVersion } from '../../lib/occHelper.js';
import { assertRecordVersion } from '../recordVersion.js';
import { documentAuditSnapshot, type DocumentAuditChange } from './documentAudit.js';

/**
 * v12 evaluation: the paper invoice number of a sales document (`src/lib/transactions/paperNumber.ts`), written on its form or put
 * on a recorded one.
 */

/** The paper number a request names for a document of this type: null for none, `undefined` when the request does not say */
export function documentPaperNumberInput(docType: string, raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  const number = cleanPaperNumber(raw);
  if (!number) return null;
  if (!takesPaperNumber(docType)) {
    throw new ValidationError('شماره فاکتور کاغذی فقط روی فاکتور و پیش‌فاکتور فروش ثبت می‌شود.', { docType }, 'DOCUMENT_PAPER_NUMBER_TYPE');
  }
  if (number.length > PAPER_NUMBER_MAX) throw new ValidationError(PAPER_NUMBER_TOO_LONG, undefined, 'DOCUMENT_PAPER_NUMBER_LONG');
  return number;
}

/** Changes the paper number of a recorded document (empty: none). Its amounts, stock, voucher and own number stay as they are. */
export async function updateDocumentPaperNumber(tx: DbExecutor, id: number, paperNumber: unknown, expectedVersion?: number): Promise<DocumentAuditChange> {
  const [doc] = await tx.select().from(documents).where(and(eq(documents.id, id), eq(documents.isDeleted, 0))).for('update');
  if (!doc) throw new NotFoundError('سند مورد نظر یافت نشد.');
  assertRecordVersion(doc, expectedVersion, `سند ${doc.refNumber || id}`);
  const next = documentPaperNumberInput(doc.type, paperNumber) ?? null;
  const before = await documentAuditSnapshot(tx, id);
  if (next === doc.paperNumber) return { before, after: before };
  await tx.update(documents).set({ paperNumber: next, version: nextVersion(doc.version) }).where(eq(documents.id, id));
  return { before, after: await documentAuditSnapshot(tx, id) };
}
