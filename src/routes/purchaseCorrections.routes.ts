import { Router, type Request } from 'express';
import { extractClientIp } from '../lib/auditLogger.js';
import { actorDisplayName } from '../lib/auth/actorDisplayName.js';
import { PURCHASE_CORRECTION_PERMISSION, type PurchaseCorrectionInput } from '../lib/documents/purchaseCorrection.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticateToken } from '../middleware/auth.js';
import { authorizePermission } from '../middleware/authorize.js';
import { idempotency } from '../middleware/idempotency.js';
import { validate } from '../middleware/validate.js';
import { correctionSheet, previewCorrection, recordCorrection, type CorrectionActor } from '../services/documents/purchaseCorrection/purchaseCorrection.service.js';
import { correctionSheetSchema, previewCorrectionSchema, recordCorrectionSchema } from './purchaseCorrections.schemas.js';

const router = Router();

const actorOf = (req: Request): CorrectionActor => ({
  userId: req.user?.id ?? null, username: req.user?.username ?? 'سیستم', fullName: actorDisplayName(req.user, 'کاربر سامانه'), ipAddress: extractClientIp(req),
});

// v12 (full review fixes, package 7): the price of a receipt or purchase put right after its goods entered the stock
router.get('/documents/:id/price-corrections', authenticateToken, authorizePermission(PURCHASE_CORRECTION_PERMISSION), validate(correctionSheetSchema), asyncHandler(async (req, res) => {
  res.json(await correctionSheet(Number(req.params.id)));
}));

router.post('/documents/:id/price-corrections/preview', authenticateToken, authorizePermission(PURCHASE_CORRECTION_PERMISSION), validate(previewCorrectionSchema), asyncHandler(async (req, res) => {
  res.json(await previewCorrection(Number(req.params.id), req.body as PurchaseCorrectionInput, actorOf(req)));
}));

router.post('/documents/:id/price-corrections', authenticateToken, authorizePermission(PURCHASE_CORRECTION_PERMISSION), idempotency({ scope: 'documents' }), validate(recordCorrectionSchema), asyncHandler(async (req, res) => {
  res.status(201).json(await recordCorrection(Number(req.params.id), req.body as PurchaseCorrectionInput, actorOf(req)));
}));

export default router;
