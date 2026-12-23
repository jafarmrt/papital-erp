/**
 * v12: a write the server refused because its day is in the locked period of the accounts asks a holder of the permission for
 * a reason, whatever form sent it. `fetchJson` asks here; the one window of the app (`LockedPeriodDialogHost`) answers.
 */
export interface LockedPeriodQuestion {
  /** the last locked day (ISO) */
  lockDate: string;
  /** the voucher of a list that is on a locked day; nothing of the list is done before the answer */
  voucherNumber?: string;
}

type LockedPeriodAsker = (question: LockedPeriodQuestion) => Promise<string | null>;

let asker: LockedPeriodAsker | null = null;

/** the window that asks; it is there only for a user who may write in the locked period */
export function setLockedPeriodAsker(next: LockedPeriodAsker | null): void {
  asker = next;
}

/** the reason the user gives, or null when the user may not or does not want to write there */
export function askLockedPeriodReason(details: { lockDate?: unknown; voucherNumber?: unknown } | null): Promise<string | null> {
  if (!asker || typeof details?.lockDate !== 'string') return Promise.resolve(null);
  const { lockDate, voucherNumber } = details;
  return asker({ lockDate, ...(voucherNumber ? { voucherNumber: String(voucherNumber) } : {}) });
}
