/**
 * v12: the lock date of the accounts, shared by the server and the browser. Up to that day nothing is recorded in the books;
 * a holder of `LOCKED_PERIOD_PERMISSION` still may, by sending a reason with that one request.
 */
export const LOCKED_PERIOD_PERMISSION = 'accounting.locked_period_write';
/** moving the lock forward; moving it back or taking it off asks `accounting.fiscal_reopen` and a reason */
export const ACCOUNTING_LOCK_PERMISSION = 'accounting.fiscal_close';
export const ACCOUNTING_UNLOCK_PERMISSION = 'accounting.fiscal_reopen';

/** the answer (409) to a write dated in the locked period; `details.lockDate` names the last locked day */
export const ACCOUNTS_LOCKED = 'ACCOUNTS_LOCKED';
export const LOCKED_PERIOD_HEADER = 'X-Locked-Period-Reason';
export const LOCK_REASON_MAX = 500;

export interface AccountingLockState {
  /** the last locked day (ISO), or null when nothing is locked */
  lockDate: string | null;
  reason: string;
  version: number;
  updatedByName: string;
  updatedAt: string | null;
}

export interface AccountingLockChange {
  lockDate: string | null;
  reason?: string;
  version: number;
}

/** a header carries Latin letters only, so the Persian reason travels percent-encoded */
export function encodeLockedPeriodReason(reason: string): string {
  return encodeURIComponent(reason.trim().slice(0, LOCK_REASON_MAX));
}

/** the reason of a request header; undefined when there is none or it cannot be read */
export function decodeLockedPeriodReason(value: string | string[] | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    return decodeURIComponent(value).trim().slice(0, LOCK_REASON_MAX) || undefined;
  } catch {
    return undefined;
  }
}
