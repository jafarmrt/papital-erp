import type { Request, RequestHandler, Response } from 'express';
import { AppError } from '../errors/customErrors.js';

/**
 * v12 phase 10f (delta review of #505, L-a and L-b): a count per caller of the requests a route TOOK, in a fixed
 * window, in this process's memory (one server process, §9.1). The library's `skipFailedRequests` could not say it:
 * it also forgets a request whose caller hangs up before the answer (the write still commits), and it counts every
 * answer under 400, a repeat of a taken request among them.
 *
 * A request holds its place from the moment it arrives, so requests that arrive together cannot all pass, and gives
 * it back when the route ends its answer and the answer says the request was not taken, whether or not the caller is
 * still there to hear it (review of #514, L4: counted on `finish`, ten refusals nobody waited for closed the hour to
 * that caller). A request the route never answers keeps its place.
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

/** the entries past which the ones whose window has ended are dropped, at most once in a while */
const SWEEP_ABOVE = 2000;
const SWEEP_EVERY_MS = 60_000;

export function takenCountLimiter(options: TakenCountOptions): RequestHandler {
  const counts = new Map<string, { count: number; until: number }>();
  let sweptAt = 0;
  return (req, res, next) => {
    const key = options.keyOf(req);
    if (key === null) return next();
    const now = Date.now();
    if (counts.size > SWEEP_ABOVE && now - sweptAt >= SWEEP_EVERY_MS) {
      sweptAt = now;
      for (const [k, entry] of counts) if (entry.until <= now) counts.delete(k);
    }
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
    // the answer is the route's when it ends it: the status is set by then, and it is read once
    const end = res.end.bind(res) as (...args: unknown[]) => Response;
    let ended = false;
    res.end = ((...args: unknown[]) => {
      if (!ended) {
        ended = true;
        if (!options.taken(res)) held.count = Math.max(0, held.count - 1);
      }
      return end(...args);
    }) as Response['end'];
    return next();
  };
}
