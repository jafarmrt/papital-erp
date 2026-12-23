import { eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, woocommerceOrderLogs } from '../../db/schema.js';
import { isLockedDay } from '../accounting/accountingLock.service.js';
import { FiscalPeriodService } from '../accounting/fiscalPeriod.service.js';

/**
 * v12: a voided document leaves the reports of its own day, which is right while that month is still being worked on. Once
 * the day is locked its figures were reported, so the document stays there and the reports take it back on the day of the
 * void, exactly where the ledger has its voucher and the reversal (`countedDocuments.ts`); the stock value of a day keeps its
 * goods in the same way (`stockDayValue.ts`). It is decided once, at the void: a lock moved later changes no report. An
 * online order that is paid again links to its new invoice, so the channel is kept with the mark.
 * A voucher that was still a draft is deleted with the document, on its own day, and then the document leaves the reports too.
 */
export async function countVoidOnItsOwnDay(
  tx: DbExecutor,
  doc: Pick<typeof documents.$inferSelect, 'id' | 'returnOfDocumentId' | 'status' | 'date'>,
  { lineIds, voucherActions, today }: { lineIds: number[]; voucherActions: Array<'deleted' | 'reversed'>; today: string },
): Promise<string | null> {
  if (doc.status !== 'final') return null;
  if (voucherActions.length > 0 && !voucherActions.includes('reversed')) return null;
  const day = doc.date.slice(0, 10);
  if (!await isLockedDay(day, tx) && !await FiscalPeriodService.isClosedShared(day, tx)) return null;
  const [order] = await tx.select({ id: woocommerceOrderLogs.id }).from(woocommerceOrderLogs)
    .where(eq(woocommerceOrderLogs.erpDocumentId, doc.returnOfDocumentId ?? doc.id)).limit(1);
  await tx.update(documents).set({ voidCountedOn: today, voidCountedOnline: order ? 1 : 0 }).where(eq(documents.id, doc.id));
  if (lineIds.length > 0) await tx.update(documentItems).set({ voidCounted: 1 }).where(inArray(documentItems.id, lineIds));
  return today;
}
