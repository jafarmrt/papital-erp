import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticateToken } from '../middleware/auth.js';
import { can, requirePermission } from '../middleware/authorize.js';
import { numericIdString, storageDateParam, validate } from '../middleware/validate.js';
import { businessTodayIsoDate } from '../lib/businessClock.js';
import { INVENTORY_VALUE_PERMISSION, LEDGER_CHECK_PERMISSIONS, PRODUCTION_COST_PERMISSION, PROJECT_PROFIT_PERMISSION } from '../lib/permissions/reportPermissions.js';
import {
  INVENTORY_IDLE_DAYS, INVENTORY_VALUE_DEFAULT_LIMIT, INVENTORY_VALUE_MAX_LIMIT, INVENTORY_VALUE_SORTS, type InventoryIdleDays,
} from '../lib/reports/inventoryValueReport.js';
import { LEDGER_CHECK_VOIDED_LIMIT } from '../lib/reports/ledgerCheck.js';
import {
  PROJECT_PROFIT_DEFAULT_LIMIT, PROJECT_PROFIT_MAX_LIMIT, PROJECT_PROFIT_SEARCH_MAX, PROJECT_PROFIT_SORTS, PROJECT_PROFIT_STATES,
} from '../lib/reports/projectProfitReport.js';
import { presetRange } from '../lib/reports/reportPeriods.js';
import { inventoryValueReport } from '../services/managementView/inventoryValueReport.service.js';
import { productionCostReport } from '../services/managementView/productionCostReport.service.js';
import { projectProfit, projectProfitReport } from '../services/managementView/projectProfitReport.service.js';

/**
 * v12: the tabs of «گزارش‌های مدیریتی» that join several packages (package 19 of `PACKAGE_MAP.txt`); those of the documents and
 * the ledger alone are in `reports.routes.ts`. «ارزش انبار» has its own key `reports.inventory_value`, and gives the ledger's
 * line only to a reader of the ledger reports. «سود پروژه‌ها» and the card of a project's page have `reports.project_profit`.
 * «هزینهٔ تولید» is of the ledger too, and has the key of the accounting reports.
 */
const router = Router();
router.use(authenticateToken);

const pageNumber = z.string().regex(/^[1-9]\d{0,5}$/, 'شماره صفحه عدد صحیح مثبت است');

const inventoryValueQuerySchema = z.object({
  query: z.object({
    asOf: storageDateParam,
    warehouse: z.string().max(100).optional(),
    category: z.string().max(200).optional(),
    idle: z.enum(INVENTORY_IDLE_DAYS.map(String) as [string, ...string[]]).optional(),
    sort: z.enum(INVENTORY_VALUE_SORTS).optional(),
    page: pageNumber.optional(),
    limit: pageNumber.optional(),
    export: z.enum(['true', 'false']).optional(),
  }).strict(),
});

type InventoryValueQuery = z.infer<typeof inventoryValueQuerySchema>['query'];

router.get('/reports/inventory-value', requirePermission(INVENTORY_VALUE_PERMISSION), validate(inventoryValueQuerySchema), asyncHandler(async (req, res) => {
  const query = req.query as unknown as InventoryValueQuery;
  const exportAll = query.export === 'true';
  res.json(await inventoryValueReport({
    asOf: query.asOf ?? await businessTodayIsoDate(),
    warehouse: query.warehouse || null,
    category: query.category || null,
    idle: query.idle ? Number(query.idle) as InventoryIdleDays : null,
    sort: query.sort ?? 'value',
    page: Number(query.page ?? 1),
    limit: exportAll ? null : Math.min(Number(query.limit ?? INVENTORY_VALUE_DEFAULT_LIMIT), INVENTORY_VALUE_MAX_LIMIT),
  }, {
    ledger: await can(req.user, ...LEDGER_CHECK_PERMISSIONS),
    voidedLimit: exportAll ? Number.MAX_SAFE_INTEGER : LEDGER_CHECK_VOIDED_LIMIT,
  }));
}));

const projectProfitQuerySchema = z.object({
  query: z.object({
    search: z.string().max(PROJECT_PROFIT_SEARCH_MAX).optional(),
    state: z.enum(PROJECT_PROFIT_STATES).optional(),
    sort: z.enum(PROJECT_PROFIT_SORTS).optional(),
    page: pageNumber.optional(),
    limit: pageNumber.optional(),
    export: z.enum(['true', 'false']).optional(),
  }).strict(),
});

type ProjectProfitQuery = z.infer<typeof projectProfitQuerySchema>['query'];

router.get('/reports/project-profit', requirePermission(PROJECT_PROFIT_PERMISSION), validate(projectProfitQuerySchema), asyncHandler(async (req, res) => {
  const query = req.query as unknown as ProjectProfitQuery;
  res.json(await projectProfitReport({
    search: query.search ?? '',
    state: query.state ?? null,
    sort: query.sort ?? 'newest',
    page: Number(query.page ?? 1),
    limit: query.export === 'true' ? null : Math.min(Number(query.limit ?? PROJECT_PROFIT_DEFAULT_LIMIT), PROJECT_PROFIT_MAX_LIMIT),
  }));
}));

const projectProfitOfSchema = z.object({ params: z.object({ id: numericIdString }) });

router.get('/reports/project-profit/:id', requirePermission(PROJECT_PROFIT_PERMISSION), validate(projectProfitOfSchema), asyncHandler(async (req, res) => {
  res.json(await projectProfit(Number(req.params.id)));
}));

const productionCostQuerySchema = z.object({
  query: z.object({ from: storageDateParam, to: storageDateParam, includeDrafts: z.enum(['true', 'false']).optional() }).strict(),
});

type ProductionCostQuery = z.infer<typeof productionCostQuerySchema>['query'];

router.get('/reports/production-cost', requirePermission(PRODUCTION_COST_PERMISSION), validate(productionCostQuerySchema), asyncHandler(async (req, res) => {
  const query = req.query as unknown as ProductionCostQuery;
  const today = await businessTodayIsoDate();
  res.json(await productionCostReport({
    from: query.from ?? presetRange('this_year', today)?.from ?? today,
    to: query.to ?? today,
    includeDrafts: query.includeDrafts === 'true',
  }));
}));

export default router;
