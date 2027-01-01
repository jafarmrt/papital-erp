/**
 * v12: the cost centres: their list, the tab «مرکز هزینه» of «گزارش‌های مدیریتی», and the centre of rows already in the books
 * (AGENTS.md §11). `authenticateToken` runs before this router in src/routes/accounting.routes.ts.
 */
import { Router } from 'express';
import type { Request } from 'express';
import type { z } from 'zod';
import { BUDGET_REPORT_PERMISSION, LEDGER_CHECK_PERMISSIONS } from '../../lib/permissions/reportPermissions.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import { requirePermission } from '../../middleware/authorize.js';
import { idempotency } from '../../middleware/idempotency.js';
import { validate } from '../../middleware/validate.js';
import { applyImportedCostCenters, assignCostCenter, importedCostCenters } from '../../services/accounting/costCenters/costCenterAssign.js';
import { costCenterReport, costCenterRows } from '../../services/accounting/costCenters/costCenterReport.js';
import { createCostCenter, listCostCenters, updateCostCenter } from '../../services/accounting/costCenters/costCenter.service.js';
import type { ValidatedQuery } from './accounting.schemas.js';
import {
  costCenterAssignSchema, costCenterCreateSchema, costCenterReportSchema, costCenterRowsSchema, costCenterUpdateSchema, importedCostCentersSchema,
} from './costCenters.schemas.js';

const router = Router();
const actorOf = (req: Request) => ({
  userId: req.user?.id, username: req.user?.username || 'system', userFullName: req.user?.fullName || '', ipAddress: req.ip || '',
});

// the names alone, for the forms of every user of the accounting pages and for the report
router.get('/accounting/cost-centers', requirePermission('accounting.coa', 'accounting.vouchers', 'accounting.treasury', 'accounting.reports', 'accounting.view', BUDGET_REPORT_PERMISSION), asyncHandler(async (_req, res) => {
  res.json({ centers: await listCostCenters() });
}));

router.post('/accounting/cost-centers', requirePermission('accounting.coa'), idempotency(), validate(costCenterCreateSchema), asyncHandler(async (req, res) => {
  res.status(201).json(await createCostCenter(req.body, actorOf(req)));
}));

router.get('/accounting/cost-centers/report/:year', requirePermission(BUDGET_REPORT_PERMISSION), validate(costCenterReportSchema), asyncHandler(async (req, res) => {
  res.json(await costCenterReport(Number(req.params.year), { includeDrafts: req.query.includeDrafts === 'true' }));
}));

// the voucher rows behind a figure, for a reader of the ledger
router.get('/accounting/cost-centers/rows', requirePermission(...LEDGER_CHECK_PERMISSIONS), validate(costCenterRowsSchema), asyncHandler(async (req, res) => {
  const query = req.query as unknown as ValidatedQuery<typeof costCenterRowsSchema>;
  res.json(await costCenterRows({
    year: Number(query?.year), month: query?.month ?? null, centerId: query?.centerId ?? null, accountId: query?.accountId ?? null,
    includeDrafts: query?.includeDrafts === 'true', page: query?.page ?? 1,
  }));
}));

router.post('/accounting/cost-centers/rows', requirePermission('accounting.vouchers'), idempotency(), validate(costCenterAssignSchema), asyncHandler(async (req, res) => {
  res.json(await assignCostCenter(req.body, actorOf(req)));
}));

// the centres of the old Excel files, which the import kept in the descriptions
router.get('/accounting/cost-centers/imported', requirePermission('accounting.vouchers'), asyncHandler(async (_req, res) => {
  res.json({ names: await importedCostCenters() });
}));

router.post('/accounting/cost-centers/imported', requirePermission('accounting.vouchers'), idempotency(), validate(importedCostCentersSchema), asyncHandler(async (req, res) => {
  const { choices } = req.body as z.infer<typeof importedCostCentersSchema>['body'];
  res.json(await applyImportedCostCenters(choices, actorOf(req)));
}));

router.put('/accounting/cost-centers/:id', requirePermission('accounting.coa'), idempotency(), validate(costCenterUpdateSchema), asyncHandler(async (req, res) => {
  res.json(await updateCostCenter(Number(req.params.id), req.body, actorOf(req)));
}));

export default router;
