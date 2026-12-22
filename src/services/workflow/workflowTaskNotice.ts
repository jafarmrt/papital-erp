import { and, eq, inArray } from 'drizzle-orm';
import type { DbExecutor, DbTransaction } from '../../db/drizzle.js';
import { notifications, workflowDefinitions, workflowInstances } from '../../db/schema.js';
import { createNotifications } from '../notifications/notificationCreator.js';
import { approvalInboxInstanceLink, workflowTaskArrivedNotice } from '../../lib/notifications/notificationNotices.js';
import { workflowEntityTypeLabel } from '../../lib/workflow/workflowEntityLabels.js';
import { getEntityContext } from './workflowDslParser.js';
import { WorkflowDelegationService } from './workflowDelegationService.js';
import { snapshotTransitionsOf } from './workflowSnapshot.js';
import { workflowTaskRecipients, type WorkflowTaskRow } from './workflowTaskRecipients.js';
import { workflowContentEditors } from './workflowTransitionActions.js';

/**
 * v10.1.42 (messenger notifications plan part 3, §2.4): when a step's tasks are created, everyone who will see one of
 * them in their approval inbox gets one notice for that step (bell and linked messenger, in the step's own transaction):
 * the assigned and candidate users, else the members of the task's role holding its required permission, and their
 * active deputies. The user who moved the record into the step is left out, a step closed to the initiator does not
 * notify the initiator, and a step only the initiator runs notifies only the initiator and their deputies, and only those
 * of them who are already its recipients (live, with the step's role or permission).
 */
export async function notifyWorkflowTasksArrived(
  tx: DbTransaction,
  instanceId: number,
  tasks: readonly WorkflowTaskRow[],
  options: { actorUserId?: number | null; now?: Date } = {},
): Promise<number> {
  if (tasks.length === 0) return 0;
  const [instance] = await tx.select({
    entityType: workflowInstances.entityType,
    entityId: workflowInstances.entityId,
    startedBy: workflowInstances.startedBy,
    snapshotDsl: workflowInstances.snapshotDsl,
    workflowCode: workflowDefinitions.code,
  }).from(workflowInstances)
    .innerJoin(workflowDefinitions, eq(workflowInstances.workflowDefinitionId, workflowDefinitions.id))
    .where(eq(workflowInstances.id, instanceId));
  if (!instance) return 0;
  const now = options.now ?? new Date();
  const transitions = snapshotTransitionsOf(instance.snapshotDsl) ?? [];
  const editorOf = await workflowContentEditors(tx, [instance]);
  const recipients = new Set<number>();
  for (const task of tasks) {
    let users = await workflowTaskRecipients(tx, task, instance.workflowCode ?? '', instance.snapshotDsl, now);
    const transition = transitions.find((t) => t.id === task.transitionId);
    const starter = instance.startedBy ?? null;
    if (transition && Number(transition.isInitiatorOnly) === 1) {
      if (!starter) continue;
      const deputies = await WorkflowDelegationService.activeDelegations(tx, { fromUserIds: [starter] }, now);
      const allowed = new Set([starter, ...deputies
        .filter((d) => WorkflowDelegationService.delegationCovers(d.scope, instance.workflowCode ?? ''))
        .map((d) => d.toUserId)]);
      // keep only the starter and their deputies already resolved above: live users holding the step's role or
      // permission, so a deleted starter, or one without the step's permission, is not notified (part 3 review)
      users = users.filter((id) => allowed.has(id));
    } else if (transition && Number(transition.isInitiatorExcluded) === 1) {
      const editor = editorOf(instance);
      users = users.filter((id) => id !== starter && id !== editor);
    }
    for (const id of users) recipients.add(id);
  }
  if (options.actorUserId) recipients.delete(options.actorUserId);
  if (recipients.size === 0) return 0;

  const context = await getEntityContext(instance.entityType, instance.entityId, tx);
  const notice = workflowTaskArrivedNotice({
    taskTitle: String(tasks[0].title || ''),
    entityLabel: workflowEntityTypeLabel(instance.entityType),
    reference: String(context.refNumber || context.code || instance.entityId),
  });
  await createNotifications(tx, [...recipients].map((userId) => ({
    userId,
    category: 'workflow_task' as const,
    senderId: null,
    senderName: 'گردش کار',
    type: 'task',
    title: notice.title,
    message: notice.message,
    link: approvalInboxInstanceLink(instanceId),
  })));
  return recipients.size;
}

/**
 * v11 phase 6.3p (U6): when a step's tasks close (someone acted, the record moved on, or the workflow ended), the step's
 * notices still unread by the other recipients are marked read. Before, a manager's bell kept «کار تازه در کارتابل» for a
 * step the keeper and the accountant had done half an hour earlier, so the bell was learned to be ignored. A notice written
 * before this version links to the inbox without its record and stays as it was.
 */
export async function closeWorkflowTaskNotices(tx: DbExecutor, instanceIds: readonly number[]): Promise<void> {
  if (instanceIds.length === 0) return;
  await tx.update(notifications)
    .set({ isRead: 1 })
    .where(and(inArray(notifications.link, instanceIds.map(approvalInboxInstanceLink)), eq(notifications.isRead, 0)));
}
