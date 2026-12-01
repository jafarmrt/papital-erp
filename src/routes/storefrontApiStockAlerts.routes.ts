import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { STOREFRONT_SLUG_MAX, STOREFRONT_SLUG_PATTERN } from '../lib/storefront/storefrontRules.js';
import { STOCK_ALERT_ASKED_AT_MAX, STOCK_ALERT_ASKED_AT_PATTERN } from '../lib/storefront/storefrontStockAlertContracts.js';
import { askStockAlert, cancelStockAlert, myStockAlerts, myWaitingStockAlerts } from '../services/storefront/storefrontStockAlert.service.js';

/**
 * v12 phase 12d (start plan V12_SITE_NEXT_START_PLAN.md §9.5): the «موجود شد خبرم کن» routes of the Storefront API,
 * mounted inside its router (`storefrontApi.routes.ts`), so the site's key, the site switch and the shared limits stand
 * in front of every one; a change has the tighter per-buyer limit of the writes, a read the per-visitor limit of the
 * reads. Each reads and changes only the requests of the session's own account, and answers only address names, the
 * name the product had when it was asked for, a status and the way a message would go ('sms', 'email' or ''), never a
 * phone or an email.
 */
export interface StockAlertRouteDeps {
  writeLimiter: RequestHandler;
  visitorReadLimiter: RequestHandler;
  sessionOf: (req: Request) => string;
}

const slugParams = z.object({ slug: z.string().min(1).max(STOREFRONT_SLUG_MAX).regex(STOREFRONT_SLUG_PATTERN) }).strict();
const askSchema = z.object({ params: slugParams, body: z.object({}).strict().optional() });
/** `?asked=`: the product gone from the site that had this address and was asked for then (its «لغو» in «حساب من») */
const cancelSchema = z.object({
  params: slugParams,
  query: z.object({ asked: z.string().min(1).max(STOCK_ALERT_ASKED_AT_MAX).regex(STOCK_ALERT_ASKED_AT_PATTERN).optional() }).strict(),
  body: z.object({}).strict().optional(),
});

export function storefrontStockAlertRoutes(deps: StockAlertRouteDeps): Router {
  const router = Router();
  const { writeLimiter, visitorReadLimiter, sessionOf } = deps;

  router.get('/account/stock-alerts', visitorReadLimiter, asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await myStockAlerts(sessionOf(req)) });
  }));

  router.get('/account/stock-alerts/waiting', visitorReadLimiter, asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await myWaitingStockAlerts(sessionOf(req)) });
  }));

  router.post('/account/stock-alerts/:slug', writeLimiter, validate(askSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await askStockAlert(sessionOf(req), String(req.params.slug)) });
  }));

  router.delete('/account/stock-alerts/:slug', writeLimiter, validate(cancelSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await cancelStockAlert(sessionOf(req), String(req.params.slug), typeof req.query.asked === 'string' ? req.query.asked : undefined) });
  }));

  return router;
}
