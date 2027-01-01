import { Router } from 'express';
import { WorkflowEngineService } from '../services/workflow/workflowEngineService';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authorizePermission, userHasRoleOrPermission } from '../middleware/authorize.js';
import { WORKFLOW_ENTITY_READ_PERMISSIONS, WORKFLOW_WIDGET_PERMISSIONS } from '../lib/recordReadPermissions.js';
import { ForbiddenError, UnauthorizedError } from '../errors/customErrors.js';
import { logger } from '../middleware/logger.js';
import { validate, paramsIdSchema, numericIdString } from '../middleware/validate.js';
import { getErrorMessage } from '../utils.js';
import { z } from 'zod';
import { MY_TASK_FILTERS, MY_TASKS_MAX_LIMIT } from '../services/workflow/workflowTaskService.js';
import { workflowSummariesForReader } from '../services/workflow/workflowSummaryScope.js';
import { withUtcTimestamps } from '../services/workflow/workflowTimestamps.js';
import { isSystemAdminRole } from '../lib/permissions/permissionCatalog.js';
import { activateDefinitionSchema, canvasPositionsSchema, publishDraftSchema, revertVersionSchema, definitionFromTemplateSchema, definitionSwitchSchema, createDelegationSchema, delegationListSchema, executeTaskSchema, executeTransitionSchema, saveDefinitionSchema, terminateInstanceSchema } from './workflowRouteSchemas.js';
import { WORKFLOW_DELEGATE_PERMISSIONS, WORKFLOW_EXECUTE_PERMISSIONS, WORKFLOW_INBOX_PERMISSIONS, WORKFLOW_SWITCH_PERMISSION, WORKFLOW_TERMINATE_PERMISSION } from '../lib/permissions/workflowPermissions.js';
import { terminateWorkflowInstance } from '../services/workflow/workflowInstanceTerminate.js';

const entityParamSchema = z.object({
  params: z.object({
    entityType: z.string().min(1),
    entityId: z.string().min(1),
  })
});

const definitionVersionParamSchema = z.object({
  params: z.object({
    id: numericIdString,
    version: numericIdString,
  })
});

/** v9.0.41 (TD-448، ت۶): زبانه، صفحه و اندازه صفحه کارتابل؛ مقدار ناشناخته ۴۰۰ (پیش‌تر هر رشته‌ای پذیرفته می‌شد) */
const myTasksQuerySchema = z.object({
  query: z.object({
    status: z.enum(MY_TASK_FILTERS).default('pending'),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    // OBS-R2-70: at most MY_TASKS_MAX_LIMIT rows a page (400 above it)
    limit: z.coerce.number().int().min(1).max(MY_TASKS_MAX_LIMIT).default(50),
    // v11 6.3p (U6): the reader's pending task on one instance, for a task notice's link
    instanceId: z.coerce.number().int().positive().optional(),
    // full review, package 9: the inbox is filtered here, so its pages count what is shown
    entityType: z.string().trim().max(60).optional(),
    search: z.string().trim().max(200).optional(),
  }).passthrough(),
});

const router = Router();

// Protect all workflow routes
router.use(authenticateToken);
// TD-468 (یافته B14-26): زمان‌های سرور در هر پاسخ گردش کار با Z (AGENTS §1.10)
router.use((_req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body: unknown) => json(withUtcTimestamps(body));
  next();
});

// v9.0.42 (TD-449، ت۷ الف): «نمای نمونه‌ها» (`GET /workflow/inbox`) حذف شد؛ کارتابل فقط نمای کارها (`/tasks/my-tasks`) را دارد

/**
 * GET /api/workflow/tasks/my-tasks
 * Get task inbox for current user (workflow_tasks model with delegation support)
 */
