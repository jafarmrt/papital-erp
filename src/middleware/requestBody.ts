import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { PUBLIC_BODY_BYTES, SETUP_BODY_LIMIT, WEBHOOK_BODY_LIMIT, bodyReadPlan } from '../lib/requestBodyPlan.js';
import { assertSetupToken } from '../services/auth/setupToken.js';
import { asyncHandler } from './asyncHandler.js';
import { requestSession } from './auth.js';

/**
 * Reads the JSON and form bodies of the API by who sends them (`bodyReadPlan`): up to 64 KB from anyone; more only from a
 * signed-in user (5 MB, or 14 MB on the save routes with attachments), from the site app with its key, or for the first
 * setup with its token (1 MB, the logo). The shop's webhook is kept as raw bytes that its route parses after the
 * signature. A larger body without one of these is answered 401 before any of it is read, the answer its route would
 * give. File uploads of the media library stream inside their own route.
 */
export interface RequestBodyOptions {
  /** the Storefront API's own limit and key check */
  siteAppGuard: RequestHandler;
  /** the ordinary limit of a signed-in user, and the larger one of the routes `takesAttachments` names */
  standardLimit: string;
  attachmentLimit: string;
  takesAttachments: (method: string, path: string) => boolean;
}

export function requestBodyReader({ siteAppGuard, standardLimit, attachmentLimit, takesAttachments }: RequestBodyOptions): RequestHandler {
  const parsers = (limit: string | number): RequestHandler[] => [express.json({ limit }), express.urlencoded({ extended: true, limit })];
  const small = parsers(PUBLIC_BODY_BYTES);
  const setup = parsers(SETUP_BODY_LIMIT);
  const standard = parsers(standardLimit);
  const attachments = parsers(attachmentLimit);
  const rawWebhook = express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT });

  const read = ([json, form]: RequestHandler[], req: Request, res: Response, next: NextFunction) => {
    // a client that left while the session or key was looked up: the parsers would pass it on as if it had no body
    if (req.destroyed) return next(Object.assign(new Error('request aborted'), { type: 'request.aborted' }));
    json(req, res, (err?: unknown) => (err ? next(err) : form(req, res, next)));
  };

  return asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
    switch (bodyReadPlan(req.method, req.path || '', req.headers)) {
      case 'none':
        return next();
      case 'webhook':
        return rawWebhook(req, res, next);
      case 'small':
        return read(small, req, res, next);
      case 'setup':
        assertSetupToken(String(req.headers['x-setup-token'] ?? '').trim(), req.ip);
        return read(setup, req, res, next);
      case 'site_app':
        return siteAppGuard(req, res, (err?: unknown) => (err ? next(err) : read(standard, req, res, next)));
      case 'session': {
        const session = await requestSession(req);
        if (!session.ok) return res.status(session.status).json({ error: session.error });
        return read(takesAttachments(req.method, req.path) ? attachments : standard, req, res, next);
      }
    }
  });
}
