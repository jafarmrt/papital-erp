import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { logger } from '../../middleware/logger.js';
import { bankAccounts, documents, items, journalVoucherItems, journalVouchers, productionProjects, purchaseRequisitions, users, workflowHistoryLogs, workflowInstances, workflowStates } from '../../db/schema.js';
import { getEntityContext } from './workflowDslParser.js';
import { WorkflowTransitionExecutor, type WorkflowSnapshotDsl } from './workflowTransitionExecutor.js';
import { isUsableSnapshot } from './workflowSnapshot.js';
import { voucherShownTotal } from '../../lib/accounting/voucherPrintAmounts.js';
import { foldedContains } from '../../lib/search/searchSql.js';

/** اقدام یا امضای خود کاربر روی یک گام (ردیف تاریخچه با انتقال؛ شروع و بستن فرایند انتقال ندارند) */
export const completedByUserCondition = (userId: number) =>
  and(eq(workflowHistoryLogs.performedBy, userId), isNotNull(workflowHistoryLogs.transitionId));

/** the record's own number, as its card shows it (`inboxEntityFields`); a record without one is known by its id */
const recordId = sql`(case when ${workflowInstances.entityId} ~ '^[0-9]{1,9}$' then ${workflowInstances.entityId}::int end)`;
const recordNumber = sql`coalesce(nullif(case
  when ${workflowInstances.entityType} in ('document', 'doc', 'invoice', 'proforma') then (select ${documents.refNumber} from ${documents} where ${documents.id} = ${recordId})
  when ${workflowInstances.entityType} = 'purchase_requisition' then (select ${purchaseRequisitions.code} from ${purchaseRequisitions} where ${purchaseRequisitions.id} = ${recordId})
  when ${workflowInstances.entityType} = 'journal_voucher' then (select nullif(${journalVouchers.voucherNumber}, 0)::text from ${journalVouchers} where ${journalVouchers.id} = ${recordId})
  when ${workflowInstances.entityType} = 'project' then (select ${productionProjects.projectCode} from ${productionProjects} where ${productionProjects.id} = ${recordId})
  when ${workflowInstances.entityType} = 'bank_account' then (select ${bankAccounts.code} from ${bankAccounts} where ${bankAccounts.id} = ${recordId})
  when ${workflowInstances.entityType} = 'item' then (select ${items.code} from ${items} where ${items.id} = ${recordId})
end, ''), ${workflowInstances.entityId})`;

/** of these instances, the ones whose record number holds the text */
export async function instancesByRecordNumber(instanceIds: number[], search: string): Promise<Set<number>> {
  if (instanceIds.length === 0) return new Set();
  const rows = await orm.select({ id: workflowInstances.id }).from(workflowInstances)
    .where(and(inArray(workflowInstances.id, instanceIds), foldedContains([recordNumber], search)));
  return new Set(rows.map(r => r.id));
}

/** عنوان گام جاری فرایند از تصویر نسخه خودش؛ تصویر قدیمی بی شناسه: جدول جاری */
async function currentStepTitleOf(instance: typeof workflowInstances.$inferSelect): Promise<string> {
  const snapshot = instance.snapshotDsl as WorkflowSnapshotDsl | null;
  if (isUsableSnapshot(snapshot)) return snapshot.states?.find(st => st.id === instance.currentStateId)?.title ?? '';
  const [state] = await orm.select({ title: workflowStates.title }).from(workflowStates).where(eq(workflowStates.id, instance.currentStateId));
  return state?.title ?? '';
}

/**
 * v10.0.149 (TD-1178): the starter's display name is the user's full name, read from the user row; an instance whose
 * route stored the user name (no full name in the session) showed «kharid» on the card
 */
async function starterDisplayName(instance: typeof workflowInstances.$inferSelect): Promise<string> {
  const stored = instance.startedByName || '';
  if (!instance.startedBy) return stored;
  const [user] = await orm.select({ fullName: users.fullName, username: users.username }).from(users).where(eq(users.id, instance.startedBy));
  return user?.fullName?.trim() || stored || user?.username || '';
}

/**
 * v12: the amount of a card and its currency. A document and a requisition are in rial; the opening balance of a bank
 * account is in its own currency, and a voucher shows the total its own page shows (in rial when its rows are of more
 * than one currency). The card called every one of them rial: 12.345 euro read «۱۲ ریال».
 */
async function cardAmountOf(entityType: string, entityId: string, context: Record<string, unknown>): Promise<{ amount: number; currency: string }> {
  const amount = Number(context.amount || context.totalAmount || 0);
  if (entityType === 'bank_account') return { amount, currency: String(context.currency || 'IRR') };
  if (entityType !== 'journal_voucher' || context.voucherNumber === undefined) return { amount, currency: 'IRR' };
  const rows = await orm.select({ debit: journalVoucherItems.debit, credit: journalVoucherItems.credit, currency: journalVoucherItems.currency, exchangeRate: journalVoucherItems.exchangeRate })
    .from(journalVoucherItems).where(and(eq(journalVoucherItems.voucherId, Number(entityId)), eq(journalVoucherItems.isDeleted, 0)));
  return voucherShownTotal({ totalDebit: amount, currency: context.currency, items: rows.map(r => ({ ...r, debit: String(r.debit ?? 0), credit: String(r.credit ?? 0), exchangeRate: r.exchangeRate === null ? null : String(r.exchangeRate) })) });
}

