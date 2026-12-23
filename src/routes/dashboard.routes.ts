import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authorizePermission, can } from '../middleware/authorize.js';
import { UnauthorizedError } from '../errors/customErrors.js';
import { MY_WORK_ROWS, myWorkGates, type MyWorkAnswer, type MyWorkKey } from '../lib/dashboard/myWork.js';
import { myWork } from '../services/dashboard/myWork.service.js';
import { warehouseBiStats, warehouseStatsSummary } from '../services/inventory/warehouseDashboard.service.js';

const router = Router();
router.use(authenticateToken);

// v7.0.53 (audit P2-10) and v7.0.55: the warehouse dashboard for holders of reports.view or warehouse.view
router.get('/stats', authorizePermission('reports.view', 'warehouse.view'), asyncHandler(async (_req, res) => {
  res.json(await warehouseStatsSummary());
}));

router.get('/dashboard-bi-stats', authorizePermission('reports.view', 'warehouse.view'), asyncHandler(async (_req, res) => {
  res.json(await warehouseBiStats());
}));

// Full review fixes, package 8: «کار امروز من», for every signed-in user; only the rows their role's keys do and open
router.get('/dashboard/my-work', asyncHandler(async (req, res) => {
  const user = req.user;
  if (!user?.id) throw new UnauthorizedError('کاربر معتبر نیست');
  const keys = new Set<MyWorkKey>();
  for (const row of MY_WORK_ROWS) {
    const passed = await Promise.all(myWorkGates(row).map(gate => can(user, ...gate)));
    if (passed.every(Boolean)) keys.add(row.key);
  }
  const answer: MyWorkAnswer = { rows: await myWork({ id: user.id, role: user.role ?? '' }, keys) };
  res.json(answer);
}));

export default router;
