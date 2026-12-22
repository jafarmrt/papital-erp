import type { Request } from 'express';
import { and, eq } from 'drizzle-orm';
import type { DbTransaction } from '../../db/drizzle.js';
import { personnel, users } from '../../db/schema.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import {
  ACCOUNT_CHANGED_MESSAGE, ACCOUNT_CLOSE_FORBIDDEN_MESSAGE, ACCOUNT_CLOSE_NEEDS_END_MESSAGE, ACCOUNT_CLOSE_OWN_MESSAGE,
  ACCOUNT_CLOSE_UNTICK, PERSONNEL_ACCOUNT_CLOSE_PERMISSION,
} from '../../lib/personnel/personnelAccountClose.js';
import { serviceEndOf } from '../../lib/personnel/employmentEnd.js';
import { can } from '../../middleware/authorize.js';
import { refuseTokenGrace } from '../auth/tokenVersionGrace.js';
import { closeUserAccount, type AccountCloseReason } from '../users/userAccountClose.js';

export interface ClosedAccount { id: number; username: string }

const withUntick = (message: string) => `${message.replace(/[.\s]+$/, '')}. ${ACCOUNT_CLOSE_UNTICK}`;

/** Closing the linked account may be asked only by a holder of «مدیریت کاربران» */
export async function assertMayCloseLinkedAccount(req: Request): Promise<void> {
  refuseTokenGrace(req);
  if (!(await can(req.user, PERSONNEL_ACCOUNT_CLOSE_PERMISSION))) {
    throw new ForbiddenError(ACCOUNT_CLOSE_FORBIDDEN_MESSAGE, undefined, 'PERSONNEL_ACCOUNT_CLOSE_FORBIDDEN');
  }
}

/** … and with an edit only when the saved status is «قطع همکاری» */
export async function assertMayCloseLeaverAccount(req: Request, employmentStatus: string | null | undefined): Promise<void> {
  await assertMayCloseLinkedAccount(req);
  if (serviceEndOf({ employmentStatus }).kind === 'open') throw new ValidationError(ACCOUNT_CLOSE_NEEDS_END_MESSAGE, undefined, 'PERSONNEL_ACCOUNT_CLOSE_NEEDS_END');
}

/**
 * Closes the linked account in the person's own transaction, so the two are saved together or not at all. Called before the
 * personnel row is locked, in the order of the link change (the user first, then the person). Null when the person has no
 * account or it is already closed. A refusal of the users page's rules also says how to go on without the close.
 */
export async function closeLeaverAccount(tx: DbTransaction, req: Request, userId: number | null, reason: AccountCloseReason): Promise<ClosedAccount | null> {
  if (userId === null) return null;
  if (Number(req.user?.id) === userId) throw new ConflictError(withUntick(ACCOUNT_CLOSE_OWN_MESSAGE), undefined, 'PERSONNEL_ACCOUNT_CLOSE_OWN');
  const [live] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, userId), eq(users.isDeleted, 0)));
  if (!live) return null;
  try {
    return await closeUserAccount(tx, req, userId, reason);
  } catch (err) {
    // closed by someone else between the read above and the account's lock: already closed is no error
    if (err instanceof NotFoundError) return null;
    if (err instanceof ForbiddenError) throw new ForbiddenError(withUntick(err.message), err.details, err.code);
    if (err instanceof ConflictError) throw new ConflictError(withUntick(err.message), err.details, err.code);
    throw err;
  }
}

/**
 * The same for a file being deleted. `accountId` is the account the user was asked about: the page's row may be older than
 * a change of the link, and another account is never closed in its place.
 */
export async function closeDeletedFileAccount(tx: DbTransaction, req: Request, personnelId: number, accountId: number): Promise<ClosedAccount | null> {
  const [person] = await tx.select({ userId: personnel.userId, fullName: personnel.fullName })
    .from(personnel).where(and(eq(personnel.id, personnelId), eq(personnel.isDeleted, 0)));
  if (!person) throw new NotFoundError('اطلاعات پرسنل مورد نظر یافت نشد');
  assertSameLinkedAccount(person.userId, accountId);
  return closeLeaverAccount(tx, req, accountId, { personnelId, personnelName: person.fullName ?? '', event: 'personnel_deleted' });
}

export function assertSameLinkedAccount(linkedUserId: number | null, accountId: number): void {
  if (linkedUserId !== accountId) throw new ConflictError(ACCOUNT_CHANGED_MESSAGE, undefined, 'PERSONNEL_ACCOUNT_CHANGED');
}