router.get('/tasks/my-tasks', authorizePermission(...WORKFLOW_INBOX_PERMISSIONS), validate(myTasksQuerySchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const userId = req.user?.id;
  if (!userId) {
    throw new UnauthorizedError('کاربر معتبر نیست');
  }
  const query = req.query as unknown as z.infer<typeof myTasksQuerySchema>['query'];
  const result = await WorkflowEngineService.getMyTasks({
    userId,
    userRole: req.user?.role || '',
    status: query.status,
    page: query.page,
    limit: query.limit,
    instanceId: query.instanceId,
    entityType: query.entityType,
    search: query.search,
  });
  res.json({ ...result, data: await workflowSummariesForReader<object>(req.user, result.data) });
}));

/**
 * GET /api/workflow/tasks/stats
 * Get summary stats for user's tasks
 */
router.get('/tasks/stats', authorizePermission(...WORKFLOW_INBOX_PERMISSIONS), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.user?.id;
    const userRole = req.user?.role || '';

    if (!userId) {
      throw new UnauthorizedError('کاربر معتبر نیست');
    }

    const stats = await WorkflowEngineService.getTaskStats({
      userId,
      userRole
    });

    res.json(stats);
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route /tasks/stats] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * POST /api/workflow/tasks/:taskId/execute
 * Execute a workflow task directly by task ID
 */
