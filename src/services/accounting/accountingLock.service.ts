import { and, asc, eq, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { accountingLock, journalVouchers } from '../../db/schema.js';
import { ConflictError, ForbiddenError, ValidationError } from '../../errors/customErrors.js';
import {
  ACCOUNTS_LOCKED, LOCKED_PERIOD_PERMISSION, type AccountingLockChange, type AccountingLockState,
} from '../../lib/accounting/accountingLock.js';
import { logActivity } from '../../lib/auditLogger.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { getRequestContext } from '../../lib/requestContext.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { can } from '../../middleware/authorize.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import { normalizeDateToDbTimestamp } from '../../utils/dateUtils.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { formatPersianNumber, toPersianDigits } from '../../utils/persianNumber.js';

/**
 * v12: the lock date of the accounts. A closed fiscal year refuses every voucher; before, an open year took one on any of its
 * days, so the figures of a month already reported (a quarterly VAT return) could change without anyone noticing. Up to the
 * lock date the same choke point as the closed year (`FiscalPeriodService.assertOpen`) now refuses the write with 409
 * `ACCOUNTS_LOCKED`, unless the request carries a reason and its user holds `accounting.locked_period_write`; each such
 * write leaves an audit line with the reason, in the same transaction.
 */
const LOCK_ENTITY = 'تاریخ قفل حساب‌ها';
const LISTED_DRAFTS = 20;

const faDay = (iso: string): string => toPersianDigits(isoToJalaliDate(iso) || iso);

interface LockActor {
  userId?: number;
  username?: string;
  userFullName?: string;
  ipAddress?: string;
}

/** The lock row; inside a transaction it stays locked to its end, so the day does not move under a running write. */
async function lockRow(executor: DbExecutor, strength: 'share' | 'update' | null) {
  const read = async () => {
    const query = executor.select().from(accountingLock).where(eq(accountingLock.id, 1));
    const [row] = await (strength ? query.for(strength) : query);
    return row;
  };
  const row = await read();
  if (row || !strength) return row;
  // the row is missing only after a factory reset
  await executor.insert(accountingLock).values({ id: 1 }).onConflictDoNothing();
  return read();
}

/** The days of the locked period this transaction already wrote an audit line for */
const auditedDays = new WeakMap<object, Set<string>>();

async function auditLockedWrite(tx: DbExecutor, day: string, lockDate: string, reason: string): Promise<void> {
  const days = auditedDays.get(tx) ?? new Set<string>();
  if (days.has(day)) return;
  auditedDays.set(tx, days.add(day));
  const context = getRequestContext();
  await logActivity({
    tx,
    userId: context?.userId,
    username: context?.username,
    action: 'UPDATE',
    entity: LOCK_ENTITY,
    entityId: day,
    description: `ثبت در دورهٔ قفل‌شده با تاریخ ${faDay(day)} (حساب‌ها تا ${faDay(lockDate)} قفل است)؛ دلیل: ${reason}`,
    details: { date: day, lockDate, reason, request: context?.route ?? null },
  });
}

/**
 * Why nothing may be recorded on this day, or null. A user who may write there and gave a reason gets null, and the write is
 * audited when `tx` is given.
 */
export async function lockedPeriodRefusal(
  date: string, tx?: DbExecutor,
): Promise<{ message: string; lockDate: string; /** the user may write there and gave no reason yet */ reasonOpens: boolean } | null> {
  const day = normalizeDateToDbTimestamp(date).slice(0, 10);
  if (!day) return null;
  const row = tx ? await lockRow(tx, 'share') : await lockRow(orm, null);
  const lockDate = row?.lockDate;
  if (!lockDate || day > lockDate) return null;
  const { lockedPeriodReason: reason, previewOnly, role } = getRequestContext() ?? {};
  const mayWrite = await can({ role }, LOCKED_PERIOD_PERMISSION);
  if (mayWrite && (reason || previewOnly)) {
    if (tx && reason && !previewOnly) await auditLockedWrite(tx, day, lockDate, reason);
    return null;
  }
  return {
    lockDate,
    reasonOpens: mayWrite,
    message: `حساب‌ها تا ${faDay(lockDate)} قفل است و با تاریخ ${faDay(day)} چیزی ثبت، تأیید یا حذف نمی‌شود. تاریخ را پس از آن بگذارید؛ `
      + 'اگر باید در همان روز بماند، کسی که مجوز «ثبت پیش از تاریخ قفل» دارد آن را با نوشتن دلیل انجام می‌دهد.',
  };
}

/** Whether the day is inside the locked period, whoever asks. A preview reads it without holding the row. */
export async function isLockedDay(day: string, db: DbExecutor, { hold = true }: { hold?: boolean } = {}): Promise<boolean> {
  const row = await lockRow(db, hold ? 'share' : null);
  return Boolean(row?.lockDate && day <= row.lockDate);
}

/** The lock date read through the caller's own connection; with `hold` it does not move until the transaction ends */
export async function lockDateOf(db: DbExecutor, { hold }: { hold: boolean }): Promise<string | null> {
  return (await lockRow(db, hold ? 'share' : null))?.lockDate ?? null;
}

export async function assertAfterAccountingLock(date: string, tx?: DbExecutor): Promise<void> {
  const refusal = await lockedPeriodRefusal(date, tx);
  if (refusal) throw new ConflictError(refusal.message, { lockDate: refusal.lockDate }, ACCOUNTS_LOCKED);
}

export async function readAccountingLock(): Promise<AccountingLockState> {
  const row = await lockRow(orm, null);
  return {
    lockDate: row?.lockDate ?? null,
    reason: row?.reason ?? '',
    version: row?.version ?? 1,
    updatedByName: row?.updatedByName ?? '',
    updatedAt: row && row.version > 1 ? row.updatedAt : null,
  };
}

/** Vouchers that would wait for an approval nobody could give any more: they are settled before their days are locked. */
async function assertNoDraftsUpTo(tx: DbExecutor, lockDate: string): Promise<void> {
  const upTo = and(eq(journalVouchers.isDeleted, 0), eq(journalVouchers.status, 'draft'), sql`${journalVouchers.date} <= ${lockDate}`);
  const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(journalVouchers).where(upTo);
  if (count === 0) return;
  const drafts = await tx.select({
    id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber, date: journalVouchers.date, description: journalVouchers.description,
  }).from(journalVouchers).where(upTo).orderBy(asc(journalVouchers.date), asc(journalVouchers.voucherNumber)).limit(LISTED_DRAFTS);
  throw new ConflictError(
    `${formatPersianNumber(count, 0)} سند پیش‌نویس با تاریخ ${faDay(lockDate)} یا پیش از آن هست. پس از قفل، این سندها تأیید نمی‌شوند؛ `
      + 'اول آن‌ها را تأیید یا حذف کنید، بعد حساب‌ها را قفل کنید.',
    { count, drafts },
    'ACCOUNTING_LOCK_HAS_DRAFTS',
  );
}

/**
 * Moves the lock date, or takes it off with a null day. Forward locks more days and asks nothing but the permission of the
 * year closing; back opens days that were reported, so it asks `mayUnlock` (the permission to reopen a year) and a reason.
 */
export async function changeAccountingLock(change: AccountingLockChange, by: LockActor & { mayLock: boolean; mayUnlock: boolean }): Promise<AccountingLockState> {
  const lockDate = change.lockDate ? requireStorageDate(change.lockDate, 'تاریخ قفل') : null;
  const reason = String(change.reason ?? '').trim();
  const today = await businessTodayIsoDate();
  if (lockDate && lockDate >= today) {
    throw new ValidationError('حساب‌ها فقط تا یک روز گذشته قفل می‌شوند؛ امروز و روزهای بعد باز می‌مانند.', { lockDate, today }, 'ACCOUNTING_LOCK_NOT_PAST');
  }

  await idempotentTransaction(async (tx) => {
    const before = await lockRow(tx, 'update');
    if (!before || before.version !== change.version) {
      throw new ConflictError('تاریخ قفل را در این فاصله کس دیگری عوض کرده است. صفحه را تازه کنید و دوباره ببینید.', { currentVersion: before?.version ?? null }, 'OCC_CONFLICT');
    }
    if (before.lockDate === lockDate) {
      throw new ValidationError(lockDate ? `حساب‌ها همین حالا تا ${faDay(lockDate)} قفل است.` : 'حساب‌ها همین حالا قفل نیست.', undefined, 'ACCOUNTING_LOCK_UNCHANGED');
    }
    const forward = lockDate !== null && (before.lockDate === null || lockDate > before.lockDate);
    if (forward) {
      if (!by.mayLock) throw new ForbiddenError('برای جلو بردن تاریخ قفل، مجوز «اجرای بستن سال مالی» لازم است.', undefined, 'ACCOUNTING_LOCK_FORBIDDEN');
      await assertNoDraftsUpTo(tx, lockDate);
    } else {
      if (!by.mayUnlock) throw new ForbiddenError('برای عقب بردن یا برداشتن تاریخ قفل، مجوز «بازگشایی سال مالی» لازم است.', undefined, 'ACCOUNTING_LOCK_FORBIDDEN');
      if (!reason) throw new ValidationError('دلیل باز کردن روزهای قفل‌شده را بنویسید.', { field: 'reason' }, 'ACCOUNTING_LOCK_REASON_REQUIRED');
    }
    await tx.update(accountingLock).set({
      lockDate, reason, version: before.version + 1, updatedById: by.userId ?? null,
      updatedByName: by.userFullName || by.username || '', updatedAt: sql`now()`,
    }).where(eq(accountingLock.id, 1));
    const from = before.lockDate ? `تا ${faDay(before.lockDate)}` : 'بدون قفل';
    await logActivity({
      tx, userId: by.userId, username: by.username, userFullName: by.userFullName, ipAddress: by.ipAddress,
      action: 'UPDATE',
      entity: LOCK_ENTITY,
      entityId: lockDate ?? '',
      description: `${lockDate ? `قفل حساب‌ها تا ${faDay(lockDate)}` : 'برداشتن قفل حساب‌ها'} (پیش از این: ${from})${reason ? `؛ دلیل: ${reason}` : ''}`,
      details: { before: { lockDate: before.lockDate }, after: { lockDate }, reason },
    });
  });
  return readAccountingLock();
}
