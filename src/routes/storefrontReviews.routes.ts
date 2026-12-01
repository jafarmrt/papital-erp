import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/authorize.js';
import { numericIdString, validate } from '../middleware/validate.js';
import { orm } from '../db/drizzle.js';
import { REVIEW_DECISIONS, REVIEW_REPLY_MAX, REVIEW_STATUSES, type ReviewStatus } from '../lib/storefront/storefrontReviewContracts.js';
import { decideReview, listReviews, replyToReview } from '../services/storefront/storefrontReviewAdmin.service.js';
import { setReviewsOnSite } from '../services/storefront/storefrontReviewSwitch.js';

/**
 * v12 phase 12e (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.6): «نظرهای خریداران» in the ERP (`/api/storefront/reviews`),
 * under keys of their own (each review is tied to a buyer account, as a site message is to a visitor):
 * `site_reviews.view` reads the reviews, `site_reviews.manage` accepts or rejects one, writes «پاسخ پاپیتال» and turns
 * «نظر خریداران روی سایت باشد» on or off. The keys of the site's content open none of it.
 */
const router = Router();
const VIEW = 'site_reviews.view';
const MANAGE = 'site_reviews.manage';

const version = z.number().int().min(1).max(2_147_483_647);
const idParams = z.object({ id: numericIdString }).passthrough();
const listSchema = z.object({
  query: z.object({
    page: z.string().regex(/^[1-9]\d{0,5}$/).transform(Number).optional(),
    status: z.enum(REVIEW_STATUSES).optional(),
    review: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).optional(),
  }).passthrough(),
});
const statusSchema = z.object({ params: idParams, body: z.object({ status: z.enum(REVIEW_DECISIONS), version }).strict() });
// the reply is cleaned and its length checked again by the service (a line end may be two characters on the way)
const replySchema = z.object({ params: idParams, body: z.object({ reply: z.string().max(REVIEW_REPLY_MAX * 2), version }).strict() });
const siteSchema = z.object({ body: z.object({ enabled: z.boolean() }).strict() });

router.use(authenticateToken);

router.get('/', requirePermission(VIEW), validate(listSchema), asyncHandler(async (req: Request, res: Response) => {
  const query = req.query as { page?: number; status?: ReviewStatus; review?: number };
  res.json(await listReviews(orm, { page: query.page ?? 1, status: query.status ?? null, id: query.review ?? null }));
}));

router.put('/site', requirePermission(MANAGE), validate(siteSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await setReviewsOnSite(req, req.body.enabled) });
}));

// the decision is sent as the state to take
router.put('/:id/status', requirePermission(MANAGE), validate(statusSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await decideReview(req, Number(req.params.id), req.body.status, req.body.version) });
}));

router.put('/:id/reply', requirePermission(MANAGE), validate(replySchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await replyToReview(req, Number(req.params.id), req.body.reply, req.body.version) });
}));

export default router;
