import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission, userHasRoleOrPermission } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { orm } from '../db/drizzle.js';
import { COLLECTION_GRID_CAPTION_MAX, COLLECTION_INTRO_MAX } from '../lib/storefront/storefrontCollectionRules.js';
import { COLLECTION_NAME_MAX, IMAGE_ALT_MAX } from '../lib/storefront/storefrontPageParts.js';
import { listCollectionTexts, saveCollectionText } from '../services/storefront/storefrontCollections.service.js';
import { collectionProductSearch, collectionProducts } from '../services/storefront/storefrontCollectionMembers.service.js';
import { collectionRenamePlan, renameCollection, type RenameCaller } from '../services/storefront/storefrontCollectionRename.service.js';

/**
 * v12 phase 10e (V12_SITE_NEXT_START_PLAN.md §7.2): «متن و تصویر کالکشن‌ها» in the ERP (`/api/storefront/collections`),
 * under the keys of the site's content: `site_content.view` reads the collections with their words,
 * `site_content.manage` saves the words of one. The collection is named in the body (a name may hold any character).
 * The schema only bounds what a request may carry; the service checks every field with its message (`checkedCollectionText`).
 */
const router = Router();
const id = z.number().int().min(1).max(2_147_483_647);
const saveSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(COLLECTION_NAME_MAX * 2), intro: z.string().max(COLLECTION_INTRO_MAX * 4), imageAssetId: id.nullable(),
    imageAlt: z.string().max(IMAGE_ALT_MAX * 2), morePageId: id.nullable(), version: z.number().int().min(0).max(2_147_483_647),
    // site design piece 15: optional, so a caller made before the piece changes none of them (the service keeps what is saved)
    headerStyle: z.string().max(20).optional(), mobileImageAssetId: id.nullable().optional(), gridImageAssetId: id.nullable().optional(),
    gridImageAlt: z.string().max(IMAGE_ALT_MAX * 2).optional(), gridCaption: z.string().max(COLLECTION_GRID_CAPTION_MAX * 4).optional(), partsPageId: id.nullable().optional(),
    // collections piece 12-3: «نمایش در سایت» and «ترتیب نمایش», optional for the same reason (the service says a wrong one)
    showOnSite: z.boolean().optional(), sortOrder: z.number().min(-2_147_483_647).max(2_147_483_647).optional(),
  }).strict(),
});

// collections in bulk (§12): the products of one collection, and a search among the others to add; the name is in the query
const productsSchema = z.object({ query: z.object({ name: z.string().min(1).max(400) }).strict() });
const searchSchema = z.object({ query: z.object({ name: z.string().min(1).max(400), q: z.string().max(200).optional() }).strict() });

// piece 12-2: a collection renamed or merged, its plan first; the site's words and the products' names both change
const renamePlanSchema = z.object({ query: z.object({ from: z.string().min(1).max(400), to: z.string().min(1).max(400) }).strict() });
const renameSchema = z.object({ body: z.object({ from: z.string().min(1).max(400), to: z.string().min(1).max(400) }).strict() });
const RENAME_GUARDS = [requirePermission('site_content.manage'), requirePermission('products.edit', 'media.manage')];
// a rename may widen sales, «صفحه‌های ویژه» and buyer groups (the service says when), which are the shop's own screens (`storefront.*`)
const callerOf = async (req: Request): Promise<RenameCaller> => ({
  seesShop: await userHasRoleOrPermission(req.user, 'storefront.view', 'storefront.manage'),
  managesShop: await userHasRoleOrPermission(req.user, 'storefront.manage'),
});

router.use(authenticateToken);

router.get('/', requirePermission('site_content.view'), asyncHandler(async (_req: Request, res: Response) => {
  res.json(await listCollectionTexts(orm));
}));

router.get('/products', requirePermission('site_content.view'), validate(productsSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json(await collectionProducts(orm, String(req.query.name)));
}));

router.get('/product-search', requirePermission('site_content.view'), validate(searchSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json(await collectionProductSearch(orm, String(req.query.name), String(req.query.q ?? '')));
}));

router.get('/rename-plan', ...RENAME_GUARDS, validate(renamePlanSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await collectionRenamePlan(orm, { from: String(req.query.from), to: String(req.query.to) }, await callerOf(req)) });
}));

router.post('/rename', ...RENAME_GUARDS, validate(renameSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await renameCollection(req, req.body as { from: string; to: string }, await callerOf(req)) });
}));

router.put('/', requirePermission('site_content.manage'), validate(saveSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await saveCollectionText(req, req.body) });
}));

export default router;
