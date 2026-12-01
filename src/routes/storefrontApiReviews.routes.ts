import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { numericIdString, validate } from '../middleware/validate.js';
import { STOREFRONT_SLUG_MAX, STOREFRONT_SLUG_PATTERN } from '../lib/storefront/storefrontRules.js';
import { REVIEW_TEXT_MAX } from '../lib/storefront/storefrontReviewContracts.js';
import { productReviews } from '../services/storefront/storefrontReviewPublic.js';
import { deleteReview, myReviewState, myReviews, writeReview } from '../services/storefront/storefrontReview.service.js';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): the review routes of the Storefront API, mounted inside its
 * router (`storefrontApi.routes.ts`), so the site's key, the site switch and the shared limits stand in front of every
 * one; a change has the tighter per-buyer limit of the writes, a read the per-visitor limit of the reads. A product's
 * reviews answer only what the site shows of accepted ones (a first name, the stars, the text, the day and «پاسخ
 * پاپیتال»); the account routes read and change only the session's own account's reviews.
 */
export interface ReviewRouteDeps {
  writeLimiter: RequestHandler;
  visitorReadLimiter: RequestHandler;
  sessionOf: (req: Request) => string;
}

const slug = z.string().min(1).max(STOREFRONT_SLUG_MAX).regex(STOREFRONT_SLUG_PATTERN);
const publicSchema = z.object({
  params: z.object({ slug }).strict(),
  query: z.object({ page: z.string().regex(/^[1-9]\d{0,3}$/).transform(Number).optional() }).strict(),
});
const stateSchema = z.object({ params: z.object({ slug }).strict() });
// the text is cleaned and its length checked again by the service (a line end may be two characters on the way)
const writeSchema = z.object({
  params: z.object({ slug }).strict(),
  body: z.object({ stars: z.number().int().min(1).max(5), text: z.string().max(REVIEW_TEXT_MAX * 2).optional() }).strict(),
});
const deleteSchema = z.object({ params: z.object({ id: numericIdString }).strict(), body: z.object({}).strict().optional() });

export function storefrontReviewRoutes(deps: ReviewRouteDeps): Router {
  const router = Router();
  const { writeLimiter, visitorReadLimiter, sessionOf } = deps;

  router.get('/products/:slug/reviews', visitorReadLimiter, validate(publicSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await productReviews(String(req.params.slug), (req.query as { page?: number }).page ?? 1) });
  }));

  router.get('/account/reviews', visitorReadLimiter, asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await myReviews(sessionOf(req)) });
  }));

  router.get('/account/reviews/product/:slug', visitorReadLimiter, validate(stateSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await myReviewState(sessionOf(req), String(req.params.slug)) });
  }));

  router.put('/account/reviews/:slug', writeLimiter, validate(writeSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await writeReview(sessionOf(req), String(req.params.slug), req.body) });
  }));

  router.delete('/account/reviews/:id', writeLimiter, validate(deleteSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await deleteReview(sessionOf(req), Number(req.params.id)) });
  }));

  return router;
}
