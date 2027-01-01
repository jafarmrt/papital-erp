/**
 * v12: the monthly budget of a year beside the actual figures, the tab «بودجه» of «گزارش‌های مدیریتی» (AGENTS.md §11).
 * `authenticateToken` runs before this router in src/routes/accounting.routes.ts.
 */
import { Router } from 'express';
import type { z } from 'zod';
import { BUDGET_REPORT_PERMISSION, BUDGET_WRITE_PERMISSION } from '../../lib/permissions/reportPermissions.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import { requirePermission } from '../../middleware/authorize.js';
import { idempotency } from '../../middleware/idempotency.js';
import { validate } from '../../middleware/validate.js';
import { budgetPast, budgetReport, saveBudget } from '../../services/accounting/budget/budget.service.js';
import { budgetReportSchema, budgetSaveSchema } from './budget.schemas.js';

const router = Router();

// what «پر کردن از میانگین ماه‌های گذشته» reads; before `/:year`, which would take «past» for a year
router.get('/accounting/budget/past', requirePermission(BUDGET_WRITE_PERMISSION), asyncHandler(async (_req, res) => {
  res.json(await budgetPast());
}));

router.get('/accounting/budget/:year', requirePermission(BUDGET_REPORT_PERMISSION), validate(budgetReportSchema), asyncHandler(async (req, res) => {
  res.json(await budgetReport(Number(req.params.year), { includeDrafts: req.query.includeDrafts === 'true' }));
}));

router.put('/accounting/budget/:year', requirePermission(BUDGET_WRITE_PERMISSION), idempotency(), validate(budgetSaveSchema), asyncHandler(async (req, res) => {
  const body = req.body as z.infer<typeof budgetSaveSchema>['body'];
  res.json(await saveBudget(Number(req.params.year), body, {
    userId: req.user?.id, username: req.user?.username || 'system', userFullName: req.user?.fullName || '', ipAddress: req.ip || '',
  }));
}));

export default router;
