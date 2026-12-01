import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { stockAlertAdminView } from '../services/storefront/storefrontStockAlertAdmin.service.js';
import { setStockAlertsOnSite } from '../services/storefront/storefrontStockAlertSwitch.js';

/**
 * v12 phase 12d (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.5): the ERP side of «خبر موجود شدن»
 * (`/api/storefront/stock-alerts`), a section of «کالاها و تنظیمات سایت». `storefront.view` reads the waiting counts and
 * the log of messages (phones and emails hidden in part); `storefront.manage` turns «خبر موجود شدن روی سایت باشد» on or off.
 */
const router = Router();
const VIEW = 'storefront.view';
const MANAGE = 'storefront.manage';

const siteSchema = z.object({ body: z.object({ enabled: z.boolean() }).strict() });

router.use(authenticateToken);

router.get('/', requirePermission(VIEW), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await stockAlertAdminView() });
}));

router.put('/site', requirePermission(MANAGE), validate(siteSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await setStockAlertsOnSite(req, req.body.enabled) });
}));

export default router;
