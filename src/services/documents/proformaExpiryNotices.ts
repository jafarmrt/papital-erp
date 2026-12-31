import { and, asc, between, eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { crmLeads, documents, notifications, personnel, users } from '../../db/schema.js';
import { ADVISORY_LOCK_KEYS, withAdvisoryLock } from '../../lib/advisoryLock.js';
import { businessNowIsoDateTime } from '../../lib/businessClock.js';
import {
  PROFORMA_EXPIRED_FROM_HOUR, PROFORMA_EXPIRED_NOTICE, proformaExpiredLink, proformaExpiredNotice, proformaExpiryWindow,
} from '../../lib/documents/proformaValidity.js';
import { RESERVING_DOCUMENT_STATUS, RESERVING_DOCUMENT_TYPES } from '../../lib/documents/reservingDocuments.js';
import { businessMomentOf } from '../../lib/treasury/chequeReminder.js';
import { logger } from '../../middleware/logger.js';
import { permissionHolderUserIdsWith } from '../auth/permissionHolders.js';
import { createNotifications, type NewNotification } from '../notifications/notificationCreator.js';

/**
 * v12 evaluation: a proforma whose «معتبر تا» has passed holds no goods any more (`documentReservesStock`), and its seller is
 * told once. The seller is who recorded it and who its sales file is assigned to; a proforma with neither (an older one) is
 * told to the holders of `crm.manage`. Its bell row is unique (`uq_notifications_proforma_expired`), kept when dismissed; the
 * first one of a user in a run also goes to their messenger, whose fixed sentence says «یک یا چند پیش‌فاکتور».
 */
const PROFORMA_EXPIRY_INTERVAL_MS = 10 * 60_000;

/** The notices due at this moment; returns how many bell rows were written */
export async function sendProformaExpiryNotices(moment?: { day: string; hour: number }): Promise<number> {
  const { day: today, hour } = moment ?? businessMomentOf(await businessNowIsoDateTime());
  if (hour < PROFORMA_EXPIRED_FROM_HOUR) return 0;
  return orm.transaction(async tx => {
    const window = proformaExpiryWindow(today);
    const expired = await tx.select({
      id: documents.id, refNumber: documents.refNumber, validUntil: documents.validUntil, createdById: documents.createdById, sellerId: personnel.userId,
    }).from(documents)
      .leftJoin(crmLeads, and(eq(crmLeads.id, documents.crmLeadId), eq(crmLeads.isDeleted, 0)))
      .leftJoin(personnel, eq(personnel.id, crmLeads.assignedPersonnelId))
      .where(and(
        eq(documents.isDeleted, 0), eq(documents.status, RESERVING_DOCUMENT_STATUS), inArray(documents.type, [...RESERVING_DOCUMENT_TYPES]),
        between(documents.validUntil, window.from, window.to),
      ))
      .orderBy(asc(documents.validUntil), asc(documents.id));
    if (expired.length === 0) return 0;

    const named = [...new Set(expired.flatMap(doc => [doc.createdById, doc.sellerId]).filter((id): id is number => id !== null))];
    const active = new Set(named.length === 0 ? [] : (await tx.select({ id: users.id }).from(users)
      .where(and(inArray(users.id, named), eq(users.isDeleted, 0)))).map(u => u.id));
    const managers = await permissionHolderUserIdsWith(tx, 'crm.manage');

    const perUser = new Map<number, NewNotification[]>();
    for (const doc of expired) {
      const sellers = [...new Set([doc.createdById, doc.sellerId])].filter((id): id is number => id !== null && active.has(id));
      const validUntil = String(doc.validUntil);
      for (const userId of sellers.length > 0 ? sellers : managers) {
        perUser.set(userId, [...(perUser.get(userId) ?? []), {
          userId, category: 'proforma_expired', type: PROFORMA_EXPIRED_NOTICE, senderId: null, senderName: 'پیش‌فاکتورها',
          link: proformaExpiredLink(doc.id, validUntil), ...proformaExpiredNotice({ refNumber: doc.refNumber, validUntil }),
        }]);
      }
    }
    const recipients = [...perUser.keys()];
    if (recipients.length === 0) return 0;
    const sent = await tx.select({ userId: notifications.userId, link: notifications.link }).from(notifications)
      .where(and(inArray(notifications.userId, recipients), eq(notifications.type, PROFORMA_EXPIRED_NOTICE)));
    const known = new Set(sent.map(n => `${n.userId}|${n.link}`));

    const items = recipients.flatMap(userId => (perUser.get(userId) ?? [])
      .filter(n => !known.has(`${userId}|${n.link}`))
      .map((notice, index) => ({ ...notice, bellOnly: index > 0 })));
    return items.length === 0 ? 0 : (await createNotifications(tx, items, { skipExisting: true })).length;
  });
}

/** The timer `server.ts` starts and stops; one run at a time in the whole cluster */
export class ProformaExpiryNoticeWorker {
  private static timer: ReturnType<typeof setInterval> | null = null;

  static async runExclusive(): Promise<number | null> {
    const outcome = await withAdvisoryLock(ADVISORY_LOCK_KEYS.PROFORMA_EXPIRY_NOTICE, () => sendProformaExpiryNotices());
    return outcome.acquired ? outcome.result : null;
  }

  static start(intervalMs: number = PROFORMA_EXPIRY_INTERVAL_MS): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runExclusive()
        .then(sent => { if (sent) logger.info(`[Proforma validity] ${sent} notification(s) sent`); })
        .catch((err: unknown) => logger.error(`[Proforma validity] run failed: ${err instanceof Error ? err.message : String(err)}`));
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
