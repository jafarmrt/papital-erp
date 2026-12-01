import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { NotFoundError } from '../errors/customErrors.js';
import { publicCollectionPage, publicCollectionTexts } from '../services/storefront/storefrontCollections.service.js';

/**
 * The «کالکشن‌های سایت» routes of the Storefront API, mounted inside its router (`storefrontApi.routes.ts`), so the site's
 * key, the site switch and the shared read limit stand in front of each. Each answers only what a visitor sees: never a
 * row or library id, an editor, or a collection with no item on the site now.
 */
// site design piece 15: a collection's name as the items carry it (Express has decoded the path). Items set no length on a
// collection's name, so only a name no address could carry is refused; any name not on the site is the same 404 below
const collectionNameSchema = z.object({ params: z.object({ name: z.string().min(1).max(2000) }).passthrough() });

export function storefrontCollectionRoutes(): Router {
  const router = Router();
  // v12 phase 10e: the words the shop wrote for each collection that has an item on the site now (its introduction, its
  // image, the address of «آشنایی بیشتر»)
  router.get('/collections', asyncHandler(async (_req: Request, res: Response) => {
    res.json({ data: await publicCollectionTexts() });
  }));
  // site design piece 15: the page of one such collection (its words, the shape of its head, «عکس میان محصولات», the
  // published sections of its «بستهٔ بخش‌ها» and «کالکشن‌های دیگر»); the same 404 for any other name
  router.get('/collections/:name', validate(collectionNameSchema), asyncHandler(async (req: Request, res: Response) => {
    const page = await publicCollectionPage(String(req.params.name));
    if (!page) throw new NotFoundError('کالکشن پیدا نشد.', undefined, 'STOREFRONT_COLLECTION_NOT_FOUND');
    res.json({ data: page });
  }));
  return router;
}
