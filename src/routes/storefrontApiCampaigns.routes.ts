import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { CAMPAIGN_SLUG_MAX } from '../lib/storefront/storefrontCampaignRules.js';
import { endedCampaign, publicCampaign, publicCampaigns } from '../services/storefront/storefrontCampaigns.service.js';

/**
 * v11 phase 8.5b: «صفحه‌های ویژه» of the Storefront API, mounted inside its router (`storefrontApi.routes.ts`), so the
 * site's key, the site switch and the shared limits stand in front of every one: the pages on the site now (on, inside
 * their window), one of them, and (v12 phase 10, launch pack) one whose last day has passed while it is still on, for
 * «این جشنواره تمام شد».
 */
const campaignSlugSchema = z.object({ params: z.object({ slug: z.string().min(1).max(CAMPAIGN_SLUG_MAX) }).passthrough() });

export function storefrontCampaignApiRoutes(): Router {
  const router = Router();
  router.get('/campaigns', asyncHandler(async (_req: Request, res: Response) => {
    res.json({ data: await publicCampaigns() });
  }));
  router.get('/campaigns/:slug', validate(campaignSlugSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await publicCampaign(String(req.params.slug)) });
  }));
  router.get('/campaigns/:slug/ended', validate(campaignSlugSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await endedCampaign(String(req.params.slug)) });
  }));
  return router;
}
