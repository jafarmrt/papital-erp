import { EventEmitter } from 'node:events';
import type { NextFunction, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takenCountLimiter } from '../../middleware/takenCount';

/**
 * v12 phase 10f (delta review of #505, L-a and L-b): the count per visitor of the messages a form of the site TOOK.
 * Before it the library's `skipFailedRequests` did the counting: a send whose caller hung up before the answer was
 * forgotten though its message was kept, and a repeat of a taken request counted as a message.
 */
const HOUR = 3_600_000;
const limiter = () => takenCountLimiter({
  windowMs: HOUR, max: 3, keyOf: req => (req.headers['x-visitor'] ? String(req.headers['x-visitor']) : null),
  taken: res => res.statusCode === 201, message: 'too many', code: 'BUSY',
});

/** one request through the limiter; `answer(status)` finishes it, `hangUp()` closes it with no answer */
function arrive(handle: ReturnType<typeof limiter>, visitor: string | null) {
  const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {} as Record<string, string>, setHeader(name: string, value: string) { this.headers[name] = value; } });
  const next = vi.fn<(err?: unknown) => void>();
  handle({ headers: visitor === null ? {} : { 'x-visitor': visitor } } as unknown as Request, res as unknown as Response, next as NextFunction);
  const refused = next.mock.calls[0]?.[0] as { statusCode?: number; code?: string } | undefined;
  return {
    passed: next.mock.calls.length === 1 && refused === undefined, refused, retryAfter: res.headers['Retry-After'],
    answer: (status: number) => { res.statusCode = status; res.emit('finish'); res.emit('close'); },
    hangUp: () => { res.emit('close'); },
  };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-29T10:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('the count of what a route took, per caller', () => {
  it('lets a caller have so many taken in the window, then refuses with the time to wait', () => {
    const handle = limiter();
    for (let i = 0; i < 3; i++) { const one = arrive(handle, 'a'); expect(one.passed).toBe(true); one.answer(201); }
    vi.advanceTimersByTime(600_000);
    const fourth = arrive(handle, 'a');
    expect(fourth.passed).toBe(false);
    expect(fourth.refused).toMatchObject({ statusCode: 429, code: 'BUSY' });
    expect(fourth.retryAfter).toBe('3000');
    // another caller has a count of its own
    expect(arrive(handle, 'b').passed).toBe(true);
  });

  it('gives the place back for an answer that took nothing: a refusal, and a repeat of a request taken before', () => {
    const handle = limiter();
    for (const status of [422, 400, 404, 500, 200, 200, 422]) { const one = arrive(handle, 'a'); expect(one.passed, String(status)).toBe(true); one.answer(status); }
    for (let i = 0; i < 3; i++) { const one = arrive(handle, 'a'); expect(one.passed).toBe(true); one.answer(201); }
    expect(arrive(handle, 'a').passed).toBe(false);
  });

  it('keeps the place of a caller that hangs up before the answer: its message may well be kept', () => {
    const handle = limiter();
    for (let i = 0; i < 3; i++) { const one = arrive(handle, 'a'); expect(one.passed).toBe(true); one.hangUp(); }
    expect(arrive(handle, 'a').passed).toBe(false);
  });

  it('holds a place from the arrival, so requests that arrive together cannot all pass', () => {
    const handle = limiter();
    const together = Array.from({ length: 5 }, () => arrive(handle, 'a'));
    expect(together.map(one => one.passed)).toEqual([true, true, true, false, false]);
    // one of the three is refused by the route: its place is free again, once
    together[0].answer(422);
    const next = arrive(handle, 'a');
    expect(next.passed).toBe(true);
    expect(arrive(handle, 'a').passed).toBe(false);
    // a request the limiter itself refused holds no place to give back
    together[3].answer(429);
    expect(arrive(handle, 'a').passed).toBe(false);
  });

  it('starts again when the window ends, and an answer of the old window does not touch the new one', () => {
    const handle = limiter();
    const old = Array.from({ length: 3 }, () => arrive(handle, 'a'));
    old.slice(0, 2).forEach(one => one.answer(201));
    vi.advanceTimersByTime(HOUR);
    const fresh = Array.from({ length: 3 }, () => arrive(handle, 'a'));
    expect(fresh.map(one => one.passed)).toEqual([true, true, true]);
    old[2].answer(422);
    expect(arrive(handle, 'a').passed).toBe(false);
  });

  it('does not count a request that is nobody\'s', () => {
    const handle = limiter();
    for (let i = 0; i < 10; i++) { const one = arrive(handle, null); expect(one.passed).toBe(true); one.answer(201); }
  });

  it('forgets the callers whose window has ended once there are many', () => {
    const handle = limiter();
    for (let i = 0; i < 2100; i++) arrive(handle, `old-${i}`).answer(201);
    for (let i = 0; i < 3; i++) arrive(handle, 'a').answer(201);
    vi.advanceTimersByTime(HOUR);
    // the sweep runs on an arrival: the old caller's count is gone with its window either way, and nothing is refused
    expect(arrive(handle, 'new').passed).toBe(true);
    expect(arrive(handle, 'a').passed).toBe(true);
  });
});