router.post('/tasks/:taskId/execute', authorizePermission(...WORKFLOW_EXECUTE_PERMISSIONS), validate(executeTaskSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const taskId = Number(req.params.taskId);
    const { comment, snapshotData, action, transitionId } = req.body;
    const userId = req.user?.id;
    const userName = req.user?.full_name || req.user?.username || '';
    const userRole = req.user?.role || '';
    const userPermissions = req.user?.permissions || [];

    if (!userId) {
      throw new UnauthorizedError('کاربر معتبر نیست');
    }

    const result = await WorkflowEngineService.executeTaskById({
      taskId,
      userId,
      userName,
      userRole,
      userPermissions,
      action: action === 'reject' ? 'reject' : 'approve',
      transitionId: Number(transitionId) > 0 ? Number(transitionId) : undefined,
      comment: comment ?? undefined,
      snapshotData: snapshotData ?? undefined
    });

    // v8.0.91 (TD-371): امضایی که حدنصاب را کامل نکرده کار را باز می‌گذارد و پیام شمار امضاها را برمی‌گرداند
    const pendingSignature = 'task' in result && result.task.status === 'pending';
    const alreadyDecided = 'idempotent' in result && result.idempotent;
    const message = (pendingSignature || alreadyDecided) && 'message' in result && result.message ? result.message : 'کار انجام شد.';
    res.json({ success: true, message, data: result });
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route /tasks/:taskId/execute] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * GET /api/workflow/instance/:entityType/:entityId
 * Get active workflow instance, current state, available actions, and history
 */
router.get('/instance/:entityType/:entityId', authorizePermission(...WORKFLOW_WIDGET_PERMISSIONS), validate(entityParamSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const entityType = String(req.params.entityType);
    const entityId = String(req.params.entityId);
    const userId = req.user?.id;
    const userRole = req.user?.role;
    const userPermissions = req.user?.permissions || [];
    // v9.0.38 (TD-458، ت۹ الف): داده موجودیت فقط برای دارنده مجوز خواندن همان موجودیت (پیش‌تر workflow.view بس بود و
    // بیننده بی مجوز حسابداری شماره، وضعیت و جمع سند حسابداری و تاریخچه آن را می‌دید)
    const entityRead = WORKFLOW_ENTITY_READ_PERMISSIONS[String(entityType)];
    if (entityRead && !(await userHasRoleOrPermission(req.user, ...entityRead))) {
      throw new ForbiddenError('برای دیدن گردش کار این مورد، مجوز دیدن خود آن را لازم دارید.');
    }

    const instanceData = await WorkflowEngineService.getInstanceByEntity(
      entityType,
      entityId,
      userId,
      userRole,
      userPermissions
    );

    if (instanceData && 'entityContext' in instanceData && instanceData.entityContext) {
      const [entityContext] = await workflowSummariesForReader(req.user, [instanceData.entityContext]);
      return res.json({ ...instanceData, entityContext });
    }

    // v10.0.65 (TD-1142): بی نمونه، `startable` می‌گوید آغاز گردش کار ممکن است (تعریف فعالی برای این نوع موجودیت هست)
    res.json(instanceData || { instance: null });
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route /instance] Error: ${errMsg}`);
    throw err;
  }
}));

// v10.1.11 (TD-1263, OWN-04, decision ت۷): `POST /workflow/start` is removed; a workflow starts only on the server, in the
// create transaction of its record (TD-446)

/**
 * POST /api/workflow/transition
 * Execute a workflow transition
 */
router.post('/transition', authorizePermission(...WORKFLOW_EXECUTE_PERMISSIONS), validate(executeTransitionSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const { instanceId, transitionId, comment, snapshotData } = req.body as z.infer<typeof executeTransitionSchema>['body'];

    const updatedInstance = await WorkflowEngineService.executeTransition({
      instanceId,
      transitionId,
      userId: req.user?.id,
      userName: req.user?.full_name || req.user?.username,
      userRole: req.user?.role,
      userPermissions: req.user?.permissions || [],
      comment: comment ?? undefined,
      snapshotData: snapshotData ?? undefined
    });

    res.json({ success: true, data: updatedInstance });
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route /transition] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * GET /api/workflow/definitions
 * Get list of all workflow definitions for Visual Canvas Designer
 */
router.get('/definitions', authorizePermission('workflow.manage', 'workflow.admin'), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const definitions = await WorkflowEngineService.getWorkflowDefinitions();
    res.json(definitions);
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route /definitions] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * GET /api/workflow/definitions/:id
 * Get single workflow definition detail with states & transitions
 */
router.get('/definitions/:id', authorizePermission('workflow.manage', 'workflow.admin'), validate(paramsIdSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const detail = await WorkflowEngineService.getWorkflowDefinitionDetail(id);
    res.json(detail);
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route /definitions/:id] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * GET /api/workflow/definitions/:id/versions
 * Get version history for a workflow definition
 */
router.get('/definitions/:id/versions', authorizePermission('workflow.manage', 'workflow.admin'), validate(paramsIdSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const versions = await WorkflowEngineService.getDefinitionVersions(id);
    res.json(versions);
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route /definitions/:id/versions] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * GET /api/workflow/definitions/:id/versions/:version
 * Get specific version detail for a workflow definition
 */
router.get('/definitions/:id/versions/:version', authorizePermission('workflow.manage', 'workflow.admin'), validate(definitionVersionParamSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const versionNumber = Number(req.params.version);
    const versionDetail = await WorkflowEngineService.getDefinitionVersionDetail(id, versionNumber);
    res.json(versionDetail);
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route /definitions/:id/versions/:version] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * v10.1.21 (TD-1270, D-06 part D): a definition's unpublished draft and what it changes against the published version.
 */
router.get('/definitions/:id/draft', authorizePermission('workflow.manage', 'workflow.admin'), validate(paramsIdSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.json(await WorkflowEngineService.getDraftState(Number(req.params.id)));
}));

/**
 * v10.1.21 (TD-1270, decisions ت۴ / ت۱۰): publishing the draft and reverting to an earlier version change what new records
 * run, so they need `workflow.admin` like turning a workflow on; designing a draft stays `workflow.manage`.
 */
router.post('/definitions/:id/publish', authorizePermission(WORKFLOW_SWITCH_PERMISSION), validate(publishDraftSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const { draftVersion } = req.body as z.infer<typeof publishDraftSchema>['body'];
  const result = await WorkflowEngineService.publishDraft({ id: Number(req.params.id), draftVersion, userId: req.user?.id, req });
  res.json({ success: true, data: result });
}));

router.post('/definitions/:id/revert', authorizePermission(WORKFLOW_SWITCH_PERMISSION), validate(revertVersionSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const { version } = req.body as z.infer<typeof revertVersionSchema>['body'];
  const result = await WorkflowEngineService.revertToVersion({ id: Number(req.params.id), version, userId: req.user?.id, req });
  res.json({ success: true, data: result });
}));

/**
 * POST /api/workflow/definitions
 * Save or update workflow definition (Visual Designer)
 */
router.post('/definitions', authorizePermission('workflow.manage', 'workflow.admin'), validate(saveDefinitionSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const payload = req.body as z.infer<typeof saveDefinitionSchema>['body'];
    const saved = await WorkflowEngineService.saveWorkflowDefinition({ ...payload, userId: req.user?.id }, req);
    res.json({ success: true, data: saved });
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route POST /definitions] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * v10.1.11 (TD-1263, D-06 part B): «ساخت از الگو» makes an inactive definition from a ready-made template; designing is
 * `workflow.manage`, turning it on stays `workflow.admin`.
 */
router.post('/definitions/from-template', authorizePermission('workflow.manage', 'workflow.admin'), validate(definitionFromTemplateSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const { templateId } = req.body as z.infer<typeof definitionFromTemplateSchema>['body'];
  const saved = await WorkflowEngineService.makeDefinitionFromTemplate({ templateId, userId: req.user?.id, req });
  res.status(201).json({ success: true, data: saved });
}));

/**
 * v10.1.7 (TD-1229, D-06 part A, decision ت۴): turning a definition on or off and archiving it need `workflow.admin`;
 * `workflow.manage` designs but does not switch. Activating a definition whose record type has another active one is
 * 409 WF_ACTIVE_DEFINITION_EXISTS until the page resends it with `replaceActive` after the user's confirmation.
 */
router.post('/definitions/:id/activate', authorizePermission(WORKFLOW_SWITCH_PERMISSION), validate(activateDefinitionSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const { replaceActive } = req.body as z.infer<typeof activateDefinitionSchema>['body'];
  const result = await WorkflowEngineService.setDefinitionActive({ id: Number(req.params.id), active: true, replaceActive, req });
  res.json({ success: true, data: result });
}));

router.post('/definitions/:id/deactivate', authorizePermission(WORKFLOW_SWITCH_PERMISSION), validate(definitionSwitchSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const result = await WorkflowEngineService.setDefinitionActive({ id: Number(req.params.id), active: false, req });
  res.json({ success: true, data: result });
}));

router.post('/definitions/:id/archive', authorizePermission(WORKFLOW_SWITCH_PERMISSION), validate(definitionSwitchSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const result = await WorkflowEngineService.setDefinitionArchived({ id: Number(req.params.id), archived: true, req });
  res.json({ success: true, data: result });
}));

router.post('/definitions/:id/restore', authorizePermission(WORKFLOW_SWITCH_PERMISSION), validate(definitionSwitchSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const result = await WorkflowEngineService.setDefinitionArchived({ id: Number(req.params.id), archived: false, req });
  res.json({ success: true, data: result });
}));

/**
 * POST /api/workflow/instances/:id/terminate
 * v10.1.16 (D-06 part C, TD-1265): the system admin closes a running record that cannot move on, with a required reason;
 * only record types whose work goes on without the workflow (`workflowTerminateRefusal`), else 409.
 */
router.post('/instances/:id/terminate', authorizePermission(WORKFLOW_TERMINATE_PERMISSION), validate(terminateInstanceSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const { reason } = req.body as z.infer<typeof terminateInstanceSchema>['body'];
  const result = await terminateWorkflowInstance({
    instanceId: Number(req.params.id),
    reason,
    userId: req.user?.id ?? null,
    userName: req.user?.full_name || req.user?.username || null,
    req,
  });
  res.json({ success: true, message: 'فرایند گردش کار بسته شد.', data: result });
}));

/**
 * POST /api/workflow/positions
 * Quick update canvas node positions from drag
 */
router.post('/positions', authorizePermission('workflow.manage', 'workflow.admin'), validate(canvasPositionsSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const { definitionId, positions } = req.body as z.infer<typeof canvasPositionsSchema>['body'];
    const result = await WorkflowEngineService.updateCanvasPositions(definitionId, positions, req);
    res.json(result);
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route POST /positions] Error: ${errMsg}`);
    throw err;
  }
}));

