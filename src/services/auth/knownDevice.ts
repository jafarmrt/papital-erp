import type { Request, Response } from 'express';
import { inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { userSessions } from '../../db/schema.js';
import { getAuthCookieOptions } from '../../middleware/auth.js';
import { ENDED_SESSION_RETENTION_DAYS } from './sessionPurge.js';

/**
 * Whether this browser has signed in to an account before, so an admin's sign-in from a new one can be told to the admins
 * (`securityNotices.ts`). The browser keeps the session keys (`user_sessions.sid`) of its last sign-ins; a user-agent or an
 * address is not used, because one can be copied and the other changes every day. The rows say the rest: a session that ended
 * by itself or with «خروج» leaves the browser known, one that was closed from the profile or by an admin does not, nor does
 * one from before a new password or «بستن دستگاه‌های دیگر» (the token version). The cookie opens nothing: a session key is
 * not a token, and without it a sign-in works as before and only the notice is sent.
 */
export const KNOWN_DEVICE_COOKIE = 'known_device';
/** the row of a session is kept this long after it ended, so the browser could not be known longer */
const KNOWN_DEVICE_SECONDS = ENDED_SESSION_RETENTION_DAYS * 24 * 60 * 60;
/** the accounts one browser remembers, the last one first */
const MAX_ACCOUNTS = 5;
const SESSION_KEY = /^[0-9a-f]{48}$/;

export interface DeviceAccount { id: number; tokenVersion: number | null }
interface KnownDevice { known: boolean; otherAccounts: string[] }

/** `known`: the browser has signed in to this account; `otherAccounts`: the session keys it keeps for others */
export async function readKnownDevice(req: Request, account: DeviceAccount): Promise<KnownDevice> {
  const sent = String(req.cookies?.[KNOWN_DEVICE_COOKIE] ?? '').split('.').filter(key => SESSION_KEY.test(key)).slice(0, MAX_ACCOUNTS);
  if (sent.length === 0) return { known: false, otherAccounts: [] };
  const rows = await orm.select({
    sid: userSessions.sid, userId: userSessions.userId, tokenVersion: userSessions.tokenVersion, revokeReason: userSessions.revokeReason,
  }).from(userSessions).where(inArray(userSessions.sid, sent));
  return {
    known: rows.some(row => row.userId === account.id && row.tokenVersion === (account.tokenVersion || 0) && ['', 'logout'].includes(row.revokeReason)),
    otherAccounts: sent.filter(key => rows.some(row => row.sid === key && row.userId !== account.id)),
  };
}

/** Keeps the session of this sign-in as the one the browser is known by for its account */
export function rememberDevice(req: Request, res: Response, sid: string, otherAccounts: readonly string[] = []): void {
  res.cookie(KNOWN_DEVICE_COOKIE, [sid, ...otherAccounts].slice(0, MAX_ACCOUNTS).join('.'), getAuthCookieOptions(req, KNOWN_DEVICE_SECONDS));
}
