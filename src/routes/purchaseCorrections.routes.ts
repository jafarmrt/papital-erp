import { Router, type Request, type RequestHandler } from 'express';
import { extractClientIp } from '../lib/auditLogger.js';
import { actorDisplayName } from '../lib/auth/actorDisplayName.js';
import { PURCHASE_CORRECTION_PERMISSION, type PurchaseCorrectionInput } from '../lib/documents/purchaseCorrection.js';
import type { OpeningCorrectionInput } from '../lib/documents/openingCorrection.js';
import type { PurchaseCostCancelInput, PurchaseCostInput } from '../lib/documents/purchaseCost.js';
import { updateRequestContext } from '../lib/requestContext.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticateToken } from '../middleware/auth.js';
import { authorizePermission } from '../middleware/authorize.js';
import { idempotency } from '../middleware/idempotency.js';
import { validate } from '../middleware/validate.js';
import type { CorrectionActor } from '../services/documents/purchaseCorrection/correctionRecord.js';
import { openingCorrectionSheet, previewOpeningCorrection, recordOpeningCorrection } from '../services/documents/purchaseCorrection/openingCorrection.service.js';
import { correctionSheet, previewCorrection, recordCorrection } from '../services/documents/purchaseCorrection/purchaseCorrection.service.js';
import { cancelCost, costSheet, previewCost, recordCost } from '../services/documents/purchaseCorrection/purchaseCost.service.js';
import {
  cancelCostSchema, correctionSheetSchema, openingSheetSchema, previewCorrectionSchema, previewOpeningSchema, recordCorrectionSchema, recordCostSchema, recordOpeningSchema,
} from './purchaseCorrections.schemas.js';

const router = Router();

const actorOf = (req: Request): CorrectionActor => ({
  userId: req.user?.id ?? null, username: req.user?.username ?? 'سیستم', fullName: actorDisplayName(req.user, 'کاربر سامانه'), ipAddress: extractClientIp(req),
});

/** what follows only shows an outcome and writes nothing */
const asPreview: RequestHandler = (_req, _res, next) => {
  updateRequestContext({ previewOnly: true });
  next();
};

// v12 (full review fixes, package 7): the price of a receipt or purchase put right after its goods entered the stock
router.get('/documents/:id/price-corrections', authenticateToken, authorizePermission(PURCHASE_CORRECTION_PERMISSION), validate(correctionSheetSchema), asyncHandler(async (req, res) => {
  res.json(await correctionSheet(Number(req.params.id)));
}));

router.post('/documents/:id/price-corrections/preview', authenticateToken, asPreview, authorizePermission(PURCHASE_CORRECTION_PERMISSION), validate(previewCorrectionSchema), asyncHandler(async (req, res) => {
  res.json(await previewCorrection(Number(req.params.id), req.body as PurchaseCorrectionInput, actorOf(req)));
}));

router.post('/documents/:id/price-corrections', authenticateToken, authorizePermission(PURCHASE_CORRECTION_PERMISSION), idempotency({ scope: 'documents' }), validate(recordCorrectionSchema), asyncHandler(async (req, res) => {
  res.status(201).json(await recordCorrection(Number(req.params.id), req.body as PurchaseCorrectionInput, actorOf(req)));
}));

// v12: what the purchase costs beside its price, such as freight, owed to its own party; a wrong one is taken back whole
router.get('/documents/:id/purchase-costs', authenticateToken, authorizePermission(PURCHASE_CORRECTION_PERMISSION), validate(correctionSheetSchema), asyncHandler(async (req, res) => {
  res.json(await costSheet(Number(req.params.id)));
}));

router.post('/documents/:id/purchase-costs/preview', authenticateToken, asPreview, authorizePermission(PURCHASE_CORRECTION_PERMISSION), validate(recordCostSchema), asyncHandler(async (req, res) => {
  res.json(await previewCost(Number(req.params.id), req.body as PurchaseCostInput));
}));

router.post('/documents/:id/purchase-costs', authenticateToken, authorizePermission(PURCHASE_CORRECTION_PERMISSION), idempotency({ scope: 'documents' }), validate(recordCostSchema), asyncHandler(async (req, res) => {
  res.status(201).json(await recordCost(Number(req.params.id), req.body as PurchaseCostInput, actorOf(req)));
}));

router.post('/documents/:id/purchase-costs/:costId/cancel', authenticateToken, authorizePermission(PURCHASE_CORRECTION_PERMISSION), idempotency({ scope: 'documents' }), validate(cancelCostSchema), asyncHandler(async (req, res) => {
  res.status(201).json(await cancelCost(Number(req.params.id), Number(req.params.costId), req.body as PurchaseCostCancelInput, actorOf(req)));
}));

// v12: another price of the opening stock of an item, whose goods may have left since; owed to nobody, it stands against the opening capital
router.get('/items/:id/opening-corrections', authenticateToken, authorizePermission(PURCHASE_CORRECTION_PERMISSION), validate(openingSheetSchema), asyncHandler(async (req, res) => {
  res.json(await openingCorrectionSheet(Number(req.params.id)));
}));

router.post('/items/:id/opening-corrections/preview', authenticateToken, asPreview, authorizePermission(PURCHASE_CORRECTION_PERMISSION), validate(previewOpeningSchema), asyncHandler(async (req, res) => {
  res.json(await previewOpeningCorrection(Number(req.params.id), req.body as OpeningCorrectionInput));
}));

router.post('/items/:id/opening-corrections', authenticateToken, authorizePermission(PURCHASE_CORRECTION_PERMISSION), idempotency({ scope: 'items' }), validate(recordOpeningSchema), asyncHandler(async (req, res) => {
  res.status(201).json(await recordOpeningCorrection(Number(req.params.id), req.body as OpeningCorrectionInput, actorOf(req)));
}));

export default router;
