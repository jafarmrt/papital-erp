import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, items, productionProjects } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { LockHierarchyLevel, sortIdsForLocking, withOrderedLocks } from '../../lib/lockOrder.js';
import { workflowEntityNumericId } from '../workflow/workflowTransitionActions.js';
import { assertLinkedLeadUnchanged, lockLinkedLead } from './linkedLeadHooks.js';

/**
 * v12 evaluation: the rows an approval of a document writes, locked before its workflow row and in the order of
 * `finalizeDocument` (sales file, items, project, document). A void locks them first and ends the workflow last; an approval
 * from the inbox took the workflow row first, so a proforma that was cancelled at that moment could end in a deadlock.
 */
export async function lockDocumentOfWorkflow(tx: DbExecutor, entityId: string): Promise<void> {
  const id = workflowEntityNumericId(entityId);
  if (id === undefined) return;
  const [doc] = await tx.select({ id: documents.id, type: documents.type, projectId: documents.projectId }).from(documents)
    .where(and(eq(documents.id, id), eq(documents.isDeleted, 0)));
  if (!doc) return;
  const lead = await lockLinkedLead(tx, doc);
  const lines = await tx.select({ itemId: documentItems.itemId }).from(documentItems)
    .where(and(eq(documentItems.documentId, id), eq(documentItems.isDeleted, 0)));
  await withOrderedLocks(tx, [
    { table: items, ids: sortIdsForLocking(lines.map(line => line.itemId)), level: LockHierarchyLevel.ITEMS_STOCK, name: 'items' },
    ...(doc.projectId ? [{ table: productionProjects, id: Number(doc.projectId), level: LockHierarchyLevel.PRODUCTION, name: 'production_projects' }] : []),
    { table: documents, id, level: LockHierarchyLevel.DOCUMENTS, name: 'documents' },
  ], async () => {
    // what was read before the wait still stands; otherwise the finalize would lock another file or project out of order
    const [now] = await tx.select({ projectId: documents.projectId }).from(documents).where(eq(documents.id, id));
    if (now?.projectId !== doc.projectId) {
      throw new ConflictError('پروژهٔ این سند همین حالا عوض شد؛ دوباره تأیید کنید.', { documentId: id }, 'DOCUMENT_PROJECT_CHANGED');
    }
    await assertLinkedLeadUnchanged(tx, doc, lead);
  });
}
