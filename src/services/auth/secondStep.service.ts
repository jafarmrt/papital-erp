import type { Request } from 'express';
import { and, eq, isNotNull, lt, sql } from 'drizzle-orm';
import { orm, type DbTransaction } from '../../db/drizzle.js';
import { userSecondSteps, users } from '../../db/schema.js';
import { AppError, BadRequestError, ConflictError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import {
  SECOND_STEP_NOT_STARTED, SECOND_STEP_NO_SERVER_KEY_MESSAGE, SECOND_STEP_ON, SECOND_STEP_OWN_ACCOUNT, SECOND_STEP_UNREADABLE, SECOND_STEP_UNREADABLE_MESSAGE, SECOND_STEP_WRONG,
  SECOND_STEP_WRONG_MESSAGE, secondStepCode, type SecondStepSetup, type SecondStepView,
} from '../../lib/auth/secondStep.js';
import { isSystemAdminRole } from '../../lib/permissions/permissionCatalog.js';
import { decryptSecret, encryptSecret, isSecretsKeyConfigured } from '../../lib/secretBox.js';
import { serverTimestampToUtcIso } from '../../lib/serverTimestamp.js';
import { notifyAdmins } from '../notifications/securityNotices.js';
import {
  passwordChangeLockMinutes, recordPasswordChangeFailure, recordSecondStepFailure, resetPasswordChangeFailures, resetSecondStepFailures,
  secondStepLockMinutes, secondStepLockedError, verifyPasswordConstantWork,
} from './loginSecurity.service.js';
import { oneTryAtATime } from './oneTryAtATime.js';
import { refuseTokenGrace } from './tokenVersionGrace.js';
import { matchingTotpStep, newTotpKey, totpLink } from './totp.js';
import { assertManagedAccountReadable, lockManagedUser } from './userSessions.service.js';

/**
 * The optional second sign-in step (full review, package 1): a six-digit code of an authenticator app after the password. It is
 * off for every account until its own user turns it on in the profile, with the password and one right code. A user whose phone
 * is lost asks a holder of `users.manage` to turn it off; the last system admin has the server command
 * `npm run users:reset-admin` (`adminAccessReset.ts`).
 */
const USER_ENTITY = 'کاربران سیستم';

type SecondStepRow = typeof userSecondSteps.$inferSelect;

const viewOf = (row: Pick<SecondStepRow, 'enabledAt'> | undefined): SecondStepView =>
  ({ enabled: Boolean(row?.enabledAt), enabledAt: row?.enabledAt ? serverTimestampToUtcIso(row.enabledAt) : null });

export async function readSecondStep(userId: number): Promise<SecondStepView> {
  const [row] = await orm.select({ enabledAt: userSecondSteps.enabledAt }).from(userSecondSteps).where(eq(userSecondSteps.userId, userId));
  return viewOf(row);
}

/**
 * A key the server can no longer open (another `ERP_SECRETS_KEY`) never lets the sign-in pass without its code. A 409, not a
 * 5xx: the errorHandler hides the text of a 5xx in production, and the user has to read whom to ask.
 */
function openKey(row: Pick<SecondStepRow, 'secret'>): string {
  const key = decryptSecret(row.secret);
  if (!key) throw new ConflictError(SECOND_STEP_UNREADABLE_MESSAGE, undefined, SECOND_STEP_UNREADABLE);
  return key;
}

/** Whether the code is right for the account's step that is on; a right code is used up, also between two sign-ins at once */
export async function consumeSecondStepCode(userId: number, typed: unknown): Promise<boolean> {
  const [row] = await orm.select().from(userSecondSteps).where(and(eq(userSecondSteps.userId, userId), isNotNull(userSecondSteps.enabledAt)));
  if (!row) return false;
  const key = openKey(row);
  const code = secondStepCode(typed);
  const step = code ? matchingTotpStep(key, code, Date.now(), row.lastUsedStep) : null;
  if (step === null) return false;
  const used = await orm.update(userSecondSteps).set({ lastUsedStep: step })
    .where(and(eq(userSecondSteps.userId, userId), isNotNull(userSecondSteps.enabledAt), lt(userSecondSteps.lastUsedStep, step)))
    .returning({ userId: userSecondSteps.userId });
  return used.length > 0;
}

/** The user's own password again, with the progressive lock of the password change (TD-961): a session left open is not enough */
async function assertOwnPassword(userId: number, password: string): Promise<{ username: string; role: string | null }> {
  const [user] = await orm.select({ username: users.username, password: users.password, role: users.role }).from(users).where(eq(users.id, userId));
  if (!user) throw new NotFoundError('کاربر یافت نشد');
  const lockedFor = passwordChangeLockMinutes(userId);
  if (lockedFor !== null) throw secondStepLockedError(lockedFor);
  if (!(await verifyPasswordConstantWork(password, user.password))) {
    const lockMinutes = recordPasswordChangeFailure(userId);
    throw lockMinutes > 0 ? secondStepLockedError(lockMinutes) : new BadRequestError('رمز عبور اشتباه است');
  }
  resetPasswordChangeFailures(userId);
  return user;
}

/** Wrong codes in the profile lock progressively, in a count that no right password clears; each leaves an audit row */
function assertCodesNotLocked(userId: number): void {
  const lockedFor = secondStepLockMinutes(userId);
  if (lockedFor !== null) throw secondStepLockedError(lockedFor);
}

async function wrongCode(req: Request, userId: number): Promise<AppError> {
  const lockMinutes = recordSecondStepFailure(userId);
  await orm.transaction(tx => logActivity({
    req, tx, action: 'UPDATE', entity: USER_ENTITY, entityId: userId,
    description: 'کد نادرست برای تغییر ورود دومرحله‌ای؛ چیزی عوض نشد', details: { userId, secondStep: 'wrong_code', lockMinutes },
  }));
  return lockMinutes > 0 ? secondStepLockedError(lockMinutes) : new ValidationError(SECOND_STEP_WRONG_MESSAGE, undefined, SECOND_STEP_WRONG);
}

async function lockStep(tx: DbTransaction, userId: number): Promise<SecondStepRow | undefined> {
  const [row] = await tx.select().from(userSecondSteps).where(eq(userSecondSteps.userId, userId)).for('update');
  return row;
}

const alreadyOn = () => new ConflictError('ورود دومرحله‌ای این حساب روشن است.', undefined, SECOND_STEP_ON);

/** A new key for the authenticator app, shown once; nothing changes for the sign-in until `confirmSecondStep` */
export async function startSecondStep(req: Request, password: string): Promise<SecondStepSetup> {
  refuseTokenGrace(req);
  const userId = Number(req.user?.id);
  const { username } = await oneTryAtATime(userId, () => assertOwnPassword(userId, password));
  if (!isSecretsKeyConfigured()) throw new ConflictError(SECOND_STEP_NO_SERVER_KEY_MESSAGE, undefined, 'SECRETS_KEY_MISSING');
  const key = newTotpKey();
  const secret = encryptSecret(key);
  await orm.transaction(async (tx) => {
    if ((await lockStep(tx, userId))?.enabledAt) throw alreadyOn();
    await tx.insert(userSecondSteps).values({ userId, secret }).onConflictDoUpdate({
      target: userSecondSteps.userId, set: { secret, lastUsedStep: 0, updatedAt: sql`now()` }, setWhere: sql`${userSecondSteps.enabledAt} IS NULL`,
    });
    await logActivity({
      req, tx, action: 'UPDATE', entity: USER_ENTITY, entityId: userId,
      description: 'کلید ورود دومرحله‌ای ساخته شد؛ تا وارد کردن نخستین کد روشن نمی‌شود', details: { userId, secondStep: 'started' },
    });
  });
  return { secretKey: key, link: totpLink(key, username) };
}

/** The first right code turns the step on: from the next sign-in the code is asked */
export async function confirmSecondStep(req: Request, typed: string): Promise<SecondStepView> {
  refuseTokenGrace(req);
  const userId = Number(req.user?.id);
  return oneTryAtATime(userId, async () => {
    assertCodesNotLocked(userId);
    const saved = await orm.transaction(async (tx) => {
      const row = await lockStep(tx, userId);
      if (row?.enabledAt) throw alreadyOn();
      if (!row?.secret) throw new ConflictError('نخست «ساخت کلید» را بزنید.', undefined, SECOND_STEP_NOT_STARTED);
      const step = matchingTotpStep(openKey(row), secondStepCode(typed), Date.now());
      if (step === null) return null;
      const [on] = await tx.update(userSecondSteps).set({ enabledAt: sql`now()`, lastUsedStep: step, updatedAt: sql`now()` })
        .where(eq(userSecondSteps.userId, userId)).returning({ enabledAt: userSecondSteps.enabledAt });
      await logActivity({
        req, tx, action: 'UPDATE', entity: USER_ENTITY, entityId: userId,
        description: 'ورود دومرحله‌ای حساب خودش را روشن کرد', details: { userId, secondStep: 'on' },
      });
      return on;
    });
    if (!saved) throw await wrongCode(req, userId);
    resetSecondStepFailures(userId);
    return viewOf(saved);
  });
}

/** Clears the key; false = the step was not on. The caller writes the audit row. */
export async function clearSecondStep(tx: DbTransaction, userId: number): Promise<boolean> {
  const row = await lockStep(tx, userId);
  if (!row || (!row.enabledAt && row.secret === '')) return false;
  await tx.update(userSecondSteps).set({ secret: '', enabledAt: null, updatedAt: sql`now()` }).where(eq(userSecondSteps.userId, userId));
  return row.enabledAt !== null;
}

/** The user turns their own step off with the password and a code */
export async function turnOffOwnSecondStep(req: Request, password: string, typed: string): Promise<SecondStepView> {
  refuseTokenGrace(req);
  const userId = Number(req.user?.id);
  return oneTryAtATime(userId, async () => {
    assertCodesNotLocked(userId);
    const { role } = await assertOwnPassword(userId, password);
    if (!(await readSecondStep(userId)).enabled) return viewOf(undefined);
    if (!(await consumeSecondStepCode(userId, typed))) throw await wrongCode(req, userId);
    resetSecondStepFailures(userId);
    await orm.transaction(async (tx) => {
      if (!(await clearSecondStep(tx, userId))) return;
      await logActivity({
        req, tx, action: 'UPDATE', entity: USER_ENTITY, entityId: userId,
        description: 'ورود دومرحله‌ای حساب خودش را خاموش کرد', details: { userId, secondStep: 'off' },
      });
      if (isSystemAdminRole(role)) await notifyAdmins(tx, 'second_step_off');
    });
    return viewOf(undefined);
  });
}

/** A holder of `users.manage` reads the step of another account, under the same account rules as turning it off */
export async function readManagedSecondStep(req: Request, targetUserId: number): Promise<SecondStepView> {
  await assertManagedAccountReadable(req, targetUserId);
  return readSecondStep(targetUserId);
}

/** A holder of `users.manage` turns the step of another user off (a lost phone); one's own needs its code, in the profile */
export async function turnOffManagedSecondStep(req: Request, targetUserId: number): Promise<SecondStepView> {
  if (Number(req.user?.id) === targetUserId) {
    throw new ConflictError('ورود دومرحله‌ای حساب خودتان را از «نمایه» و با کد خاموش کنید.', undefined, SECOND_STEP_OWN_ACCOUNT);
  }
  await orm.transaction(async (tx) => {
    const target = await lockManagedUser(tx, req, targetUserId);
    if (!(await clearSecondStep(tx, targetUserId))) return;
    await logActivity({
      req, tx, action: 'UPDATE', entity: USER_ENTITY, entityId: targetUserId,
      description: `ورود دومرحله‌ای کاربر ${target.fullName || target.username} خاموش شد`, details: { userId: targetUserId, username: target.username, secondStep: 'off' },
    });
    await notifyAdmins(tx, 'second_step_off');
  });
  // wrong codes of the lost phone say nothing about the key of the next one
  resetSecondStepFailures(targetUserId);
  return viewOf(undefined);
}
