import { and, asc, eq, or, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { workflowDefinitions, workflowStates, workflowTransitions } from '../../db/schema.js';
import type { HealthCheckTestResult } from '../../types.js';
import { publishedVersionOf, recordDefinitionVersion } from './workflowSnapshot.js';
import { isUnguardedAction, liveActionStableKey, mergeWorkflowActionRows, publishedWorkflowActions } from '../accounting/publishedWorkflowActions.js';
import { SYSTEM_ADMIN_ROLE } from '../../lib/permissions/permissionCatalog.js';
import type { SeedGuardUpgrade, SeedStepGuard } from './seedGuardUpgrade.js';
// an older install keeps the titles as the seed of its day wrote them («تایید»)
import { approvalSpelling } from '../../lib/text/approvalSpelling.js';

/**
 * v9.0.35 (TD-445، یافته B14-03، تصمیم مالک محصول ت۲ «فقط مجوز»): گام‌های گردش‌کار پیش‌فرض اسناد با مجوز بسته می‌شوند،
 * نه با کد نقش (مدل مجوز بسته ۲): بررسی انبار و رد آن `warehouse.out`، بررسی مالی و رد آن `accounting.vouchers`،
 * تأیید مستقیم `workflow.admin`؛ ارسال به انبار و بازگشایی برای همه (از v10.0.120 نگهبان دارند، پایین‌تر). پیش‌تر هر سه گام بی نقش و بی مجوز بود و فروشنده
 * پیش‌فاکتور خودش را از هر سه گام می‌گذراند و قطعی می‌کرد.
 */
export const DOC_APPROVAL_WORKFLOW_CODE = 'DOC_APPROVAL_WORKFLOW';

interface StepGuard { from: string; to: string; actionKey: string; title: string; requiredRole: string; requiredPermission: string }

/**
 * نگهبان گام‌ها در seed از v9.0.35 تا v10.0.119 (from، to و کلید اقدام همان seed پیشین است): ارسال به انبار و بازگشایی
 * برای همه
 */
const DOC_APPROVAL_GUARDS_V9035: ReadonlyArray<StepGuard> = [
  { from: 'draft', to: 'warehouse_review', actionKey: 'submit_to_warehouse', title: 'ارسال به انبار جهت تأیید اقلام', requiredRole: '', requiredPermission: '' },
  { from: 'warehouse_review', to: 'accounting_review', actionKey: 'approve_warehouse', title: 'تأیید انبارداری و تحویل کالا', requiredRole: '', requiredPermission: 'warehouse.out' },
  { from: 'accounting_review', to: 'approved', actionKey: 'approve_accounting', title: 'تأیید نهایی واحد مالی و صدور سند', requiredRole: '', requiredPermission: 'accounting.vouchers' },
  { from: 'warehouse_review', to: 'rejected', actionKey: 'reject', title: 'رد پیش‌فاکتور توسط انبار', requiredRole: '', requiredPermission: 'warehouse.out' },
  { from: 'accounting_review', to: 'rejected', actionKey: 'reject', title: 'رد پیش‌فاکتور توسط مالی', requiredRole: '', requiredPermission: 'accounting.vouchers' },
  { from: 'rejected', to: 'draft', actionKey: 'reopen', title: 'بازگشایی مجدد جهت اصلاح', requiredRole: '', requiredPermission: '' },
  { from: 'draft', to: 'approved', actionKey: 'direct_approve', title: 'تأیید مستقیم مدیریتی', requiredRole: '', requiredPermission: 'workflow.admin' },
];

/**
 * v10.0.120 (TD-1220، یافته B-01 آزمون راهنما، ت۳): نگهبان گام‌ها در seed تازه. «ارسال به انبار» `documents.create` (همان
 * مجوز ثبت پیش‌نویس و پیش‌فاکتور فروش) و «فقط آغازکننده اجرا کند» می‌خواهد، پس فروشنده فقط پیش‌فاکتور خودش را می‌فرستد و
 * خریدار با documents.create سند خرید، پیش‌فاکتور دیگری را نمی‌فرستد؛ «بازگشایی» `documents.edit`. پیش‌تر هر دو برای
 * همه باز بودند.
 */
export const DOC_APPROVAL_STEP_GUARDS: ReadonlyArray<SeedStepGuard> = DOC_APPROVAL_GUARDS_V9035.map(g => {
  if (g.actionKey === 'submit_to_warehouse') return { ...g, requiredPermission: 'documents.create', isInitiatorOnly: true };
  if (g.actionKey === 'reopen') return { ...g, requiredPermission: 'documents.edit' };
  return { ...g };
});

export const DOC_APPROVAL_SUBMIT_GUARD_UPGRADE: SeedGuardUpgrade = {
  code: DOC_APPROVAL_WORKFLOW_CODE,
  stateKeys: ['accounting_review', 'approved', 'draft', 'rejected', 'warehouse_review'],
  legacy: DOC_APPROVAL_GUARDS_V9035,
  next: DOC_APPROVAL_STEP_GUARDS,
  versionDescription: 'ارسال به انبار با «ثبت سند فروش» و فقط برای سازنده سند؛ بازگشایی با «ویرایش سند»',
};

/** نگهبان گام‌ها در seed پیش از v9.0.35؛ فقط تعریفی که دقیقاً همین است (دست‌نخورده) خودکار به‌روز می‌شود */
const LEGACY_DOC_APPROVAL_GUARDS: ReadonlyArray<StepGuard> = DOC_APPROVAL_GUARDS_V9035.map(g => ({
  ...g,
  requiredRole: g.actionKey === 'direct_approve' ? SYSTEM_ADMIN_ROLE : '',
  requiredPermission: g.actionKey === 'direct_approve' ? 'workflow.approve' : '',
}));

const LEGACY_STATE_KEYS = ['accounting_review', 'approved', 'draft', 'rejected', 'warehouse_review'];

const guardKey = (g: Pick<StepGuard, 'from' | 'to' | 'actionKey'>) => `${g.from}>${g.to}>${g.actionKey}`;

/**
 * تعریف `DOC_APPROVAL_WORKFLOW` نصب موجود را، فقط اگر از seed پیشین دست نخورده باشد، به نگهبان‌های تازه می‌برد: همان
 * ردیف‌های گام و اقدام (شناسه‌ها عوض نمی‌شوند) و یک نسخه تازه تعریف برای فرایندهای بعدی؛ فرایندهای در جریان با تصویر خود
 * ادامه می‌دهند (قاعده v7.0.87) و اقدام دامنه‌شان را ت۳ می‌سنجد. تعریف ویرایش‌شده دست نمی‌خورد و اگر گام تأیید بی نگهبان
 * داشته باشد در بررسی سلامت فهرست می‌شود. خروجی: به‌روز شد یا نه.
 */
export async function upgradeLegacyDocApprovalGuards(): Promise<boolean> {
  return orm.transaction(async (tx) => {
    const [def] = await tx.select().from(workflowDefinitions)
      .where(eq(workflowDefinitions.code, DOC_APPROVAL_WORKFLOW_CODE)).for('update');
    if (!def) return false;
    // v10.1.21 (TD-1270): a definition with an unpublished draft is an edited one; the upgrade publishes, so it waits
    if (Number(def.version) !== publishedVersionOf(def)) return false;
    const states = await tx.select({ id: workflowStates.id, stateKey: workflowStates.stateKey })
      .from(workflowStates).where(eq(workflowStates.workflowDefinitionId, def.id));
    const keyOf = new Map(states.map(s => [s.id, s.stateKey]));
    if (states.map(s => s.stateKey).sort().join(',') !== LEGACY_STATE_KEYS.join(',')) return false;
    const transitions = await tx.select().from(workflowTransitions)
      .where(eq(workflowTransitions.workflowDefinitionId, def.id)).orderBy(asc(workflowTransitions.id));
    if (transitions.length !== LEGACY_DOC_APPROVAL_GUARDS.length) return false;

    const legacyByKey = new Map(LEGACY_DOC_APPROVAL_GUARDS.map(g => [guardKey(g), g]));
    const seen = new Set<string>();
    for (const t of transitions) {
      const key = guardKey({ from: keyOf.get(t.fromStateId) ?? '', to: keyOf.get(t.toStateId) ?? '', actionKey: t.actionKey });
      const legacy = legacyByKey.get(key);
      const rules = Array.isArray(t.ruleConditionsJson) ? t.ruleConditionsJson : [];
      const untouched = legacy && !seen.has(key)
        && approvalSpelling(t.title ?? '') === legacy.title && (t.requiredRole ?? '') === legacy.requiredRole && (t.requiredPermission ?? '') === legacy.requiredPermission
        && (t.approvalRuleType ?? 'SINGLE') === 'SINGLE' && rules.length === 0 && !(t.autoActionKey ?? '')
        && Number(t.isInitiatorExcluded ?? 0) === 0 && Number(t.isInitiatorOnly ?? 0) === 0;
      if (!untouched) return false;
      seen.add(key);
    }

    // به نگهبان‌های v9.0.35؛ گام بعدی راه‌اندازی (DOC_APPROVAL_SUBMIT_GUARD_UPGRADE) آن را به نگهبان‌های امروز می‌برد
    const guardByKey = new Map(DOC_APPROVAL_GUARDS_V9035.map(g => [guardKey(g), g]));
    for (const t of transitions) {
      const guard = guardByKey.get(guardKey({ from: keyOf.get(t.fromStateId) ?? '', to: keyOf.get(t.toStateId) ?? '', actionKey: t.actionKey }));
      if (!guard) return false;
      await tx.update(workflowTransitions)
        .set({ requiredRole: guard.requiredRole, requiredPermission: guard.requiredPermission })
        .where(eq(workflowTransitions.id, t.id));
    }
    await recordDefinitionVersion(tx, def.id, {
      title: def.title,
      description: 'مجوز گام‌های بررسی انبار، بررسی مالی و تأیید مستقیم',
      status: 'published',
    });
    return true;
  });
}

export interface UnguardedDocumentApprovalRow {
  definitionId: number;
  code: string;
  title: string;
  transitionId: number;
  transitionTitle: string;
}

/**
 * اقدام‌های تعریف فعال اسناد که سند را قطعی می‌کنند (گام مقصد `approved` یا اقدام خودکار `POST_INVOICE`) و نه نقش دارند
 * نه مجوز؛ چنین گامی برای هر دارنده `workflow.approve` باز است و فقط مجوز موجودیت (ت۳) جلوی آن است
 */
export async function findUnguardedDocumentApprovals(db: DbExecutor = orm): Promise<UnguardedDocumentApprovalRow[]> {
  const rows = await db.select({
    definitionId: workflowDefinitions.id,
    code: workflowDefinitions.code,
    title: workflowDefinitions.title,
    transitionId: workflowTransitions.id,
    transitionTitle: workflowTransitions.title,
    stableKey: liveActionStableKey,
  })
    .from(workflowTransitions)
    .innerJoin(workflowDefinitions, eq(workflowDefinitions.id, workflowTransitions.workflowDefinitionId))
    .innerJoin(workflowStates, eq(workflowStates.id, workflowTransitions.toStateId))
    .where(and(
      eq(workflowDefinitions.entityType, 'document'),
      eq(workflowDefinitions.isActive, 1),
      or(eq(workflowStates.stateKey, 'approved'), eq(workflowTransitions.autoActionKey, 'POST_INVOICE')),
      sql`btrim(coalesce(${workflowTransitions.requiredRole}, '')) = ''`,
      sql`btrim(coalesce(${workflowTransitions.requiredPermission}, '')) = ''`,
    ))
    .orderBy(asc(workflowDefinitions.id), asc(workflowTransitions.id));
  // v10.1.21 (TD-1270): the published version runs new records while the step tables hold a draft
  const published = (await publishedWorkflowActions(db, 'document'))
    .filter(a => isUnguardedAction(a) && (a.toStateKey === 'approved' || a.autoActionKey === 'POST_INVOICE'))
    .map(a => ({ definitionId: a.definitionId, code: a.code, title: a.title, transitionId: a.transitionId, transitionTitle: a.transitionTitle, stableKey: a.stableKey }));
  return mergeWorkflowActionRows(rows.map(r => ({ ...r, title: r.title ?? '', transitionTitle: r.transitionTitle ?? '' })), published);
}

export function buildUnguardedDocumentApprovalHealthTest(rows: UnguardedDocumentApprovalRow[]): HealthCheckTestResult {
  const definitionCount = new Set(rows.map(r => r.definitionId)).size;
  return {
    id: 'workflow_unguarded_document_approval',
    category: 'system',
    title: 'گام تأیید بی‌مجوز در گردش کار اسناد',
    description: 'هر اقدامی که در گردش کار فعال اسناد سند را قطعی می‌کند باید نقش یا مجوز داشته باشد؛ گردش کار پیش‌فرض دست‌نخورده خودکار به‌روز می‌شود و گردش کار ویرایش‌شده فقط این‌جا فهرست می‌شود',
    status: rows.length > 0 ? 'warning' : 'healthy',
    scoreImpact: -Math.min(5, rows.length),
    count: rows.length,
    message: rows.length > 0
      ? `${rows.length} اقدام در ${definitionCount} گردش کار اسناد بی نقش و بی مجوز سند را قطعی می‌کند؛ در طراح گردش کار برای این اقدام‌ها مجوز بگذارید.`
      : 'همه اقدام‌هایی که در گردش کار اسناد سند را قطعی می‌کنند نقش یا مجوز دارند.',
    items: rows.map(r => ({
      id: r.transitionId,
      code: r.code,
      title: r.title,
      subtitle: `اقدام: ${r.transitionTitle}`,
      details: 'این اقدام نه نقش دارد نه مجوز؛ برای آن مجوز تعیین کنید.',
    })),
    metrics: { unguardedTransitions: rows.length, definitions: definitionCount },
  };
}
