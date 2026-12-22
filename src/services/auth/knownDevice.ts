import crypto from 'crypto';
import type { Request, Response } from 'express';
import { getAuthCookieOptions, getJwtSecret } from '../../middleware/auth.js';

/**
 * Whether this browser has signed in to an account before, so an admin's sign-in from a new one can be told to the admins
 * (`securityNotices.ts`). The browser keeps a signed list of the accounts; a user-agent or an address is not used, because
 * one can be copied and the other changes every day. Each account stands with its token version, so what signs its other
 * devices out (a new password, «بستن دستگاه‌های دیگر») makes them new again. The cookie opens nothing: it is not a session,
 * its key is derived apart from the session tokens' key, and without it a sign-in works as before and only the notice is sent.
 */
export const KNOWN_DEVICE_COOKIE = 'known_device';
const KNOWN_DEVICE_SECONDS = 180 * 24 * 60 * 60;
/** the accounts one browser remembers, the last one first */
const MAX_ACCOUNTS = 5;

export interface KnownAccount { id: number; tokenVersion: number | null }

function sign(body: string): string {
  const key = crypto.createHmac('sha256', getJwtSecret()).update('known-device-v1').digest();
  return crypto.createHmac('sha256', key).update(body).digest('base64url');
}

/** `<user id>_<token version>` of each account joined by `-`, then `.<expiry in seconds>.<signature>` */
export function knownDeviceToken(accounts: readonly KnownAccount[], nowMs: number): string {
  const list = accounts.slice(0, MAX_ACCOUNTS).map(a => `${a.id}_${a.tokenVersion || 0}`).join('-');
  const body = `${list}.${Math.floor(nowMs / 1000) + KNOWN_DEVICE_SECONDS}`;
  return `${body}.${sign(body)}`;
}

/** the accounts of a presented token; none when it is absent, changed or out of date */
export function knownDeviceAccounts(token: unknown, nowMs: number): KnownAccount[] {
  if (typeof token !== 'string' || token.length > 300) return [];
  const [list, expiry, signature, extra] = token.split('.');
  if (!list || !expiry || !signature || extra !== undefined) return [];
  const expected = Buffer.from(sign(`${list}.${expiry}`));
  const presented = Buffer.from(signature);
  if (presented.length !== expected.length || !crypto.timingSafeEqual(presented, expected)) return [];
  if (!(Number(expiry) * 1000 > nowMs)) return [];
  return list.split('-').map((pair) => {
    const [id, tokenVersion] = pair.split('_').map(Number);
    return { id, tokenVersion };
  });
}

const accountsOf = (req: Request) => knownDeviceAccounts(req.cookies?.[KNOWN_DEVICE_COOKIE], Date.now());

export function isKnownDevice(req: Request, account: KnownAccount): boolean {
  return accountsOf(req).some(a => a.id === account.id && a.tokenVersion === (account.tokenVersion || 0));
}

/** This browser has signed in to the account; kept for 180 days after its last sign-in */
export function rememberDevice(req: Request, res: Response, account: KnownAccount): void {
  const others = accountsOf(req).filter(a => a.id !== account.id);
  res.cookie(KNOWN_DEVICE_COOKIE, knownDeviceToken([account, ...others], Date.now()), getAuthCookieOptions(req, KNOWN_DEVICE_SECONDS));
}

/** The account's token version went up and this device keeps its session: a browser that knew the account still does */
export function keepDeviceKnown(req: Request, res: Response, account: KnownAccount): void {
  if (accountsOf(req).some(a => a.id === account.id)) rememberDevice(req, res, account);
}
