import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { STOREFRONT_SLUG_MAX, STOREFRONT_SLUG_PATTERN } from '../lib/storefront/storefrontRules.js';
import { WISHLIST_KEPT_AT_MAX, WISHLIST_KEPT_AT_PATTERN } from '../lib/storefront/storefrontWishlistContracts.js';
import { dropProduct, keepProduct, mySavedProducts, myWishlist } from '../services/storefront/storefrontWishlist.service.js';

/**
 * v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): the «علاقه‌مندی‌ها» routes of the Storefront API, mounted
 * inside its router (`storefrontApi.routes.ts`), so the site's key, the site switch and the shared limits stand in front
 * of every one; a change has the tighter per-buyer limit of the writes, and a read the per-visitor limit of the reads
 * (the site names the buyer's address), so one buyer's script cannot use up the shared limit of every visitor. Each
 * reads and changes only the list of the session's own account, and answers only address names, the name the product
 * had when it was kept, and the cards anyone sees in a list.
 */
export interface WishlistRouteDeps {
  writeLimiter: RequestHandler;
  visitorReadLimiter: RequestHandler;
  sessionOf: (req: Request) => string;
}

const slugParams = z.object({ slug: z.string().min(1).max(STOREFRONT_SLUG_MAX).regex(STOREFRONT_SLUG_PATTERN) }).strict();
const slugSchema = z.object({ params: slugParams, body: z.object({}).strict().optional() });
/** `?kept=`: the product gone from the site that had this address and was kept then (its «برداشتن» in «علاقه‌مندی‌های من») */
const dropSchema = z.object({
  params: slugParams,
  query: z.object({ kept: z.string().min(1).max(WISHLIST_KEPT_AT_MAX).regex(WISHLIST_KEPT_AT_PATTERN).optional() }).strict(),
  body: z.object({}).strict().optional(),
});

export function storefrontWishlistRoutes(deps: WishlistRouteDeps): Router {
  const router = Router();
  const { writeLimiter, visitorReadLimiter, sessionOf } = deps;

  router.get('/account/wishlist', visitorReadLimiter, asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await myWishlist(sessionOf(req)) });
  }));

  router.get('/account/wishlist/saved', visitorReadLimiter, asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await mySavedProducts(sessionOf(req)) });
  }));

  router.post('/account/wishlist/:slug', writeLimiter, validate(slugSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await keepProduct(sessionOf(req), String(req.params.slug)) });
  }));

  router.delete('/account/wishlist/:slug', writeLimiter, validate(dropSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await dropProduct(sessionOf(req), String(req.params.slug), typeof req.query.kept === 'string' ? req.query.kept : undefined) });
  }));

  return router;
}
