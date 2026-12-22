import { toStorageDate } from '../../utils/calendarDate.js';

/** The end of a person's employment, read by the payslip's fixed salary, the personnel form and the health page */

export const TERMINATED_EMPLOYMENT_STATUS = 'قطع همکاری';

export type ServiceEnd =
  | { kind: 'open' }
  | { kind: 'ended'; endIso: string }
  /** «قطع همکاری» بی تاریخ پایان همکاری معتبر */
  | { kind: 'unknown' };

export function serviceEndOf(person: { employmentStatus?: string | null; endDate?: string | null }): ServiceEnd {
  if (String(person.employmentStatus ?? '').trim() !== TERMINATED_EMPLOYMENT_STATUS) return { kind: 'open' };
  const endIso = toStorageDate(String(person.endDate ?? '').trim());
  return endIso ? { kind: 'ended', endIso } : { kind: 'unknown' };
}

/** The employment is over today: «قطع همکاری» with no end date, or one that has come */
export function employmentIsOver(person: { employmentStatus?: string | null; endDate?: string | null }, todayIso: string): boolean {
  const end = serviceEndOf(person);
  return end.kind === 'unknown' || (end.kind === 'ended' && end.endIso <= todayIso);
}
