import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticateToken } from '../middleware/auth.js';
import { can, requirePermission } from '../middleware/authorize.js';
import { storageDateParam, validate } from '../middleware/validate.js';
import { businessTodayIsoDate } from '../lib/businessClock.js';
import { INVENTORY_VALUE_PERMISSION, LEDGER_CHECK_PERMISSIONS } from '../lib/permissions/reportPermissions.js';
import {
  INVENTORY_IDLE_DAYS, INVENTORY_VALUE_DEFAULT_LIMIT, INVENTORY_VALUE_MAX_LIMIT, INVENTORY_VALUE_SORTS, type InventoryIdleDays,
} from '../lib/reports/inventoryValueReport.js';
import { LEDGER_CHECK_VOIDED_LIMIT } from '../lib/reports/ledgerCheck.js';
import { inventoryValueReport } from '../services/managementView/inventoryValueReport.service.js';

/**
 * v12: the tabs of «گزارش‌های مدیریتی» that join several packages (package 19 of `PACKAGE_MAP.txt`); those of the documents and
 * the ledger alone are in `reports.routes.ts`. «ارزش انبار» has its own key `reports.inventory_value`, and gives the ledger's
 * line only to a reader of the ledger reports.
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

export default router;
