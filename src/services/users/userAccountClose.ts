import type { Request } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import type { DbTransaction } from '../../db/drizzle.js';
import { userMessengerLinks, users } from '../../db/schema.js';
import { ConflictError, NotFoundError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { assertManageableAccount, grantorPermissions } from './grantBoundary.js';
import { SYSTEM_ADMIN_ROLE, assertAnotherActiveAdmin, assertMayTouchAdminAccounts, lockSystemAdminSet } from './lastAdminGuard.js';

/** the person whose employment ended or whose file was deleted, when the account closes with that */
export interface AccountCloseReason { personnelId: number; personnelName: string; event: 'employment_ended' | 'personnel_deleted' }

/**
 * Closes a user's account inside the caller's transaction: the reversible soft delete of the users page (`deleteUser`)
 * and of a person's end of employment (`personnelAccountClose.ts`), under one set of rules: never one's own account, an
 * admin's only by an admin, none stronger than the closer's own, never the last admin. Every session ends at once (token
 * version) and the messenger links close. After the commit the caller drops the account's cache (`invalidateUserAuthCache`).
 */
export async function closeUserAccount(tx: DbTransaction, req: Request, targetUserId: number, reason?: AccountCloseReason): Promise<{ id: number; username: string }> {
  // V9-2.2: ممنوعیت حذف حساب خودی
  if (req.user?.id && Number(req.user.id) === targetUserId) throw new ConflictError('حذف حساب کاربری خودی مجاز نیست.');
  // v9.0.75 (TD-524): همان قفل مجموعه مدیران ویرایش، پیش از قفل ردیف
  await lockSystemAdminSet(tx);
  // «no key update»: excludes every other save of the account, yet lets a row that only refers to it (a notice, an audit
  // row) be written meanwhile, so a save of the person that waits behind this one never deadlocks with it
  const [user] = await tx.select().from(users).where(eq(users.id, targetUserId)).for('no key update');
  if (!user || user.isDeleted === 1) throw new NotFoundError('کاربر یافت نشد');
  assertMayTouchAdminAccounts(req.user?.role, [user.role]);
  // v9.0.129 (TD-520، ت۳): حسابی که نقشش مجوزی بیش از حذف‌کننده دارد حذف نمی‌شود
  await assertManageableAccount(tx, await grantorPermissions(req.user?.role, tx), user.role ?? '');
  // ممنوعیت حذف آخرین مدیر فعال سیستم (قفل‌شدن سامانه)
  if (user.role === SYSTEM_ADMIN_ROLE) await assertAnotherActiveAdmin(tx, targetUserId, 'delete');

  // Soft-Delete + ابطال فوری تمام نشست‌های فعال (افزایش tokenVersion)
  await tx.update(users).set({ isDeleted: 1, tokenVersion: (user.tokenVersion || 0) + 1 }).where(eq(users.id, targetUserId));
  // v10.1.41: a deleted user's Bale and Telegram links close with the account, so no notice reaches their chat
  const closedMessengerLinks = await tx.update(userMessengerLinks)
    .set({ isActive: 0, unlinkedAt: sql`now()`, unlinkReason: 'user_deleted' })
    .where(and(eq(userMessengerLinks.userId, targetUserId), eq(userMessengerLinks.isActive, 1)))
    .returning({ id: userMessengerLinks.id });

  const because = !reason ? ''
    : `؛ همراه ${reason.event === 'employment_ended' ? 'پایان همکاری' : 'حذف پرونده'} پرسنل «${reason.personnelName}»`;
  await logActivity({
    req,
    tx,
    action: 'DELETE',
    entity: 'کاربران سیستم',
    entityId: targetUserId,
    description: `حذف کاربر "${user.fullName || user.username}" (نام کاربری: ${user.username}، نقش: ${user.role ?? ''})${because}`,
    details: {
      before: { id: targetUserId, username: user.username, fullName: user.fullName, role: user.role ?? '' },
      softDeleted: true,
      sessionsRevoked: true,
      closedMessengerLinkIds: closedMessengerLinks.map(l => l.id),
      ...(reason ? { closedWith: { event: reason.event, personnelId: reason.personnelId } } : {}),
      deletedAt: new Date().toISOString(),
    },
  });
  return { id: targetUserId, username: user.username };
}
