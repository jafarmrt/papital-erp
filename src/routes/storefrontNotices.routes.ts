import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/authorize.js';
import { numericIdString, validate } from '../middleware/validate.js';
import { orm } from '../db/drizzle.js';
import { NOTICE_KINDS, NOTICE_LINK_LABEL_MAX, NOTICE_POPUP_TEXT_MAX, NOTICE_POPUP_TITLE_MAX } from '../lib/storefront/storefrontNoticeRules.js';
import { createNotice, deleteNotice, listNotices, noticeDetail, saveNotice, setNoticeEnabled } from '../services/storefront/storefrontNotices.service.js';

/**
 * v12 phase 10g (V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): «اعلان‌های سایت» in the ERP (`/api/storefront/notices`),
 * under the keys of the site's content: `site_content.view` reads the notices, `site_content.manage` makes, saves,
 * switches and removes them. The schemas here only bound what a request may carry; the service rebuilds every field
 * from its known keys and refuses anything else with its message (`checkedNotice`).
 */
const router = Router();
const VIEW = 'site_content.view';
const MANAGE = 'site_content.manage';

const version = z.number().int().min(1).max(2_147_483_647);
const idParams = z.object({ id: numericIdString }).passthrough();
const text = (max: number) => z.string().max(max);
const day = z.string().max(10);
const link = z.record(z.string().max(20), z.union([z.string().max(600), z.number(), z.null()])).nullable()
  .refine(value => value === null || Object.keys(value).length <= 8, 'پیوند خوانا نیست.');

const detailSchema = z.object({ params: idParams });
const createSchema = z.object({ body: z.object({ kind: z.enum(NOTICE_KINDS) }).strict() });
const saveSchema = z.object({
  params: idParams,
  body: z.object({
    kind: z.enum(NOTICE_KINDS), title: text(NOTICE_POPUP_TITLE_MAX * 2), text: text(NOTICE_POPUP_TEXT_MAX * 4), color: text(20), link, linkLabel: text(NOTICE_LINK_LABEL_MAX * 2),
    imageAssetId: z.number().nullable(), discountCode: text(80), scope: text(20), delaySeconds: z.number(), startsOn: day, endsOn: day, version,
    // site design piece 10: optional, so a save of a notice made before it keeps working (no countdown)
    countdown: z.boolean().optional(),
  }).strict(),
});
const switchSchema = z.object({ params: idParams, body: z.object({ enabled: z.boolean(), version }).strict() });
const deleteSchema = z.object({
  params: idParams,
  query: z.object({ version: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number) }).passthrough(),
});

router.use(authenticateToken);

router.get('/', requirePermission(VIEW), asyncHandler(async (_req: Request, res: Response) => {
  res.json(await listNotices(orm));
}));

router.get('/:id', requirePermission(VIEW), validate(detailSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await noticeDetail(orm, Number(req.params.id)) });
}));

router.post('/', requirePermission(MANAGE), validate(createSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await createNotice(req, req.body) });
}));

router.put('/:id', requirePermission(MANAGE), validate(saveSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await saveNotice(req, Number(req.params.id), req.body) });
}));

// «این اعلان روشن باشد»: the switch is sent its target state
router.put('/:id/enabled', requirePermission(MANAGE), validate(switchSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await setNoticeEnabled(req, Number(req.params.id), req.body.enabled, req.body.version) });
}));

router.delete('/:id', requirePermission(MANAGE), validate(deleteSchema), asyncHandler(async (req: Request, res: Response) => {
  await deleteNotice(req, Number(req.params.id), (req.query as unknown as { version: number }).version);
  res.json({ success: true });
}));

export default router;
