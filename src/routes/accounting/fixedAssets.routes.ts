/**
 * v12 evaluation: fixed assets and their depreciation. `authenticateToken` runs before this router in
 * src/routes/accounting.routes.ts; everything here is one permission, `accounting.fixed_assets`.
 */
import { Router } from 'express';
import type { Request } from 'express';
import type { z } from 'zod';
import { authorizePermission } from '../../middleware/authorize.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import { idempotency } from '../../middleware/idempotency.js';
import { validate } from '../../middleware/validate.js';
import { FIXED_ASSET_PERMISSION } from '../../lib/accounting/fixedAssets.js';
import { disposeFixedAsset, undoFixedAssetDisposal } from '../../services/accounting/fixedAssets/assetDisposal.js';
import { createFixedAssetGroup, fixedAssetSetup, updateFixedAssetGroup, type AssetActor } from '../../services/accounting/fixedAssets/assetGroups.js';
import { fixedAssetDetail, listFixedAssets, openFixedAssetVouchers } from '../../services/accounting/fixedAssets/assetList.js';
import { registerFixedAsset, unregisterFixedAsset, updateFixedAsset } from '../../services/accounting/fixedAssets/assetRegister.js';
import { depreciationOverview, makePendingDepreciation, voidDepreciationRun } from '../../services/accounting/fixedAssets/depreciation.js';
import {
  depreciationListSchema, depreciationMakeSchema, depreciationVoidSchema, fixedAssetDisposeSchema, fixedAssetGroupSchema, fixedAssetGroupUpdateSchema, fixedAssetIdSchema,
  fixedAssetListSchema, fixedAssetSchema, fixedAssetUndoSchema, fixedAssetUpdateSchema, fixedAssetVouchersSchema,
} from './fixedAssets.schemas.js';

const router = Router();
const may = authorizePermission(FIXED_ASSET_PERMISSION);
const once = idempotency({ scope: 'accounting' });
const actorOf = (req: Request): AssetActor => ({ userId: req.user?.id, username: req.user?.username, userFullName: req.user?.fullName, ipAddress: req.ip });
/** the query after `validate`, its defaults filled in */
const queryOf = <S extends z.ZodType>(req: Request) => req.query as unknown as (z.infer<S> extends { query: infer Q } ? Q : never);
type Body<S extends z.ZodType> = z.infer<S> extends { body: infer B } ? B : never;

router.get('/accounting/fixed-assets/setup', may, asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await fixedAssetSetup() });
}));

router.post('/accounting/fixed-asset-groups', may, once, validate(fixedAssetGroupSchema), asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await createFixedAssetGroup(req.body as Body<typeof fixedAssetGroupSchema>, actorOf(req)) });
}));

router.put('/accounting/fixed-asset-groups/:id', may, once, validate(fixedAssetGroupUpdateSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await updateFixedAssetGroup(Number(req.params.id), req.body as Body<typeof fixedAssetGroupUpdateSchema>, actorOf(req)) });
}));

router.get('/accounting/fixed-assets', may, validate(fixedAssetListSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await listFixedAssets(queryOf<typeof fixedAssetListSchema>(req)) });
}));

router.get('/accounting/fixed-assets/vouchers', may, validate(fixedAssetVouchersSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await openFixedAssetVouchers(queryOf<typeof fixedAssetVouchersSchema>(req)) });
}));

router.get('/accounting/fixed-assets/depreciation', may, validate(depreciationListSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await depreciationOverview(queryOf<typeof depreciationListSchema>(req)) });
}));

router.post('/accounting/fixed-assets/depreciation', may, once, validate(depreciationMakeSchema), asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await makePendingDepreciation(actorOf(req)) });
}));

router.post('/accounting/fixed-assets/depreciation/:id/void', may, once, validate(depreciationVoidSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await voidDepreciationRun(Number(req.params.id), req.body as Body<typeof depreciationVoidSchema>, actorOf(req)) });
}));

router.post('/accounting/fixed-assets', may, once, validate(fixedAssetSchema), asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await registerFixedAsset(req.body as Body<typeof fixedAssetSchema>, actorOf(req)) });
}));

router.get('/accounting/fixed-assets/:id', may, validate(fixedAssetIdSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await fixedAssetDetail(Number(req.params.id)) });
}));

router.put('/accounting/fixed-assets/:id', may, once, validate(fixedAssetUpdateSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await updateFixedAsset(Number(req.params.id), req.body as Body<typeof fixedAssetUpdateSchema>, actorOf(req)) });
}));

router.post('/accounting/fixed-assets/:id/unregister', may, once, validate(fixedAssetUndoSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await unregisterFixedAsset(Number(req.params.id), req.body as Body<typeof fixedAssetUndoSchema>, actorOf(req)) });
}));

router.post('/accounting/fixed-assets/:id/dispose', may, once, validate(fixedAssetDisposeSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await disposeFixedAsset(Number(req.params.id), req.body as Body<typeof fixedAssetDisposeSchema>, actorOf(req)) });
}));

router.post('/accounting/fixed-assets/:id/undo-disposal', may, once, validate(fixedAssetUndoSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await undoFixedAssetDisposal(Number(req.params.id), req.body as Body<typeof fixedAssetUndoSchema>, actorOf(req)) });
}));

export default router;
