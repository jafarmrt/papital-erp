import { and, asc, eq, inArray, lt } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { crmLeads, documents, notifications, personnel, users } from '../../db/schema.js';
import { ADVISORY_LOCK_KEYS, withAdvisoryLock } from '../../lib/advisoryLock.js';
import { businessNowIsoDateTime } from '../../lib/businessClock.js';
import {
  PROFORMA_EXPIRED_FROM_HOUR, PROFORMA_EXPIRED_NOTICE, proformaExpiredLink, proformaExpiredNotice,
} from '../../lib/documents/proformaValidity.js';
import { RESERVING_DOCUMENT_STATUS, RESERVING_DOCUMENT_TYPES } from '../../lib/documents/reservingDocuments.js';
import { businessMomentOf } from '../../lib/treasury/chequeReminder.js';
import { logger } from '../../middleware/logger.js';
import { permissionHolderUserIdsWith } from '../auth/permissionHolders.js';
import { fileOfDocument } from './openProforma.js';
import { createNotifications, type NewNotification } from '../notifications/notificationCreator.js';

/**
 * v12 evaluation: a proforma whose «معتبر تا» has passed holds no goods any more (`documentReservesStock`), and its seller is
 * told once. The seller is who recorded it and who its sales file is assigned to; a proforma with neither (an older one) is
 * told to the holders of `crm.manage`. Its bell row is unique (`uq_notifications_proforma_expired`), kept when dismissed; the
 * first one of a user in a run also goes to their messenger, whose fixed sentence says «یک یا چند پیش‌فاکتور».
 */
/** The proforma and its day, whichever page the link opens */
const noticeKey = (link: string | null | undefined) => String(link ?? '').replace(/^.*[?&](?=document=)/, '');

const PROFORMA_EXPIRY_INTERVAL_MS = 10 * 60_000;

/** The notices due at this moment; returns how many bell rows were written */
export async function sendProformaExpiryNotices(moment?: { day: string; hour: number }): Promise<number> {
  const { day: today, hour } = moment ?? businessMomentOf(await businessNowIsoDateTime());
  if (hour < PROFORMA_EXPIRED_FROM_HOUR) return 0;
  return orm.transaction(async tx => {
    const rows = await tx.select({
      id: documents.id, leadId: crmLeads.id, refNumber: documents.refNumber, validUntil: documents.validUntil, createdById: documents.createdById, sellerId: personnel.userId,
    }).from(documents)
      .leftJoin(crmLeads, fileOfDocument)
      .leftJoin(personnel, eq(personnel.id, crmLeads.assignedPersonnelId))
      .where(and(
        eq(documents.isDeleted, 0), eq(documents.status, RESERVING_DOCUMENT_STATUS), inArray(documents.type, [...RESERVING_DOCUMENT_TYPES]),
        lt(documents.validUntil, today),
      ))
      .orderBy(asc(documents.validUntil), asc(documents.id), asc(crmLeads.id));
    if (rows.length === 0) return 0;
    const expired = [...Map.groupBy(rows, row => row.id).values()].map(([first, ...others]) => ({
      ...first, sellerIds: [first.createdById, first.sellerId, ...others.map(row => row.sellerId)],
    }));

    const named = [...new Set(expired.flatMap(doc => doc.sellerIds).filter((id): id is number => id !== null))];
    const active = new Set(named.length === 0 ? [] : (await tx.select({ id: users.id }).from(users)
      .where(and(inArray(users.id, named), eq(users.isDeleted, 0)))).map(u => u.id));
    const managers = await permissionHolderUserIdsWith(tx, 'crm.manage');
    const listReaders = new Set(await permissionHolderUserIdsWith(tx, 'documents.view'));

    // the managers stand in for a seller who is unknown or gone; a day that anyone was told of is not told to them again
    const orphans = expired.filter(doc => !doc.sellerIds.some(id => id !== null && active.has(id)));
    const orphanLinks = orphans.flatMap(doc => [null, doc.leadId].map(leadId => proformaExpiredLink(doc.id, String(doc.validUntil), leadId)));
    const told = new Set(orphanLinks.length === 0 ? [] : (await tx.select({ link: notifications.link }).from(notifications)
      .where(and(eq(notifications.type, PROFORMA_EXPIRED_NOTICE), inArray(notifications.link, orphanLinks)))).map(n => noticeKey(n.link)));

    const perUser = new Map<number, NewNotification[]>();
    for (const doc of expired) {
      const sellers = [...new Set(doc.sellerIds)].filter((id): id is number => id !== null && active.has(id));
      const validUntil = String(doc.validUntil);
      const standIns = told.has(noticeKey(proformaExpiredLink(doc.id, validUntil))) ? [] : managers;
      for (const userId of sellers.length > 0 ? sellers : standIns) {
        perUser.set(userId, [...(perUser.get(userId) ?? []), {
          userId, category: 'proforma_expired', type: PROFORMA_EXPIRED_NOTICE, senderId: null, senderName: 'پیش‌فاکتورها',
          link: proformaExpiredLink(doc.id, validUntil, listReaders.has(userId) ? null : doc.leadId), ...proformaExpiredNotice({ refNumber: doc.refNumber, validUntil }),
        }]);
      }
    }
    const recipients = [...perUser.keys()];
    if (recipients.length === 0) return 0;
    const sent = await tx.select({ userId: notifications.userId, link: notifications.link }).from(notifications)
      .where(and(inArray(notifications.userId, recipients), eq(notifications.type, PROFORMA_EXPIRED_NOTICE)));
    const known = new Set(sent.map(n => `${n.userId}|${noticeKey(n.link)}`));

    const items = recipients.flatMap(userId => (perUser.get(userId) ?? [])
      .filter(n => !known.has(`${userId}|${noticeKey(n.link)}`))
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
