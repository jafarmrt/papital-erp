import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents, productionProjects } from '../../db/schema.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { takesProjectLink } from '../../lib/transactions/documentProject.js';
import { nextVersion } from '../../lib/occHelper.js';
import { assertProjectNotCancelled } from '../accounting/projectCancelledGuard.js';
import { assertRecordVersion } from '../recordVersion.js';
import { documentAuditSnapshot, type DocumentAuditChange } from './documentAudit.js';
import { assertNoOpenSiteOrder } from './siteOrderLock.js';

/**
 * v12 (full review fixes, package 11): the project of a sales document, chosen on the form or changed on a recorded one
 * (`src/lib/transactions/documentProject.ts`). The project is locked before the document (production, then documents), shared,
 * so it is neither deleted nor cancelled under the link.
 */

/** The project a request names: a number, `null` for none, `undefined` when the request does not say */
export function documentProjectInput(raw: number | string | null | undefined): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || String(raw).trim() === '') return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError(`شناسه پروژه (projectId) نامعتبر است: ${raw}`);
  return id;
}

/** Locks the project a sales document is put on; a missing, deleted or cancelled one is refused. */
export async function lockLinkedProject(tx: DbExecutor, projectId: number | null | undefined): Promise<void> {
  if (!projectId) return;
  const [project] = await tx.select({ id: productionProjects.id }).from(productionProjects)
    .where(and(eq(productionProjects.id, projectId), eq(productionProjects.isDeleted, 0)))
    .for('share');
  if (!project) throw new NotFoundError(`پروژه با شناسه ${projectId} یافت نشد.`);
  await assertProjectNotCancelled(tx, projectId, 'سند');
}

/** The project the document keeps after an edit that names `requested`; only a sales document changes its project. */
export function editedDocumentProject(doc: { type: string; projectId: number | null }, requested: number | null | undefined): number | null {
  const current = doc.projectId ?? null;
  if (requested === undefined || requested === current) return current;
  if (!takesProjectLink(doc.type)) {
    throw new ValidationError(
      'پروژه فقط روی فاکتور و پیش‌فاکتور فروش عوض می‌شود. پروژهٔ سند انبار بهای همان پروژه را می‌سازد؛ برای تغییر آن سند را ابطال و دوباره ثبت کنید.',
      { docType: doc.type }, 'DOCUMENT_PROJECT_SALES_ONLY',
    );
  }
  return requested;
}

/**
 * Puts a recorded sales document on a project (`null`: takes it off). Its amounts, stock and voucher stay as they are. The
 * proforma of an open site order waits for its payment: a project cancelled meanwhile would stop that confirmation.
 */
export async function updateDocumentProject(tx: DbExecutor, id: number, projectId: number | null, expectedVersion?: number): Promise<DocumentAuditChange> {
  await lockLinkedProject(tx, projectId);
  const [doc] = await tx.select().from(documents).where(and(eq(documents.id, id), eq(documents.isDeleted, 0))).for('update');
  if (!doc) throw new NotFoundError('سند مورد نظر یافت نشد.');
  assertRecordVersion(doc, expectedVersion, `سند ${doc.refNumber || id}`);
  const next = editedDocumentProject(doc, projectId);
  await assertNoOpenSiteOrder(tx, id);
  const before = await documentAuditSnapshot(tx, id);
  if (next === (doc.projectId ?? null)) return { before, after: before };
  await tx.update(documents).set({ projectId: next, version: nextVersion(doc.version) }).where(eq(documents.id, id));
  return { before, after: await documentAuditSnapshot(tx, id) };
}
