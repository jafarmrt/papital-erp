import crypto from 'node:crypto';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { userSecondSteps, users } from '../../db/schema.js';
import { logActivity } from '../../lib/auditLogger.js';
import { SYSTEM_ADMIN_ROLE } from '../../lib/permissions/permissionCatalog.js';
import { notifyAdmins } from '../notifications/securityNotices.js';
import { lockSystemAdminSet } from '../users/lastAdminGuard.js';
import { hashPassword } from '../users/userAccount.service.js';
import { clearSecondStep } from './secondStep.service.js';

/**
 * The way back for a system admin who can no longer sign in (a forgotten password, a lost phone) when no other admin can help:
 * `npm run users:reset-admin` on the server itself. It gives the account a temporary password, turns its second step off, clears
 * its lock and signs its devices out, with an audit row and a notice to every admin. Only a live system admin account; any other
 * user is reset by an admin on the users page.
 */
export interface AdminAccount { id: number; username: string; secondStep: boolean; locked: boolean }

export async function listAdminAccounts(): Promise<AdminAccount[]> {
  const rows = await orm.select({ id: users.id, username: users.username, lockedUntil: users.lockedUntil, stepOf: userSecondSteps.userId })
    .from(users)
    .leftJoin(userSecondSteps, and(eq(userSecondSteps.userId, users.id), isNotNull(userSecondSteps.enabledAt)))
    .where(and(eq(users.role, SYSTEM_ADMIN_ROLE), eq(users.isDeleted, 0)))
    .orderBy(asc(users.id));
  return rows.map(r => ({
    id: r.id, username: r.username, secondStep: r.stepOf !== null, locked: Boolean(r.lockedUntil) && new Date(String(r.lockedUntil)).getTime() > Date.now(),
  }));
}

/** letters and digits that are not mistaken for one another when read from a terminal */
const TEMPORARY_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const temporaryPassword = () => Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => TEMPORARY_LETTERS[crypto.randomInt(TEMPORARY_LETTERS.length)]).join('')).join('-');

export interface AdminReset { username: string; password: string; secondStepWasOn: boolean }

/**
 * The temporary password, shown once by the command and stored only as its hash. A username is taken as it is written, else in
 * another letter case when only one account fits; null = no live system admin has it, 'several' = more than one account fits.
 */
export async function resetAdminAccess(username: string): Promise<AdminReset | 'several' | null> {
  const password = temporaryPassword();
  const hash = await hashPassword(password);
  return orm.transaction(async (tx) => {
    await lockSystemAdminSet(tx);
    const fits = await tx.select({ id: users.id, username: users.username, fullName: users.fullName }).from(users)
      .where(and(eq(sql`lower(btrim(${users.username}))`, username.trim().toLowerCase()), eq(users.role, SYSTEM_ADMIN_ROLE), eq(users.isDeleted, 0)))
      .orderBy(asc(users.id)).for('no key update');
    const admin = fits.find(a => a.username === username.trim()) ?? fits[0];
    if (!admin) return null;
    if (fits.length > 1 && admin.username !== username.trim()) return 'several';
    await tx.update(users).set({
      password: hash, mustResetPassword: 1, tokenVersion: sql`COALESCE(${users.tokenVersion}, 0) + 1`,
      failedLoginCount: 0, lockedUntil: null, lastFailedLoginAt: null,
    }).where(eq(users.id, admin.id));
    const secondStepWasOn = await clearSecondStep(tx, admin.id);
    await logActivity({
      tx, action: 'UPDATE', entity: 'کاربران سیستم', entityId: admin.id,
      description: `ورود مدیر سامانه ${admin.fullName || admin.username} با دستور روی سرور بازنشانی شد (رمز موقت${secondStepWasOn ? '، خاموش شدن ورود دومرحله‌ای' : ''})`,
      details: { userId: admin.id, username: admin.username, method: 'دستور روی سرور', mustResetPassword: true, sessionsEnded: true, secondStep: secondStepWasOn ? 'off' : 'unchanged' },
    });
    await notifyAdmins(tx, 'admin_server_reset');
    return { username: admin.username, password, secondStepWasOn };
  });
}
