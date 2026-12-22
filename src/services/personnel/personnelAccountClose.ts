import type { Request } from 'express';
import { and, eq } from 'drizzle-orm';
import type { DbTransaction } from '../../db/drizzle.js';
import { users } from '../../db/schema.js';
import { ConflictError, ForbiddenError, ValidationError } from '../../errors/customErrors.js';
import {
  ACCOUNT_CLOSE_FORBIDDEN_MESSAGE, ACCOUNT_CLOSE_NEEDS_END_MESSAGE, ACCOUNT_CLOSE_OWN_MESSAGE, PERSONNEL_ACCOUNT_CLOSE_PERMISSION,
} from '../../lib/personnel/personnelAccountClose.js';
import { serviceEndOf } from '../../lib/personnel/employmentEnd.js';
import { can } from '../../middleware/authorize.js';
import { refuseTokenGrace } from '../auth/tokenVersionGrace.js';
import { closeUserAccount, type AccountCloseReason } from '../users/userAccountClose.js';

export interface ClosedAccount { id: number; username: string }

/** «بستن حساب ورود» may be asked only by a holder of «مدیریت کاربران», for a person whose saved status is «قطع همکاری» */
export async function assertMayCloseLeaverAccount(req: Request, employmentStatus: string | null | undefined): Promise<void> {
  refuseTokenGrace(req);
  if (!(await can(req.user, PERSONNEL_ACCOUNT_CLOSE_PERMISSION))) {
    throw new ForbiddenError(ACCOUNT_CLOSE_FORBIDDEN_MESSAGE, undefined, 'PERSONNEL_ACCOUNT_CLOSE_FORBIDDEN');
  }
  if (serviceEndOf({ employmentStatus }).kind === 'open') throw new ValidationError(ACCOUNT_CLOSE_NEEDS_END_MESSAGE, undefined, 'PERSONNEL_ACCOUNT_CLOSE_NEEDS_END');
}

/**
 * Closes the linked account in the person's own transaction, so the two are saved together or not at all. Called before the
 * personnel row is locked, in the order of the link change (the user first, then the person). Null when the person has no
 * account or it is already closed.
 */
export async function closeLeaverAccount(tx: DbTransaction, req: Request, userId: number | null, reason: AccountCloseReason): Promise<ClosedAccount | null> {
  if (userId === null) return null;
  if (Number(req.user?.id) === userId) throw new ConflictError(ACCOUNT_CLOSE_OWN_MESSAGE, undefined, 'PERSONNEL_ACCOUNT_CLOSE_OWN');
  const [live] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, userId), eq(users.isDeleted, 0)));
  return live ? closeUserAccount(tx, req, userId, reason) : null;
}
