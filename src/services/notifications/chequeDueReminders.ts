import { and, asc, between, eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { appSettings, cheques, notifications } from '../../db/schema.js';
import { ADVISORY_LOCK_KEYS, withAdvisoryLock } from '../../lib/advisoryLock.js';
import { businessNowIsoDateTime } from '../../lib/businessClock.js';
import { CHEQUE_REMINDER_DAYS_KEY, resolveChequeReminderDays } from '../../lib/settings/settingValues.js';
import { UNSETTLED_CHEQUE_STATUSES } from '../../lib/treasury/chequeList.js';
import {
  CHEQUE_REMINDER_FROM_HOUR, CHEQUE_REMINDER_TYPES, chequeReminderLink, chequeReminderNotice, chequeReminderType, chequeReminderWindow,
} from '../../lib/treasury/chequeReminder.js';
import { logger } from '../../middleware/logger.js';
import type { ChequeType } from '../../types.js';
import { createNotifications, type NewNotification } from './notificationCreator.js';
import { permissionHolderUserIdsWith } from './notificationRecipients.js';

/**
 * Full review fixes, package 11: the reminder of a cheque that is about to fall due. A timer sends it, not the bell's own
 * request, because it also goes to Bale and Telegram of a user who has not opened the app. The holders of
 * `accounting.cheques` get one row per cheque and reminder (`uq_notifications_cheque_reminder`), kept when dismissed; the
 * first one of a user in a run also goes to their messenger, whose fixed sentence says «یک یا چند چک».
 */
const CHEQUE_REMINDER_INTERVAL_MS = 10 * 60_000;

export interface BusinessMoment { day: string; hour: number }

async function businessMoment(): Promise<BusinessMoment> {
  const now = await businessNowIsoDateTime();
  // midnight may be written as hour 24
  return { day: now.slice(0, 10), hour: Number(/\d{2}(?=:\d{2}:)/.exec(now)?.[0] ?? 0) % 24 };
}

/** The reminders due at this moment; returns how many bell rows were written */
export async function sendChequeDueReminders(moment?: BusinessMoment): Promise<number> {
  const { day: today, hour } = moment ?? await businessMoment();
  if (hour < CHEQUE_REMINDER_FROM_HOUR) return 0;
  return orm.transaction(async tx => {
    const [setting] = await tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, CHEQUE_REMINDER_DAYS_KEY));
    const window = chequeReminderWindow(today, resolveChequeReminderDays(setting?.value));
    const due = await tx.select({ id: cheques.id, type: cheques.type, chequeNumber: cheques.chequeNumber, dueDate: cheques.dueDate })
      .from(cheques)
      .where(and(eq(cheques.isDeleted, 0), inArray(cheques.status, [...UNSETTLED_CHEQUE_STATUSES]), between(cheques.dueDate, window.from, window.to)))
      .orderBy(asc(cheques.dueDate), asc(cheques.id));
    const holders = due.length === 0 ? [] : await permissionHolderUserIdsWith(tx, 'accounting.cheques');
    if (holders.length === 0) return 0;

    const reminders = due.map(cheque => ({
      type: chequeReminderType(cheque.dueDate, today),
      link: chequeReminderLink(cheque.id, cheque.dueDate),
      ...chequeReminderNotice({ ...cheque, type: cheque.type as ChequeType }, today),
    }));
    const sent = await tx.select({ userId: notifications.userId, type: notifications.type, link: notifications.link }).from(notifications)
      .where(and(inArray(notifications.userId, holders), inArray(notifications.type, [...CHEQUE_REMINDER_TYPES]), inArray(notifications.link, reminders.map(r => r.link))));
    const known = new Set(sent.map(n => `${n.userId}|${n.type}|${n.link}`));

    const items: NewNotification[] = [];
    for (const userId of holders) {
      const fresh = reminders.filter(r => !known.has(`${userId}|${r.type}|${r.link}`));
      items.push(...fresh.map((reminder, index) => ({
        ...reminder, userId, category: 'cheque_due' as const, senderId: null, senderName: 'دفتر چک', bellOnly: index > 0,
      })));
    }
    return items.length === 0 ? 0 : (await createNotifications(tx, items, { skipExisting: true })).length;
  });
}

/** The timer `server.ts` starts and stops; one run at a time in the whole cluster */
export class ChequeDueReminderWorker {
  private static timer: ReturnType<typeof setInterval> | null = null;

  static async runExclusive(): Promise<number | null> {
    const outcome = await withAdvisoryLock(ADVISORY_LOCK_KEYS.CHEQUE_DUE_REMINDER, () => sendChequeDueReminders());
    return outcome.acquired ? outcome.result : null;
  }

  static start(intervalMs: number = CHEQUE_REMINDER_INTERVAL_MS): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runExclusive()
        .then(sent => { if (sent) logger.info(`[Cheque reminder] ${sent} notification(s) sent`); })
        .catch((err: unknown) => logger.error(`[Cheque reminder] run failed: ${err instanceof Error ? err.message : String(err)}`));
    }, intervalMs);
    this.timer.unref?.();
  }

  static stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
