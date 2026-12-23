/**
 * v12: a write the server refused because its day is in the locked period of the accounts asks a holder of the permission for
 * a reason, whatever form sent it. `fetchJson` asks here; the one window of the app (`LockedPeriodDialogHost`) answers.
 */
export interface LockedPeriodQuestion {
  /** the last locked day (ISO) */
  lockDate: string;
}

type LockedPeriodAsker = (question: LockedPeriodQuestion) => Promise<string | null>;

let asker: LockedPeriodAsker | null = null;

/** the window that asks; it is there only for a user who may write in the locked period */
export function setLockedPeriodAsker(next: LockedPeriodAsker | null): void {
  asker = next;
}

/** the reason the user gives, or null when the user may not or does not want to write there */
export function askLockedPeriodReason(lockDate: unknown): Promise<string | null> {
  return asker && typeof lockDate === 'string' ? asker({ lockDate }) : Promise.resolve(null);
}
