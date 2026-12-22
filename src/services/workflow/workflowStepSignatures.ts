import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { workflowInstances } from '../../db/schema.js';
import { WorkflowTransitionExecutor } from './workflowTransitionExecutor.js';

/**
 * v12 (full review fixes, package 2): after the content of a record changed, the signatures its current step has collected are of
 * the content before, so the step asks for them again. The caller holds the record's row lock (record, then instance, the order of
 * `lockEntity`). Returns how many signatures were removed.
 */
export async function clearStepSignatures(tx: DbExecutor, entityType: string, entityId: string): Promise<number> {
  const instances = await tx.select({
    id: workflowInstances.id, workflowDefinitionId: workflowInstances.workflowDefinitionId, stateId: workflowInstances.currentStateId,
    snapshotDsl: workflowInstances.snapshotDsl, progress: workflowInstances.approvalProgressJson,
  }).from(workflowInstances)
    .where(and(eq(workflowInstances.entityType, entityType), eq(workflowInstances.entityId, entityId), eq(workflowInstances.status, 'IN_PROGRESS')))
    .for('update');
  let removed = 0;
  for (const instance of instances) {
    const progress = (instance.progress ?? {}) as Record<string, { signatures?: unknown[] }>;
    const stepTransitions = new Set((await WorkflowTransitionExecutor.transitionsFromState(instance, instance.stateId, tx)).map(t => String(t.id)));
    const signed = Object.keys(progress).filter(id => stepTransitions.has(id) && (progress[id].signatures?.length ?? 0) > 0);
    if (signed.length === 0) continue;
    removed += signed.reduce((sum, id) => sum + (progress[id].signatures?.length ?? 0), 0);
    await tx.update(workflowInstances)
      .set({ approvalProgressJson: Object.fromEntries(Object.entries(progress).filter(([id]) => !signed.includes(id))), updatedAt: new Date().toISOString() })
      .where(eq(workflowInstances.id, instance.id));
  }
  return removed;
}
