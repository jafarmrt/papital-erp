import { Router } from 'express';
import { sheetWithoutAmounts } from '../lib/documents/purchaseReturn.js';
import { READ_PERMISSIONS } from '../lib/recordReadPermissions.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticateToken } from '../middleware/auth.js';
import { authorizePermission, can } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { purchaseReturnSheet } from '../services/documents/purchaseReturn/purchaseReturnSheet.js';
import { correctionSheetSchema } from './purchaseCorrections.schemas.js';

const router = Router();

// v12 (full review fixes, package 7): what of a receipt or purchase can go back to its supplier. The return itself is a
// document of the type `purchase_return` and is recorded with `POST /documents`
router.get('/documents/:id/purchase-return', authenticateToken, authorizePermission(...READ_PERMISSIONS.documentRecord), validate(correctionSheetSchema), asyncHandler(async (req, res) => {
  const sheet = await purchaseReturnSheet(Number(req.params.id));
  res.json(await can(req.user, ...READ_PERMISSIONS.documentCosts) ? sheet : sheetWithoutAmounts(sheet));
}));

export default router;
