import type { DbExecutor } from '../../../db/drizzle.js';
import type { cheques } from '../../../db/schema.js';
import type { ChequeStatus } from '../../../types/accounting.types.js';
import { chequeStatusLabel } from '../../../lib/treasury/chequeTransitions.js';
import { domainEventBus } from '../../events/domainEventBus.js';
import { DomainEventType, type ChequeEventPayload } from '../../events/domainEvents.js';
import { OutboxService } from '../../events/outboxService.js';

type ChequeRow = typeof cheques.$inferSelect;

/**
 * OBS-R2-13 (ت۴۰ بند ۱۱): قانون‌ها و وب‌هوک‌ها تغییر وضعیت چک را از صف رویداد در همین تراکنش می‌شنوند؛ بی مبلغ و نام طرف
 * حساب (۱۰.۳ بستهٔ ۵، ت۴۷ بند ۳). v12: one place for every change of a cheque's status, «لغو وصول» included.
 */
export async function saveChequeStatusEvent(
  tx: DbExecutor, before: ChequeRow, after: ChequeRow,
  change: { actionDate: string; voucherIds: number[] },
  actor: { userId?: number; username?: string },
): Promise<void> {
  await OutboxService.saveToOutbox(tx, domainEventBus.createEvent<ChequeEventPayload>(
    DomainEventType.CHEQUE_STATUS_CHANGED, 'Cheque', String(after.id), {
      chequeId: after.id,
      chequeNumber: after.chequeNumber,
      sayadNumber: after.sayadNumber || '',
      chequeType: after.type === 'paid' ? 'paid' : 'received',
      previousStatus: before.status || '',
      newStatus: after.status as ChequeStatus,
      newStatusLabel: chequeStatusLabel(after.status),
      currency: after.currency || 'IRR',
      dueDate: after.dueDate,
      actionDate: change.actionDate,
      bankAccountId: after.bankAccountId ?? null,
      partyType: after.partyType || 'customer',
      partyId: after.partyId ?? null,
      voucherIds: change.voucherIds,
    },
    { userId: actor.userId, userName: actor.username },
  ));
}
