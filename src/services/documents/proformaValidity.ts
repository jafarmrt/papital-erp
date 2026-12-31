import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents } from '../../db/schema.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { takesValidUntil, VALID_DAY_PASSED, VALID_UNTIL_LABEL, validUntilError } from '../../lib/documents/proformaValidity.js';
import { nextVersion } from '../../lib/occHelper.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { assertRecordVersion } from '../recordVersion.js';
import { documentAuditSnapshot, type DocumentAuditChange } from './documentAudit.js';
import { proformaStockWarnings } from './documentSellableGate.js';
import { assertNoOpenSiteOrder } from './siteOrderLock.js';

/** v12 evaluation: the last day a sales proforma holds its goods (`src/lib/documents/proformaValidity.ts`) */

/** The last valid day a request names: an ISO day, `null` for none, `undefined` when the request does not say */
export function validUntilInput(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || String(raw).trim() === '') return null;
  return requireStorageDate(raw, VALID_UNTIL_LABEL);
}

function assertTakesValidUntil(doc: { type: string; status: string | null }): void {
  if (takesValidUntil(doc.type, doc.status)) return;
  throw new ValidationError(`«${VALID_UNTIL_LABEL}» فقط روی پیش‌فاکتور فروش باز ثبت می‌شود.`, { docType: doc.type, status: doc.status }, 'DOCUMENT_VALID_UNTIL_TYPE');
}

/** The last valid day a document of this type, status and day is stored with; a document that is no open proforma, or a day before its own, is refused */
export function checkedValidUntil(doc: { type: string; status: string | null; date: string }, validUntil: string | null | undefined): string | null {
  if (!validUntil) return null;
  assertTakesValidUntil(doc);
  const problem = validUntilError(validUntil, doc.date);
  if (problem) throw new ValidationError(problem, { validUntil, documentDate: doc.date }, 'DOCUMENT_VALID_UNTIL_BEFORE_DOCUMENT');
  return validUntil;
}

/** The last valid day an open proforma keeps after an edit; checked again only when the edit names another one or moves the document's day */
export function editedValidUntil(
  doc: { type: string; status: string | null; date: string; validUntil: string | null }, requested: string | null | undefined, newDate: string | null,
): string | null {
  const next = requested === undefined ? doc.validUntil : requested;
  const date = newDate ?? doc.date;
  if (next === doc.validUntil && String(date).slice(0, 10) === String(doc.date).slice(0, 10)) return next;
  // a final document keeps the day its proforma had
  if (next !== doc.validUntil) assertTakesValidUntil(doc);
  return checkedValidUntil({ ...doc, date }, next);
}

/**
 * Changes the last valid day of an open proforma (`null`: no end), also while it is in review: its lines and amounts stay as
 * they are. A later day holds the goods again; `warnings` say what is missing for them now, as the save of a proforma does,
 * and that a day in the past holds nothing.
 */
export async function updateDocumentValidUntil(tx: DbExecutor, id: number, validUntil: string | null, expectedVersion?: number): Promise<DocumentAuditChange & { warnings: string[] }> {
  const [doc] = await tx.select().from(documents).where(and(eq(documents.id, id), eq(documents.isDeleted, 0))).for('update');
  if (!doc) throw new NotFoundError('سند مورد نظر یافت نشد.');
  assertRecordVersion(doc, expectedVersion, `سند ${doc.refNumber || id}`);
  const next = editedValidUntil(doc, validUntil, null);
  await assertNoOpenSiteOrder(tx, id);
  const before = await documentAuditSnapshot(tx, id);
  if (next === doc.validUntil) return { before, after: before, warnings: [] };
  await tx.update(documents).set({ validUntil: next, version: nextVersion(doc.version) }).where(eq(documents.id, id));
  const passed = next !== null && next < await businessTodayIsoDate() ? [VALID_DAY_PASSED] : [];
  return { before, after: await documentAuditSnapshot(tx, id), warnings: [...passed, ...await proformaStockWarnings(tx, id)] };
}
