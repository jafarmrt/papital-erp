import type { ChequeType } from '../../types/accounting.types.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import type { Notice } from '../notifications/notificationNotices.js';
import { chequeListAddress } from './chequeList.js';

/**
 * Full review fixes, package 11 (owner's decision of 2 Dey 1405): a cheque still open is reminded twice, a few days before
 * its due day (the setting `cheque_reminder_days`) and on the day. This file holds the rule and the text; the sender is
 * `src/services/notifications/chequeDueReminders.ts`.
 */
export const CHEQUE_REMINDER_DUE_SOON = 'cheque_due_soon';
export const CHEQUE_REMINDER_DUE = 'cheque_due';
export const CHEQUE_REMINDER_TYPES = [CHEQUE_REMINDER_DUE_SOON, CHEQUE_REMINDER_DUE] as const;
export type ChequeReminderType = (typeof CHEQUE_REMINDER_TYPES)[number];

/** The reminders of a new day go out from this hour of the business day, not at midnight */
export const CHEQUE_REMINDER_FROM_HOUR = 8;
/** A due day the server was off on is still reminded this many days later */
export const CHEQUE_REMINDER_LATE_DAYS = 3;

export function addDaysIso(isoDay: string, days: number): string {
  const day = new Date(`${isoDay}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

const daysBetween = (fromIso: string, toIso: string): number => Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);

/** The day and hour of a business clock text («2026-12-23 08:05:00»); some systems write midnight as hour 24 */
export function businessMomentOf(clockText: string): { day: string; hour: number } {
  return { day: clockText.slice(0, 10), hour: Number(clockText.slice(11, 13)) % 24 };
}

/** The due days that are reminded on this day: from the late ones to `daysBefore` days ahead */
export function chequeReminderWindow(todayIso: string, daysBefore: number): { from: string; to: string } {
  return { from: addDaysIso(todayIso, -CHEQUE_REMINDER_LATE_DAYS), to: addDaysIso(todayIso, daysBefore) };
}

export function chequeReminderType(dueIso: string, todayIso: string): ChequeReminderType {
  return dueIso > todayIso ? CHEQUE_REMINDER_DUE_SOON : CHEQUE_REMINDER_DUE;
}

/** The cheque book on that due day; the cheque's id makes the link its own, so each reminder is made once per user */
export function chequeReminderLink(chequeId: number, dueIso: string): string {
  return `${chequeListAddress({ dueFrom: dueIso, dueTo: dueIso })}&cheque=${chequeId}`;
}

/** The bell's text: the cheque's number and due day, never its amount or the name of its party */
export function chequeReminderNotice(cheque: { type: ChequeType; chequeNumber: string; dueDate: string }, todayIso: string): Notice {
  const kind = cheque.type === 'paid' ? 'چک پرداختی' : 'چک دریافتی';
  const number = toPersianDigits(cheque.chequeNumber.trim());
  const subject = number ? `${kind} شمارهٔ ${number}` : `یک ${kind}`;
  const day = toPersianDigits(isoToJalaliDate(cheque.dueDate) || cheque.dueDate);
  const days = daysBetween(todayIso, cheque.dueDate);
  const next = cheque.type === 'paid' ? ' حساب آن باید ماندهٔ کافی داشته باشد.' : '';
  if (days > 0) {
    const when = days === 1 ? 'فردا' : `${toPersianDigits(String(days))} روز دیگر`;
    return { title: 'سررسید چک نزدیک است', message: `${subject}، ${when} (${day}) سررسید می‌شود.${next}` };
  }
  if (days === 0) return { title: 'سررسید چک امروز است', message: `${subject}، امروز (${day}) سررسید می‌شود.${next}` };
  return { title: 'سررسید چک گذشته است', message: `${subject}، در ${day} سررسید شد و هنوز باز است.` };
}
