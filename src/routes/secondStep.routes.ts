import { Router } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { confirmSecondStep, readSecondStep, startSecondStep, turnOffOwnSecondStep } from '../services/auth/secondStep.service.js';

/**
 * The second sign-in step of the signed-in user, from the profile (full review, package 1). Login only: every route is about the
 * user's own account; another user's step is read and turned off at `/users/:id/second-step` (`users.manage`).
 */
const router = Router();
router.use(authenticateToken);

const password = z.string().min(1, 'رمز عبور الزامی است');
const code = z.string().min(1, 'کد شش‌رقمی را وارد کنید').max(20);

router.get('/auth/second-step', asyncHandler(async (req, res) => {
  res.json(await readSecondStep(Number(req.user?.id)));
}));

router.post('/auth/second-step/start', validate(z.object({ body: z.object({ password }).strict() })), asyncHandler(async (req, res) => {
  // the key is in this answer alone: no cache of the browser or of a proxy keeps it
  res.setHeader('Cache-Control', 'no-store');
  res.json(await startSecondStep(req, req.body.password));
}));

router.post('/auth/second-step/confirm', validate(z.object({ body: z.object({ code }).strict() })), asyncHandler(async (req, res) => {
  res.json(await confirmSecondStep(req, req.body.code));
}));

router.post('/auth/second-step/turn-off', validate(z.object({ body: z.object({ password, code }).strict() })), asyncHandler(async (req, res) => {
  res.json(await turnOffOwnSecondStep(req, req.body.password, req.body.code));
}));

export default router;
