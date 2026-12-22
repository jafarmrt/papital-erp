import crypto from 'crypto';
import type { Request, Response } from 'express';
import { getAuthCookieOptions, getJwtSecret } from '../../middleware/auth.js';

/**
 * Whether this browser has signed in to an account before, so an admin's sign-in from a new one can be told to the admins
 * (`securityNotices.ts`). The browser keeps a signed list of the accounts; a user-agent or an address is not used, because
 * one can be copied and the other changes every day. The cookie opens nothing: it is not a session, its key is derived apart
 * from the session tokens' key, and without it a sign-in works as before and only the notice is sent.
 */
export const KNOWN_DEVICE_COOKIE = 'known_device';
const KNOWN_DEVICE_SECONDS = 180 * 24 * 60 * 60;
/** the accounts one browser remembers, the last one first */
const MAX_ACCOUNTS = 5;

function sign(body: string): string {
  const key = crypto.createHmac('sha256', getJwtSecret()).update('known-device-v1').digest();
  return crypto.createHmac('sha256', key).update(body).digest('base64url');
}

/** `<user ids joined by ->.<expiry in seconds>.<signature>` */
export function knownDeviceToken(userIds: readonly number[], nowMs: number): string {
  const body = `${userIds.slice(0, MAX_ACCOUNTS).join('-')}.${Math.floor(nowMs / 1000) + KNOWN_DEVICE_SECONDS}`;
  return `${body}.${sign(body)}`;
}

/** the accounts of a presented token; none when it is absent, changed or out of date */
export function knownDeviceAccounts(token: unknown, nowMs: number): number[] {
  if (typeof token !== 'string' || token.length > 200) return [];
  const [ids, expiry, signature, extra] = token.split('.');
  if (!ids || !expiry || !signature || extra !== undefined) return [];
  const expected = Buffer.from(sign(`${ids}.${expiry}`));
  const presented = Buffer.from(signature);
  if (presented.length !== expected.length || !crypto.timingSafeEqual(presented, expected)) return [];
  if (!(Number(expiry) * 1000 > nowMs)) return [];
  return ids.split('-').map(Number).filter(id => Number.isSafeInteger(id) && id > 0);
}

export function isKnownDevice(req: Request, userId: number): boolean {
  return knownDeviceAccounts(req.cookies?.[KNOWN_DEVICE_COOKIE], Date.now()).includes(userId);
}

/** This browser has signed in to the account; kept for 180 days after its last sign-in */
export function rememberDevice(req: Request, res: Response, userId: number): void {
  const others = knownDeviceAccounts(req.cookies?.[KNOWN_DEVICE_COOKIE], Date.now()).filter(id => id !== userId);
  res.cookie(KNOWN_DEVICE_COOKIE, knownDeviceToken([userId, ...others], Date.now()), getAuthCookieOptions(req, KNOWN_DEVICE_SECONDS));
}
