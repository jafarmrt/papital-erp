import { and, asc, eq, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { DbExecutor } from '../../../db/drizzle.js';
import { cheques, journalVoucherItems, journalVouchers } from '../../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import { businessTodayIsoDate } from '../../../lib/businessClock.js';
import { fin } from '../../../lib/financialDecimal.js';
import { LockHierarchyLevel, validateLockOrder } from '../../../lib/lockOrder.js';
import { checkOccVersion } from '../../../lib/occHelper.js';
import { CHEQUE_UNDO_REASON_MIN, clearingToUndo } from '../../../lib/treasury/chequeClearingUndo.js';
import { chequeStatusLabel, isChequeClearingAccountType } from '../../../lib/treasury/chequeTransitions.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import type { Cheque, ChequeStatusHistory } from '../../../types/accounting.types.js';
import { isoToJalaliDate } from '../../../utils/calendarDate.js';
import { toPersianDigits } from '../../../utils/persianNumber.js';
import { FiscalPeriodService } from '../fiscalPeriod.service.js';
import type { VoucherService } from '../voucher.service.js';
import { auditChequeClearingUndone, type ChequeAuditActor } from './chequeAudit.js';
import { saveChequeStatusEvent } from './chequeEvent.js';
import { balanceText, currencyKey, lockTreasuryBanks, writeBankBalance, type LockedTreasuryBank } from './treasuryPosting.js';

/**
 * v12 (full review fixes, package 7): «لغو وصول». A cheque that was marked cleared by mistake (the wrong cheque, the wrong
 * account or the wrong day) had no way back: `passed` is a final status and a hand-made voucher left the balance of the
 * treasury account apart from its ledger. The undo is one transaction:
 *
 * - the clearing voucher leaves the books the way every source voucher does (`voidSourceVoucher`: a draft is removed, an
 *   approved or permanent one gets a reversal dated today);
 * - the balance of the account goes back, never below zero;
 * - the cheque returns to the step before the clearing, with the account it had there, and may be cleared again on the real
 *   day and to the right account (`standingChequeSteps`);
 * - the clearing and its undo both stay in the cheque's history, and the cash flow report counts each on its own day, as it
 *   does with a voided treasury row, so the report of an earlier period does not change.
 *
 * It is refused while the cheque is matched with the bank's statement (the money was seen in the bank) and when the clearing
 * is dated in a closed fiscal year. What the cheque settles on documents stays: it settles them in both steps.
 */

const reversals = alias(journalVouchers, 'reversals');

/** the voucher of the standing clearing: a live voucher of the cheque with a row of the account, not reversed yet */
async function clearingVoucherOf(tx: DbExecutor, chequeId: number, bankAccountId: number): Promise<number | null> {
  const standing = await tx.selectDistinct({ id: journalVouchers.id })
    .from(journalVouchers)
    .innerJoin(journalVoucherItems, eq(journalVoucherItems.voucherId, journalVouchers.id))
    .where(and(
      eq(journalVouchers.sourceChequeId, chequeId),
      eq(journalVouchers.isDeleted, 0),
      eq(journalVoucherItems.isDeleted, 0),
      eq(journalVoucherItems.detailedType, 'bank_account'),
      eq(journalVoucherItems.detailedId, bankAccountId),
      // the rule of `findActiveReversal` (voucher.service.ts)
      notExists(tx.select({ id: reversals.id }).from(reversals).where(and(
        eq(reversals.referenceId, journalVouchers.id),
        sql`${reversals.referenceNumber} IN ('REV-V' || ${journalVouchers.voucherNumber}, 'VOID-REPOST-V' || ${journalVouchers.voucherNumber})`,
        eq(reversals.isDeleted, 0),
      ))),
    ))
    .orderBy(asc(journalVouchers.id));
  return standing.length === 1 ? standing[0].id : null;
}

export interface UndoChequeClearingInput {
  reason: string;
  version: number;
  userId?: number;
  username?: string;
  audit?: ChequeAuditActor;
}

/**
 * The account a cheque had before it was cleared, when it is still there and in the cheque's currency. A clearing recorded
 * before v12 does not name it: a received cheque keeps the account it was cleared through, a paid one stands without an
 * account, because an open paid cheque clears only through its own (v10.1.47) and the wrong one could not be left again.
 */
function previousAccount(cheque: typeof cheques.$inferSelect, clearing: Partial<ChequeStatusHistory>, banks: LockedTreasuryBank[]): LockedTreasuryBank | null {
  const id = clearing.previousBankAccountId === undefined && cheque.type === 'received' ? cheque.bankAccountId : clearing.previousBankAccountId;
  const bank = banks.find(b => b.id === id);
  return bank && currencyKey(bank.currency || 'IRR') === currencyKey(cheque.currency || 'IRR') ? bank : null;
}

/** `voidVoucher` is `VoucherService.voidSourceVoucher`, given by `ChequeLifecycleService`, the treasury side that knows the books */
export async function undoChequeClearing(id: number, input: UndoChequeClearingInput, voidVoucher: typeof VoucherService.voidSourceVoucher): Promise<Cheque> {
  const reason = String(input.reason ?? '').trim();
  if (reason.length < CHEQUE_UNDO_REASON_MIN) throw new ValidationError('دلیل لغو وصول را بنویسید (دست‌کم ۳ حرف).', undefined, 'CHEQUE_UNDO_REASON_REQUIRED');

  return idempotentTransaction(async (tx) => {
    validateLockOrder([
      { name: 'bankAccount', hierarchyLevel: LockHierarchyLevel.BANK_ACCOUNTS },
      { name: 'cheque', hierarchyLevel: LockHierarchyLevel.CHEQUES },
      { name: 'journalVoucher', hierarchyLevel: LockHierarchyLevel.JOURNAL_VOUCHERS },
    ]);
    // the accounts are locked before the cheque, so they are read once without a lock; the version proves they are the same
    const [peeked] = await tx.select({ bankAccountId: cheques.bankAccountId, statusHistory: cheques.statusHistory }).from(cheques)
      .where(and(eq(cheques.id, id), eq(cheques.isDeleted, 0)));
    if (!peeked) throw new NotFoundError('چک مورد نظر یافت نشد');
    const peekedPrevious = clearingToUndo(peeked.statusHistory)?.clearing.previousBankAccountId;
    const banks = await lockTreasuryBanks(tx, [peeked.bankAccountId, peekedPrevious].map(Number).filter(n => Number.isInteger(n) && n > 0));

    const [cheque] = await tx.select().from(cheques).where(and(eq(cheques.id, id), eq(cheques.isDeleted, 0))).for('update');
    if (!cheque) throw new NotFoundError('چک مورد نظر یافت نشد');
    checkOccVersion(cheque, { entityType: 'cheque', entityId: id, expectedVersion: input.version });
    if (cheque.status !== 'passed') {
      throw new ConflictError(`چک ${toPersianDigits(cheque.chequeNumber)} در وضعیت «${chequeStatusLabel(cheque.status)}» است؛ فقط وصول یک چک وصول‌شده لغو می‌شود.`, undefined, 'CHEQUE_NOT_CLEARED');
    }
    if (cheque.reconciled === 1) {
      throw new ConflictError(
        `چک ${toPersianDigits(cheque.chequeNumber)} با صورت‌حساب بانک تطبیق داده شده است، یعنی پول آن در بانک دیده شده. اگر تطبیق اشتباه بوده، اول آن را با «برداشتن تطبیق بانک» در منوی همین چک بردارید.`,
        undefined, 'CHEQUE_CLEARING_RECONCILED',
      );
    }
    const undo = clearingToUndo(cheque.statusHistory, cheque.type);
    const bank = banks.find(b => b.id === cheque.bankAccountId);
    const voucherId = bank ? await clearingVoucherOf(tx, id, bank.id) : null;
    if (!undo || !bank || !voucherId) {
      throw new ConflictError(
        `گام پیش از وصول چک ${toPersianDigits(cheque.chequeNumber)} یا سند وصول آن در برنامه پیدا نشد (چک قدیمی)؛ وصول آن از این راه لغو نمی‌شود. از حسابدار بخواهید آن را بررسی کند.`,
        undefined, 'CHEQUE_CLEARING_NOT_FOUND',
      );
    }
    // a clearing without a day counts on the due date, as in the cash flow report
    const clearedOn = String(undo.clearing.date || cheque.dueDate || '').slice(0, 10);
    if (await FiscalPeriodService.isClosedShared(clearedOn, tx)) {
      throw new ConflictError(
        `این چک در ${toPersianDigits(isoToJalaliDate(clearedOn) || clearedOn)} وصول شده و سال مالی ${toPersianDigits(FiscalPeriodService.yearOf(clearedOn))} بسته است، پس وصول آن لغو نمی‌شود.`,
        undefined, 'CHEQUE_CLEARING_YEAR_CLOSED',
      );
    }

    const previous = previousAccount(cheque, undo.clearing, banks);
    // an old cheque of another kind of account was cleared through a bank or cash account; it goes back to its own as it was
    if (cheque.type === 'paid' && previous?.id === bank.id && !isChequeClearingAccountType(previous.type)) {
      throw new ConflictError(
        `این چک از «${previous.title}» کشیده شده و نوع این حساب پس از وصول آن عوض شده است. اول نوع حساب را به بانک یا صندوق برگردانید، بعد وصول را لغو کنید.`,
        undefined, 'CHEQUE_CLEARING_ACCOUNT_TYPE_CHANGED',
      );
    }

    const voided = await voidVoucher({
      voucherId, reason: `لغو وصول چک شماره ${cheque.chequeNumber} — ${reason}`, userId: input.userId, username: input.username, externalTx: tx,
    });
    await writeBankBalance(tx, bank, cheque.type === 'received' ? 'out' : 'in', fin(cheque.amount), balance =>
      new ValidationError(`لغو وصول ممکن نیست: مانده فعلی «${bank.title}» (${balanceText(balance)}) برای برگشت مبلغ این چک کافی نیست.`, undefined, 'TREASURY_BALANCE_INSUFFICIENT'));

    const history = [...(cheque.statusHistory as ChequeStatusHistory[]), {
      date: await businessTodayIsoDate(),
      status: undo.previous,
      user: input.username || 'سیستم',
      notes: `دلیل: ${reason}`,
      undone: { date: clearedOn, bankAccountId: bank.id, bankAccountTitle: bank.title },
    } satisfies ChequeStatusHistory];
    const [updated] = await tx.update(cheques)
      .set({ status: undo.previous, bankAccountId: previous?.id ?? null, statusHistory: history, version: sql`${cheques.version} + 1` })
      .where(eq(cheques.id, id)).returning();

    await auditChequeClearingUndone(tx, input.audit, cheque, updated, { reason, clearedOn, voucherId, ...voided });
    await saveChequeStatusEvent(tx, cheque, updated, {
      actionDate: history[history.length - 1].date,
      voucherIds: voided.reversalVoucherId ? [voided.reversalVoucherId] : [],
    }, input);
    return {
      ...updated,
      amount: updated.amount.toNumber(), // the API contract: a number
      type: updated.type as Cheque['type'],
      status: undo.previous,
      partyType: updated.partyType || 'customer',
      statusHistory: history,
    } as Cheque;
  });
}
