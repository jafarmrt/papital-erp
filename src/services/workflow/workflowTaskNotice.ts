import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor, DbTransaction } from '../../db/drizzle.js';
import { journalVouchers, notifications, roles, users, workflowDefinitions, workflowInstances } from '../../db/schema.js';
import { createNotifications } from '../notifications/notificationCreator.js';
import { approvalInboxInstanceLink, workflowRecordLink, workflowRejectedNotice, workflowTaskArrivedNotice } from '../../lib/notifications/notificationNotices.js';
import { workflowEntityTypeLabel } from '../../lib/workflow/workflowEntityLabels.js';
import { canOpenPage } from '../../lib/permissions/pageAccess.js';
import { SYSTEM_ADMIN_ROLE } from '../../lib/permissions/permissionCatalog.js';
import { WORKFLOW_ENTITY_READ_PERMISSIONS } from '../../lib/recordReadPermissions.js';
import { getEntityContext } from './workflowDslParser.js';
import { WorkflowDelegationService } from './workflowDelegationService.js';
import { snapshotTransitionsOf } from './workflowSnapshot.js';
import { workflowTaskRecipients, type WorkflowTaskRow } from './workflowTaskRecipients.js';
import { workflowContentEditors, workflowEntityNumericId } from './workflowTransitionActions.js';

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
  options: { actorUserId?: number | null; now?: Date; alreadyToldUserIds?: readonly number[] } = {},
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
  // the maker of a refused record gets the refusal's own notice for this move (package 8), not a second one
  for (const id of options.alreadyToldUserIds ?? []) recipients.delete(id);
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

type RefusedInstance = { entityType: string; entityId: string; startedBy: number | null };

/** Who last changed the content, for the kinds of record that keep it (a requisition and a voucher) */
async function lastEditorOf(tx: DbTransaction, instance: RefusedInstance): Promise<number | null> {
  const voucherId = ['journal_voucher', 'voucher'].includes(instance.entityType) ? workflowEntityNumericId(instance.entityId) : undefined;
  if (!voucherId) return (await workflowContentEditors(tx, [instance]))(instance);
  const [voucher] = await tx.select({ editor: journalVouchers.updatedById }).from(journalVouchers).where(eq(journalVouchers.id, voucherId));
  return voucher?.editor ?? null;
}

/**
 * Full review fixes, package 8: whoever sent a record for approval and whoever last changed its content, to be told that it
 * was refused. The user who refused it is left out, and so is one who may no longer read such a record: the notice carries
 * its number and a colleague's words.
 */
export async function workflowMakersToTell(tx: DbTransaction, instance: RefusedInstance, actorUserId?: number | null): Promise<number[]> {
  const editor = await lastEditorOf(tx, instance);
  const makers = [...new Set([instance.startedBy, editor])].filter((id): id is number => Boolean(id) && id !== actorUserId);
  if (makers.length === 0) return [];
  const readKeys = WORKFLOW_ENTITY_READ_PERMISSIONS[instance.entityType];
  const mayRead = readKeys
    ? sql`(lower(${users.role}) = ${SYSTEM_ADMIN_ROLE} OR coalesce(${roles.permissions}, '[]'::jsonb) ?| array[${sql.join(readKeys.map(key => sql`${key}`), sql`, `)}]::text[])`
    : sql`true`;
  const live = await tx.selectDistinct({ id: users.id }).from(users)
    .leftJoin(roles, sql`lower(${roles.code}) = lower(${users.role})`)
    .where(and(inArray(users.id, makers), eq(users.isDeleted, 0), mayRead));
  return live.map(({ id }) => id);
}

/**
 * Full review fixes, package 8: tells `makers` (`workflowMakersToTell`) that their record was refused or canceled and why, in
 * the refusal's own transaction. Before, only the next step's approvers were notified, so a refused proforma or requisition
 * waited until its maker happened to look. `context` is the record as it was before the refusal changed it.
 */
export async function notifyWorkflowRejected(
  tx: DbTransaction,
  instance: RefusedInstance,
  makers: readonly number[],
  refusal: { actorUserId?: number | null; reason?: string | null; canceled?: boolean; context: Awaited<ReturnType<typeof getEntityContext>> },
): Promise<void> {
  if (makers.length === 0) return;
  const { context } = refusal;
  const reference = String(context.refNumber || context.code || context.voucherNumber || context.title || instance.entityId);
  const isProforma = [context.docType, context.status].includes('proforma');
  const documentLabel = isProforma ? 'پیش‌فاکتور' : context.docType === 'invoice' ? 'فاکتور' : 'سند انبار';
  const notice = workflowRejectedNotice({
    entityLabel: instance.entityType === 'document' ? documentLabel : workflowEntityTypeLabel(instance.entityType),
    reference, reason: refusal.reason ?? '', canceled: refusal.canceled,
  });
  // some may read the record but not open its list page; their notice has no link
  const link = workflowRecordLink(instance.entityType, reference);
  const viewers = await tx.select({ id: users.id, role: users.role, permissions: roles.permissions }).from(users)
    .leftJoin(roles, sql`lower(${roles.code}) = lower(${users.role})`).where(inArray(users.id, [...makers]));
  const opens = new Set(viewers.filter(viewer => canOpenPage(link, { ...viewer, permissions: viewer.permissions as string[] | null })).map(({ id }) => id));
  await createNotifications(tx, makers.map((userId) => ({
    userId,
    category: 'workflow_rejected' as const,
    senderId: refusal.actorUserId ?? null,
    senderName: 'گردش کار',
    type: 'workflow_rejected',
    title: notice.title,
    message: notice.message,
    link: opens.has(userId) ? link : '',
  })));
}

/** The same notice when a record is refused outside its workflow, which closed the running instances `instanceIds` */
export async function notifyDirectRefusal(
  tx: DbTransaction,
  instanceIds: readonly number[],
  refusal: { actorUserId?: number | null; reason?: string | null },
): Promise<void> {
  if (instanceIds.length === 0) return;
  const closed = await tx.select({ entityType: workflowInstances.entityType, entityId: workflowInstances.entityId, startedBy: workflowInstances.startedBy })
    .from(workflowInstances).where(inArray(workflowInstances.id, [...instanceIds]));
  for (const instance of closed) {
    const makers = await workflowMakersToTell(tx, instance, refusal.actorUserId);
    if (makers.length === 0) continue;
    await notifyWorkflowRejected(tx, instance, makers, { ...refusal, context: await getEntityContext(instance.entityType, instance.entityId, tx) });
  }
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
