import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/authorize.js';
import { idempotency } from '../middleware/idempotency.js';
import { numericIdString, validate } from '../middleware/validate.js';
import { orm } from '../db/drizzle.js';
import { SALE_GROUPS_MAX, SALE_ITEMS_MAX, SALE_NAME_MAX, SALE_SCOPES, SALE_TITLE_MAX } from '../lib/storefront/storefrontSaleRules.js';
import { createSale, deleteSale, listSales, updateSale } from '../services/storefront/storefrontSales.service.js';

/**
 * v12 phase 11a (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.2): the ERP side of «حراج‌ها» (`/api/storefront/sales`),
 * a section of «کالاها و تنظیمات سایت». `storefront.view` reads the sales; `storefront.manage` makes, edits and removes
 * one (like the discount codes).
 */
const router = Router();
const VIEW = 'storefront.view';
const MANAGE = 'storefront.manage';

const text = (max: number) => z.string().max(max);
const id = z.number().int().min(1).max(2_147_483_647);
const version = z.number().int().min(0).max(2_147_483_647);
// the lengths and the percent are checked again, with their messages, by the service; these only bound what a request may carry
const body = z.object({
  title: text(SALE_TITLE_MAX * 2), percent: z.number().int().min(0).max(1000), scope: z.enum(SALE_SCOPES),
  itemIds: z.array(id).max(SALE_ITEMS_MAX * 2), category: text(SALE_NAME_MAX * 2), collection: text(SALE_NAME_MAX * 2),
  groupIds: z.array(id).max(SALE_GROUPS_MAX * 2), startsOn: text(10), endsOn: text(10), isActive: z.boolean(),
});
const createSchema = z.object({ body: body.strict() });
const updateSchema = z.object({ params: z.object({ id: numericIdString }).passthrough(), body: body.extend({ version: version.min(1) }).strict() });
const deleteSchema = z.object({
  params: z.object({ id: numericIdString }).passthrough(),
  query: z.object({ version: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number) }).passthrough(),
});

router.use(authenticateToken);

router.get('/', requirePermission(VIEW), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await listSales(orm) });
}));

router.post('/', requirePermission(MANAGE), idempotency({ scope: 'storefront' }), validate(createSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await createSale(req, req.body) });
}));

router.put('/:id', requirePermission(MANAGE), validate(updateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await updateSale(req, Number(req.params.id), req.body) });
}));

router.delete('/:id', requirePermission(MANAGE), validate(deleteSchema), asyncHandler(async (req: Request, res: Response) => {
  await deleteSale(req, Number(req.params.id), Number((req.query as { version?: number }).version));
  res.json({ success: true });
}));

export default router;
