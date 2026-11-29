import type { Request, RequestHandler, Response } from 'express';
import { AppError } from '../errors/customErrors.js';

/**
 * v12 phase 10f (delta review of #505, L-a and L-b): a count per caller of the requests a route TOOK, in a fixed
 * window, in this process's memory (one server process, §9.1). The library's `skipFailedRequests` could not say it:
 * it also forgets a request whose caller hangs up before the answer (the write still commits), and it counts every
 * answer under 400, a repeat of a taken request among them.
 *
 * A request holds its place from the moment it arrives, so requests that arrive together cannot all pass, and gives
 * it back only when its answer is finished and says it was not taken. A caller that hangs up keeps its place.
 */
export interface TakenCountOptions {
  windowMs: number;
  max: number;
  /** whom the request is counted for; null = not counted */
  keyOf: (req: Request) => string | null;
  /** whether a finished answer says the request was taken */
  taken: (res: Response) => boolean;
  message: string;
  code: string;
}

/** the entries past which the ones whose window has ended are dropped */
const SWEEP_ABOVE = 2000;

export function takenCountLimiter(options: TakenCountOptions): RequestHandler {
  const counts = new Map<string, { count: number; until: number }>();
  return (req, res, next) => {
    const key = options.keyOf(req);
    if (key === null) return next();
    const now = Date.now();
    if (counts.size > SWEEP_ABOVE) for (const [k, entry] of counts) if (entry.until <= now) counts.delete(k);
    let entry = counts.get(key);
    if (!entry || entry.until <= now) {
      entry = { count: 0, until: now + options.windowMs };
      counts.set(key, entry);
    }
    if (entry.count >= options.max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.until - now) / 1000))));
      return next(new AppError(options.message, 429, options.code));
    }
    entry.count += 1;
    const held = entry;
    res.once('finish', () => {
      if (!options.taken(res)) held.count = Math.max(0, held.count - 1);
    });
    return next();
  };
}
