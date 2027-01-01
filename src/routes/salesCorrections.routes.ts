import { Router, type Request, type RequestHandler } from 'express';
import { extractClientIp } from '../lib/auditLogger.js';
import { actorDisplayName } from '../lib/auth/actorDisplayName.js';
import { SALES_CORRECTION_PERMISSION, type SalesCorrectionInput } from '../lib/documents/salesCorrection.js';
import { updateRequestContext } from '../lib/requestContext.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticateToken } from '../middleware/auth.js';
import { authorizePermission } from '../middleware/authorize.js';
import { idempotency } from '../middleware/idempotency.js';
import { validate } from '../middleware/validate.js';
import { previewSalesCorrection, recordSalesCorrection, salesCorrectionSheet } from '../services/documents/salesCorrection/salesCorrection.service.js';
import type { SalesCorrectionActor } from '../services/documents/salesCorrection/salesCorrectionWrite.js';
import { previewSalesCorrectionSchema, recordSalesCorrectionSchema, salesCorrectionSheetSchema } from './salesCorrections.schemas.js';

const router = Router();

const actorOf = (req: Request): SalesCorrectionActor => ({
  userId: req.user?.id ?? null, username: req.user?.username ?? 'سیستم', fullName: actorDisplayName(req.user, 'کاربر سامانه'), ipAddress: extractClientIp(req),
});

/** what follows only shows an outcome and writes nothing */
const asPreview: RequestHandler = (_req, _res, next) => {
  updateRequestContext({ previewOnly: true });
  next();
};

// v12 request 9: the price of a final sales invoice put right by a correction of its own
router.get('/documents/:id/sales-corrections', authenticateToken, authorizePermission(SALES_CORRECTION_PERMISSION), validate(salesCorrectionSheetSchema), asyncHandler(async (req, res) => {
  res.json(await salesCorrectionSheet(Number(req.params.id)));
}));

router.post('/documents/:id/sales-corrections/preview', authenticateToken, asPreview, authorizePermission(SALES_CORRECTION_PERMISSION), validate(previewSalesCorrectionSchema), asyncHandler(async (req, res) => {
  res.json(await previewSalesCorrection(Number(req.params.id), req.body as SalesCorrectionInput));
}));

router.post('/documents/:id/sales-corrections', authenticateToken, authorizePermission(SALES_CORRECTION_PERMISSION), idempotency({ scope: 'documents' }), validate(recordSalesCorrectionSchema), asyncHandler(async (req, res) => {
  res.status(201).json(await recordSalesCorrection(Number(req.params.id), req.body as SalesCorrectionInput, actorOf(req)));
}));

export default router;