// v9.0.46 (TD-453، ت۸ الف): «همگام‌سازی الگوهای پیش‌فرض» (`POST /definitions/seed-default`) حذف شد؛ seed فقط تعریفِ
// نبود را و فقط هنگام راه‌اندازی می‌سازد

/**
 * GET /api/workflow/analytics/sla
 * SLA analytics and bottleneck reports
 */
router.get('/analytics/sla', authorizePermission('workflow.manage', 'workflow.admin'), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const report = await WorkflowEngineService.getSlaAnalytics();
    res.json(report);
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route /analytics/sla] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * GET /api/workflow/delegations
 * Get workflow delegations for current user or all (if admin)
 */
router.get('/delegations', authorizePermission('workflow.view', ...WORKFLOW_DELEGATE_PERMISSIONS), validate(delegationListSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.user?.id || 0;
    const userRole = req.user?.role || 'user';
    const mineOnly = req.query.mine === '1';
    const delegations = await WorkflowEngineService.getDelegations({ userId, userRole, mineOnly });
    res.json({ success: true, data: delegations });
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route GET /delegations] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * GET /api/workflow/delegation-scopes
 * v10.1.16 (D-06 part C, OBS-R2-73): the scopes the delegation form offers (workflows not archived, code and title), so
 * the inbox's «تفویض کارهایم» works without the design keys of `/workflow/definitions`
 */
router.get('/delegation-scopes', authorizePermission(...WORKFLOW_DELEGATE_PERMISSIONS), asyncHandler(async (_req: AuthenticatedRequest, res) => {
  res.json({ success: true, data: await WorkflowEngineService.listDelegationScopes() });
}));

/**
 * POST /api/workflow/delegations
 * Create a new workflow delegation; v10.1.12 (OBS-R2-66): an overlapping one of the same delegator is 409 WF_DELEGATION_OVERLAP
 */
router.post('/delegations', authorizePermission(...WORKFLOW_DELEGATE_PERMISSIONS), validate(createDelegationSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.user?.id || 0;
    const userName = req.user?.full_name || req.user?.username || 'کاربر';
    const userRole = req.user?.role || 'user';

    const { fromUserId, toUserId, scope, startDate, endDate, reason } = req.body as z.infer<typeof createDelegationSchema>['body'];

    const targetFromUserId = (isSystemAdminRole(userRole) && fromUserId) ? fromUserId : userId;
    const targetToUserId = toUserId;

    const created = await WorkflowEngineService.createDelegation({
      fromUserId: targetFromUserId,
      toUserId: targetToUserId,
      scope,
      startDate,
      endDate,
      reason,
      createdByUserId: userId,
      createdByName: userName
    });

    res.json({ success: true, message: 'تفویض اختیار ثبت شد.', data: created });
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route POST /delegations] Error: ${errMsg}`);
    throw err;
  }
}));

/**
 * POST /api/workflow/delegations/:id/revoke
 * Revoke an active delegation
 */
router.post('/delegations/:id/revoke', authorizePermission(...WORKFLOW_DELEGATE_PERMISSIONS), validate(paramsIdSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const userId = req.user?.id || 0;
    const userRole = req.user?.role || 'user';
    const userName = req.user?.full_name || req.user?.username || 'کاربر';

    const result = await WorkflowEngineService.revokeDelegation({
      id,
      userId,
      userRole,
      userName
    });

    res.json(result);
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    logger.error(`[Workflow Route POST /delegations/:id/revoke] Error: ${errMsg}`);
    throw err;
  }
}));

export default router;