/**
 * فیلدهای فرایند و موجودیت هر ردیف کارتابل. TD-465 (یافته B14-23): کارت کار عنوان گام جاری و نام آغازکننده را از همین
 * ردیف می‌خواند؛ پیش‌تر نه گام فرستاده می‌شد و نه نام، و کارت «گام جاری» را همان عنوان کار و «متقاضی» را همیشه
 * «ثبت‌کننده سیستم» نشان می‌داد. مبلغ سند ریالی است (workflowDocumentAmount).
 */
export async function inboxEntityFields(
  instance: typeof workflowInstances.$inferSelect,
  readContext: (entityType: string, entityId: string) => Promise<Record<string, unknown>> = getEntityContext,
) {
  // OBS-R2-67: the context read now passes a database error on; one card whose entity cannot be read is shown without
  // its number, party and amount instead of failing the whole inbox page
  let context: Record<string, unknown> = {};
  let shown = { amount: 0, currency: 'IRR' };
  try {
    context = await readContext(instance.entityType, instance.entityId);
    shown = await cardAmountOf(instance.entityType, instance.entityId, context);
  } catch (err) {
    logger.warn(`Workflow inbox: entity context of instance ${instance.id} (${instance.entityType} ${instance.entityId}) could not be read: ${err instanceof Error ? err.message : String(err)}`);
  }
  return {
    entityType: instance.entityType,
    entityId: instance.entityId,
    instance: {
      id: instance.id,
      workflowDefinitionId: instance.workflowDefinitionId,
      entityType: instance.entityType,
      entityId: instance.entityId,
      currentStateId: instance.currentStateId,
      status: instance.status,
      startedBy: instance.startedBy,
      startedByName: await starterDisplayName(instance),
      createdAt: instance.createdAt,
      updatedAt: instance.updatedAt
    },
    refNumber: context.refNumber || context.code || context.projectCode || context.voucherNumber || instance.entityId,
    buyerName: context.buyerName || '',
    ...(typeof context.docType === 'string' ? { docType: context.docType } : {}),
    // v10.0.149 (TD-1178): the entity's own priority (requisition, project) for the card badge
    ...(typeof context.priority === 'string' && context.priority ? { priority: context.priority } : {}),
    ...shown,
    currentStepTitle: await currentStepTitleOf(instance),
  };
}

/**
 * v9.0.41 (TD-448، ت۶ الف): «تکمیل‌شده» = اقدام‌ها و امضاهایی که خود کاربر روی گام‌ها انجام داده، از تاریخچه، جدیدترین
 * اول و صفحه‌بندی‌شده در پایگاه‌داده؛ شروع و بستن خودکار فرایند (بی اقدام) شمرده نمی‌شوند
 */
export async function completedTasksOf(userId: number, page: number, limit: number, filters: { entityType?: string; search?: string } = {}) {
  const condition = and(
    completedByUserCondition(userId),
    filters.entityType ? eq(workflowInstances.entityType, filters.entityType) : undefined,
    foldedContains([sql`coalesce(nullif(${workflowHistoryLogs.actionTitle}, ''), ${workflowHistoryLogs.actionKey})`, workflowHistoryLogs.comment, recordNumber], filters.search),
  );
  const [count] = await orm.select({ n: sql<number>`count(*)::int` }).from(workflowHistoryLogs)
    .innerJoin(workflowInstances, eq(workflowHistoryLogs.instanceId, workflowInstances.id)).where(condition);
  const rows = await orm.select({ log: workflowHistoryLogs, instance: workflowInstances })
    .from(workflowHistoryLogs)
    .innerJoin(workflowInstances, eq(workflowHistoryLogs.instanceId, workflowInstances.id))
    .where(condition)
    .orderBy(desc(workflowHistoryLogs.createdAt), desc(workflowHistoryLogs.id))
    .limit(limit)
    .offset((page - 1) * limit);
  const data = await Promise.all(rows.map(async ({ log, instance }) => ({
    id: log.id,
    instanceId: instance.id,
    transitionId: log.transitionId,
    title: log.actionTitle || log.actionKey,
    description: log.comment || '',
    status: WorkflowTransitionExecutor.isNegativeTransition(log.actionKey, log.actionTitle ?? '') ? 'rejected' : 'approved',
    completedAt: log.createdAt,
    createdAt: log.createdAt,
    isOverdue: false,
    ...(await inboxEntityFields(instance)),
    delegationInfo: null,
  })));
  return { data, total: Number(count?.n ?? 0), page, limit };
}
