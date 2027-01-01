import type { DbExecutor } from '../../../db/drizzle.js';
import { NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import { fin } from '../../../lib/financialDecimal.js';
import { LockHierarchyLevel, validateLockOrder } from '../../../lib/lockOrder.js';
import type { ColleagueExpense } from '../../../lib/treasury/colleagueExpense.js';
import { PETTY_CASH_TEXT_MAX } from '../../../lib/treasury/pettyCash.js';
import { allocationTotal, type SettlementAllocationInput } from '../../../lib/treasury/settlementAllocation.js';
import { idempotentTransactionIn } from '../../../middleware/idempotency.js';
import { formatPersianNumber } from '../../../utils/persianNumber.js';
import { lockColleague, postColleagueExpense } from './colleagueExpense.service.js';
import { insertAllocations, lockAndCheckAllocationTargets, normalizeAllocations, partTitles } from './settlementAllocationWrite.js';
import type { TreasuryAuditActor } from './treasuryAudit.js';
import { exactTreasuryAmount } from './treasuryAmount.js';
import { resolveTreasuryWriteDate } from './treasuryDate.js';
import { resolveTreasuryPartyName } from './treasuryLinks.js';
import { TreasuryTransactionService } from './treasuryTransaction.service.js';

/**
 * v12 request 20: goods of a supplier a colleague paid from their own pocket. The warehouse receipt (or the credit purchase)
 * already made the debt, so nothing is bought again here: the draft voucher debits the supplier and credits the colleague's
 * running account, and the same amount is put on the supplier's documents as a payment would be. All of it has to sit on a
 * recorded debt: money with nothing to settle would leave the supplier owing the company, which no window could put on a
 * receipt later. Voided with `voidColleagueExpense`, which takes the voucher and the parts back together.
 */
export interface ColleaguePurchaseInput {
  personnelId: number;
  supplierId: number;
  date?: string;
  amount: number | string;
  /** the receipts and credit purchases it pays; together exactly the amount */
  allocations: SettlementAllocationInput[];
  description?: string;
  attachments?: unknown[];
  userId?: number;
  username?: string;
  audit?: TreasuryAuditActor;
}

const CURRENCY = 'IRR';

export async function createColleaguePurchase(input: ColleaguePurchaseInput, executor?: DbExecutor): Promise<ColleagueExpense> {
  const amount = exactTreasuryAmount(input.amount, 'مبلغ خرید');
  if (!(amount > 0) || !fin(amount).round(4).equals(fin(amount))) {
    throw new ValidationError('مبلغ خرید باید عددی بزرگ‌تر از صفر با حداکثر چهار رقم اعشار باشد.', undefined, 'COLLEAGUE_PURCHASE_INVALID');
  }
  if (!input.personnelId || !input.supplierId) {
    throw new ValidationError('همکار و تأمین‌کننده را از فهرست انتخاب کنید.', undefined, 'COLLEAGUE_PURCHASE_INVALID');
  }
  const description = (input.description ?? '').trim();
  const parts = normalizeAllocations(input.allocations, amount);
  const placed = fin(allocationTotal(parts));
  if (!placed.equals(fin(amount))) {
    throw new ValidationError(
      `همهٔ این پول باید روی رسید خرید یا خرید نسیهٔ همین تأمین‌کننده بنشیند؛ ${formatPersianNumber(fin(amount).subtract(placed).toNumber(), 4)} ریال آن روی هیچ سندی نیست.`,
      { amount, placed: placed.toNumber() },
      'COLLEAGUE_PURCHASE_NOT_COVERED',
    );
  }
  const date = await resolveTreasuryWriteDate(input.date, 'تاریخ خرید');

  return idempotentTransactionIn(executor, async (tx) => {
    validateLockOrder([
      { name: 'personnel', hierarchyLevel: LockHierarchyLevel.PARTIES },
      { name: 'document', hierarchyLevel: LockHierarchyLevel.DOCUMENTS },
      { name: 'journalVoucher', hierarchyLevel: LockHierarchyLevel.JOURNAL_VOUCHERS },
    ]);
    const colleague = await lockColleague(tx, input.personnelId);
    const supplierName = String(await resolveTreasuryPartyName(tx, 'supplier', input.supplierId));
    await lockAndCheckAllocationTargets(tx, { direction: 'payment', partyType: 'supplier', partyId: input.supplierId, partyName: supplierName, currency: CURRENCY }, parts);
    const payable = await TreasuryTransactionService.supplierPayableAccount(tx);
    if (!payable) {
      throw new NotFoundError('حساب «حساب‌های پرداختنی تجاری» در نگاشت حساب‌ها پیدا نشد؛ آن را در تنظیمات حسابداری تعیین کنید.', undefined, 'COLLEAGUE_PURCHASE_ACCOUNT_MISSING');
    }
    const titles = (await partTitles(tx, parts)).join('، ');
    const created = await postColleagueExpense(tx, {
      colleague,
      date,
      description,
      voucherDescription: description || `خرید از ${supplierName} با پول ${colleague.name}`,
      logText: `ثبت خرید از ${supplierName} با پول ${colleague.name} (روی ${titles})`,
      supplier: { id: input.supplierId, name: supplierName },
      lines: [{
        lineNo: 1,
        accountId: payable.id,
        account: payable,
        detail: { detailedType: 'supplier', detailedId: input.supplierId, detailedName: supplierName },
        amount: fin(amount),
        description,
        sellerName: supplierName,
        invoiceNumber: titles.slice(0, PETTY_CASH_TEXT_MAX),
        projectId: null,
        projectTitle: '',
      }],
    }, input);
    await insertAllocations(tx, { colleagueExpenseId: created.id }, parts, input.userId);
    return created;
  });
}
