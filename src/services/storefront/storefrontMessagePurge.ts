import { asc, inArray, lt, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { storefrontMessages } from '../../db/schema.js';
import { logActivity } from '../../lib/auditLogger.js';
import { deletedRowCount, deleteInBatches, OPERATIONAL_PURGE_BATCH_SIZE } from '../../lib/batchDelete.js';
import { MESSAGE_RETENTION_MONTHS } from '../../lib/storefront/storefrontMessageRules.js';
import { toPersianDigits } from '../../utils/persianNumber.js';

const AUDIT_ENTITY = 'پیام سایت';

/**
 * v12 phase 10 (owner's decision, 2026-11-29; docs/roadmap/V12_PHASE10_HANDOFF.md §2 item 1): a message of «پیام‌های
 * سایت» holds what a visitor wrote (names, phone numbers), so it is kept `MESSAGE_RETENTION_MONTHS` months after it
 * arrived and then removed for good by the daily operational purge (registered by `server.ts`), a soft-deleted one too.
 * The sales lead a message opened is its own record (its note has a copy of the answers) and is never touched: the
 * message points to the lead, nothing points to the message. Each batch is one transaction with its audit row, which
 * holds only how many were removed, never a word of them.
 */
export async function purgeOldSiteMessages(months: number = MESSAGE_RETENTION_MONTHS, batchSize: number = OPERATIONAL_PURGE_BATCH_SIZE): Promise<number> {
  if (!Number.isInteger(months) || months < 1) throw new RangeError(`months must be a positive whole number, got ${months}`);
  const old = lt(storefrontMessages.createdAt, sql`now() - make_interval(months => ${months})`);
  return deleteInBatches(batchSize, () => orm.transaction(async (tx) => {
    const batch = tx.select({ id: storefrontMessages.id }).from(storefrontMessages).where(old).orderBy(asc(storefrontMessages.createdAt), asc(storefrontMessages.id)).limit(batchSize);
    const removed = deletedRowCount(await tx.delete(storefrontMessages).where(inArray(storefrontMessages.id, batch)));
    if (removed > 0) {
      await logActivity({
        tx, action: 'PURGE', entity: AUDIT_ENTITY, entityId: 'retention',
        description: `${toPersianDigits(removed)} پیام سایت که بیش از ${toPersianDigits(months)} ماه از رسیدنش گذشته بود خودکار پاک شد`,
        details: { removed, retentionMonths: months },
      });
    }
    return removed;
  }));
}
