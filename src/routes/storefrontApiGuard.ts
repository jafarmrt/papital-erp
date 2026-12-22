import type { NextFunction, Request, RequestHandler, Response } from 'express';
import rateLimit, { MemoryStore, ipKeyGenerator } from 'express-rate-limit';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { NotFoundError, UnauthorizedError } from '../errors/customErrors.js';
import { isStorefrontApiKey, isStorefrontEnabled } from '../services/storefront/storefrontSettings.service.js';

const STOREFRONT_API_REQUESTS_PER_MINUTE = 1200;

const limitStore = new MemoryStore();
/** the site's tests all come from one address, more of them in a minute than one site sends: each starts its own count */
export const resetStorefrontApiLimitForTests = (): Promise<void> => limitStore.resetAll();

const limiter = rateLimit({
  windowMs: 60_000,
  max: STOREFRONT_API_REQUESTS_PER_MINUTE,
  store: limitStore,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `storefront:${ipKeyGenerator(req.ip || req.socket?.remoteAddress || '127.0.0.1')}`,
  validate: { xForwardedForHeader: false, keyGeneratorIpFallback: false },
});

const requireStorefrontKey = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  // off by default (shared repository rule: a new storefront feature merges switched off): every route is the same 404
  if (!(await isStorefrontEnabled())) throw new NotFoundError('پیدا نشد');
  const header = String(req.headers.authorization ?? '');
  const presented = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  if (!(await isStorefrontApiKey(presented))) throw new UnauthorizedError('کلید برنامه سایت پذیرفته نشد.');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const checkedRequests = new WeakSet<Request>();

/**
 * The limit and the key of every route of the Storefront API (`storefrontApi.routes.ts`). The body reader
 * (`src/middleware/requestBody.ts`) asks it first for a larger body, so a request is counted and checked once.
 */
export const storefrontApiGuard: RequestHandler = (req, res, next) => {
  if (checkedRequests.has(req)) return next();
  limiter(req, res, (limited?: unknown) => (limited ? next(limited) : requireStorefrontKey(req, res, (refused?: unknown) => {
    if (!refused) checkedRequests.add(req);
    next(refused);
  })));
};
