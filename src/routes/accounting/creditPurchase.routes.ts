/**
 * v12 request 20: «خرید نسیه» (a purchase on credit with no warehouse receipt) and goods of a supplier a colleague paid from
 * their own pocket (AGENTS.md §11). `authenticateToken` runs before this router in src/routes/accounting.routes.ts.
 */
import { Router } from 'express';
import type { Request } from 'express';
import type { z } from 'zod';
import { authorizePermission } from '../../middleware/authorize.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import { idempotency } from '../../middleware/idempotency.js';
import { validate } from '../../middleware/validate.js';
import { createColleaguePurchase } from '../../services/accounting/treasury/colleaguePurchase.service.js';
import { createCreditPurchase, listCreditPurchases, voidCreditPurchase } from '../../services/accounting/treasury/creditPurchase.service.js';
import { purchaseAccounts } from '../../services/accounting/treasury/pettyCashExpense.service.js';
import { colleaguePurchaseSchema, creditPurchaseListSchema, creditPurchaseSchema, creditPurchaseVoidSchema } from './creditPurchase.schemas.js';
import { assertSettlementDocumentsReadable } from './settlementReadGuard.js';

const router = Router();
const actorOf = (req: Request) => ({ userId: req.user?.id, username: req.user?.fullName || req.user?.username, audit: { req, userFullName: req.user?.fullName } });

// the accounts a purchase on credit and a colleague's own expense take: expense, cost of sales or a fixed asset
router.get('/accounting/treasury/purchase-accounts', authorizePermission('accounting.treasury'), asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await purchaseAccounts() });
}));

router.get('/accounting/treasury/credit-purchases', authorizePermission('accounting.treasury'), validate(creditPurchaseListSchema), asyncHandler(async (req, res) => {
  const query = req.query as { supplierId?: string; limit?: string };
  res.json({ success: true, data: await listCreditPurchases({ supplierId: query.supplierId ? Number(query.supplierId) : undefined, limit: query.limit ? Number(query.limit) : undefined }) });
}));

router.post('/accounting/treasury/credit-purchases', authorizePermission('accounting.treasury'), idempotency({ scope: 'treasury' }), validate(creditPurchaseSchema), asyncHandler(async (req, res) => {
  const body = req.body as z.infer<typeof creditPurchaseSchema>['body'];
  res.status(201).json(await createCreditPurchase({ ...body, amount: body.amount ?? '', ...actorOf(req) }));
}));

router.post('/accounting/treasury/credit-purchases/:id/void', authorizePermission('accounting.treasury'), idempotency({ scope: 'treasury' }), validate(creditPurchaseVoidSchema), asyncHandler(async (req, res) => {
  const body = req.body as z.infer<typeof creditPurchaseVoidSchema>['body'];
  res.json(await voidCreditPurchase(Number(req.params.id), { reason: body.reason, ...actorOf(req) }));
}));

router.post('/accounting/treasury/colleague-purchases', authorizePermission('accounting.treasury'), idempotency({ scope: 'treasury' }), validate(colleaguePurchaseSchema), asyncHandler(async (req, res) => {
  await assertSettlementDocumentsReadable(req.user);
  const body = req.body as z.infer<typeof colleaguePurchaseSchema>['body'];
  res.status(201).json(await createColleaguePurchase({
    ...body, amount: body.amount ?? '', allocations: body.allocations.map(part => ({ ...part, amount: Number(part.amount) })), ...actorOf(req),
  }));
}));

export default router;
