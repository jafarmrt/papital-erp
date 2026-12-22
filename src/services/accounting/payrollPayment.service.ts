import { orm, type DbExecutor } from '../../db/drizzle.js';
import { assertPayrollDuty } from '../piecework/payrollDuties.js';
import { auditPayrollPaymentRegistered } from '../piecework/pieceworkAudit.js';
import {
  pieceworkPayrolls,
  pieceworkLogs,
  personnel,
  journalVouchers,
  journalVoucherItems
} from '../../db/schema.js';
import { eq, and } from 'drizzle-orm';
import { VoucherService } from './voucher.service.js';
import { AccountMappingService } from './accountMapping.service.js';
import { lockTreasuryBank, postTreasuryRow } from './treasury/treasuryPosting.js';
import { payrollVouchersWhere, pickPayrollVoucher } from './payrollVoucherLink.js';
import { isPayablePayrollStatus } from '../../lib/payroll/payrollPayable.js';
import { LockHierarchyLevel, validateLockOrder } from '../../lib/lockOrder.js';
import { payrollTreasuryEventPayload, recordPayrollEvent } from '../piecework/payrollEvents.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { colleagueAccountBalance } from './treasury/colleagueAccountBalance.js';
import { isPayrollBankCurrency, PAYROLL_CURRENCY, payrollAmountText } from '../../lib/payroll/payrollCurrency.js';
import { money } from '../../lib/money.js';
import { isoToJalaliDate, toPersianDigits } from '../../utils.js';
import { resolveTreasuryWriteDate } from './treasury/treasuryDate.js';
import { ConflictError, NotFoundError, PrivateRefusalError, ValidationError } from '../../errors/customErrors.js';
import { idempotentTransactionIn } from '../../middleware/idempotency.js';

// V4.0.33: سرویس جامع و واحد ثبت پرداخت حقوق — پشتیبانی کامل از پرداخت‌های چندمرحله‌ای (قسطی / جزئی)
// قواعد DB-008: کل زنجیره (قفل فیش + tx خزانه + voucher تسویه + بروزرسانی وضعیت) داخل یک database transaction است.
export interface RegisterPayrollPaymentInput {
  payrollId: number;
  bankAccountId: number;
  method?: 'cash' | 'bank_transfer' | 'pos' | 'cheque';
  /** OBS-R2-51: the exact decimal the route read (`decimalInput`), never a `Number()` of it */
  amount?: DecimalValue;
  paymentDate?: string;
  paymentReference?: string;
  notes?: string;
  userId?: number;
  username?: string;
  /** v10.0.259 (TD-950): درخواست، برای کاربر و IP ردیف ممیزی */
  req?: unknown;
}

export interface RegisterPayrollPaymentResult {
  payroll: typeof pieceworkPayrolls.$inferSelect;
  transactionNumber: string;
  transactionId: number;
  voucherId: number | null;
  voucherNumber: number | string | null;
  paidAmount: number;
  remainingAmount: number;
  isFullyPaid: boolean;
  /** OBS-R2-51: the payment's currency, which the route's message names */
  currency: string;
}

export class PayrollPaymentService {
  /**
   * V4.0.33: استعلام مانده مساعده تسویه‌نشده پرسنل از دفتر کل حسابداری.
   * v9.0.267 (TD-807، B12P-04): مانده فقط از ردیف‌های «مساعده پرسنل» (نگاشت ۱۳۰۱) با تفصیلی همین پرسنل خوانده می‌شود؛ نبود
   * ردیف یعنی صفر. پیش‌تر برای پرسنل بی ردیف ۱۳۰۱ هر پرداخت خزانه‌ای بی فیش یا با شرح «مساعده» مساعده شمرده می‌شد، حتی
   * پرداخت «تسویه حقوق»، پس نگهبان TD-282 دور زده می‌شد و کسر مساعده ۱۳۰۱ را منفی می‌کرد.
   */
  static async getPersonnelAdvanceBalance(personnelId: number, tx?: DbExecutor): Promise<{
    personnelId: number;
    totalAdvances: number;
    totalDeducted: number;
    outstandingAdvance: number;
    /** v12 colleague sales part B: what the colleague owes on their running account (3208) */
    runningAccountDebt: number;
  }> {
    const executor = tx || orm;
    const advanceAcc = await AccountMappingService.getEmployeeAdvanceAccount(executor);
    let ledgerDebits = fin(0);
    let ledgerCredits = fin(0);

    if (advanceAcc) {
      const items = await executor
        .select({
          debit: journalVoucherItems.debit,
          credit: journalVoucherItems.credit
        })
        .from(journalVoucherItems)
        .innerJoin(journalVouchers, eq(journalVoucherItems.voucherId, journalVouchers.id))
        .where(and(
          eq(journalVoucherItems.accountId, advanceAcc.id),
          eq(journalVoucherItems.detailedType, 'personnel'),
          eq(journalVoucherItems.detailedId, personnelId),
          eq(journalVouchers.isDeleted, 0),
          // v8.0.15 (TD-270): ردیف حذف نرم‌شده (ویرایش یا همگام‌سازی دوباره سند پیش‌نویس) مساعده را دو بار نمی‌شمارد
          eq(journalVoucherItems.isDeleted, 0)
        ));
      for (const item of items) {
        ledgerDebits = ledgerDebits.add(item.debit);
        ledgerCredits = ledgerCredits.add(item.credit);
      }
    }

    const outstanding = ledgerDebits.subtract(ledgerCredits);
    return {
      personnelId,
      totalAdvances: ledgerDebits.toNumber(),
      totalDeducted: ledgerCredits.toNumber(),
      outstandingAdvance: outstanding.isNegative() ? 0 : outstanding.toNumber(),
      runningAccountDebt: (await PayrollPaymentService.getPersonnelRunningAccountDebt(personnelId, executor)).toNumber(),
    };
  }

  /**
   * v12 colleague sales, part B (start plan §4.3, owner's decision 3.3): what the colleague owes on «حساب جاری همکار»
   * (mapped 3208, their personnel detail, every live voucher row): the debit balance there, else 0. A payslip deducts at
   * most this («کسر از حساب جاری همکار»). Without a readable mapping the colleague owes nothing that can be deducted.
   */
  static async getPersonnelRunningAccountDebt(personnelId: number, tx: DbExecutor): Promise<FinancialDecimal> {
    const account = await AccountMappingService.getColleagueCurrentAccount(tx);
    if (!account) return fin(0);
    const balance = await colleagueAccountBalance(tx, account.id, personnelId);
    return balance.isNegative() ? balance.negate() : fin(0);
  }

  /**
   * V4.0.33: ثبت پرداخت حقوق — پشتیبانی کامل از پرداخت‌های چندمرحله‌ای (قسطی / جزئی)
   */
  static async registerPayrollPayment(input: RegisterPayrollPaymentInput, executor?: DbExecutor): Promise<RegisterPayrollPaymentResult> {
    // v8.0.120 (TD-411، تصمیم مالک محصول — گزینه الف، مثل TD-278): روش «چک» در پرداخت حقوق پذیرفته نمی‌شود. پیش‌تر
    // فقط برچسب بود: بانک همان روز بستانکار می‌شد و چکی در دفتر چک ثبت نمی‌شد که سررسید، وصول یا برگشت داشته باشد.
    // پرداخت‌های چکی پیشین ابطال‌پذیرند.
    if (input.method === 'cheque') {
      throw new ValidationError('روش «چک» در پرداخت حقوق پذیرفته نمی‌شود؛ حقوق را با انتقال بانکی، نقدی یا کارتخوان پرداخت کنید.');
    }
    // v9.0.461 (TD-927، P5-W04): تاریخ پرداخت حقوق همان قاعده تاریخ نوشتن خزانه را دارد (`resolveTreasuryWriteDate`):
    // خالی ← امروز کسب‌وکار، روز ناموجود ← 422 و تاریخ پس از امروز ← 422 `TREASURY_DATE_IN_FUTURE`، پیش از هر نوشتن.
    // پیش‌تر فقط `requireStorageDate` بود و پرداخت آینده‌دار مانده بانک، ردیف خزانه و سند حسابداری را با تاریخ آینده می‌نوشت.
    const payIso = await resolveTreasuryWriteDate(input.paymentDate, 'تاریخ پرداخت');
    // v11 history import: inside the import's transaction a savepoint of it
    return await idempotentTransactionIn(executor, async (tx) => {
      // V1.4.0: ترتیب واقعی قفل: بانک (سطح ۱۰) اول، سپس فیش حقوقی (سطح ۳۰)
      validateLockOrder([
        { name: 'bankAccount', hierarchyLevel: LockHierarchyLevel.BANK_ACCOUNTS },
        { name: 'payroll', hierarchyLevel: LockHierarchyLevel.PARTIES },
      ]);

      // ۱. حساب بانکی / صندوق، با قفل راه مشترک خزانه
      const bank = await lockTreasuryBank(tx, input.bankAccountId);
      if (!bank.accountId) {
        throw new ValidationError('برای این حساب بانکی/صندوق، حساب معین در چارت حساب‌ها تعریف نشده است؛ ابتدا آن را در بخش کدینگ متصل کنید.');
      }

      if (!isPayrollBankCurrency(bank.currency)) {
        throw new ValidationError(`پرداخت حقوق فقط با حساب ریالی امکان‌پذیر است (حساب انتخاب‌شده «${bank.title}» ارز ${bank.currency} دارد).`);
      }

      // ۲. فیش حقوقی
      const [payroll] = await tx
        .select()
        .from(pieceworkPayrolls)
        .where(and(eq(pieceworkPayrolls.id, input.payrollId), eq(pieceworkPayrolls.isDeleted, 0)))
        .for('update');

      if (!payroll) throw new NotFoundError('فیش حقوقی یافت نشد');

      if (payroll.status === 'paid') {
        throw new ConflictError(
          `فیش ${payroll.payrollNumber} قبلاً به‌طور کامل در تاریخ «${isoToJalaliDate(payroll.paymentDate) || payroll.paymentDate || '—'}» تسویه شده است. ثبت پرداخت مجدد مجاز نیست.`
        );
      }

      // v9.0.269 (TD-816): فیش پیش‌نویس پرداخت نمی‌شود؛ پیش‌تر «draft» هم پذیرفته می‌شد
      if (payroll.status === 'draft') {
        throw new ConflictError(`فیش ${payroll.payrollNumber} پیش‌نویس است؛ پیش از ثبت پرداخت آن را تأیید کنید.`, undefined, 'PAYROLL_NOT_APPROVED');
      }
      if (!isPayablePayrollStatus(payroll.status)) {
        throw new ConflictError(`وضعیت فعلی فیش (${payroll.status}) اجازه ثبت پرداخت ندارد.`);
      }
      // v10.0.193 (TD-1084): صادرکننده فیش پیش‌نویس را پرداخت نمی‌کند؛ v11: پس از تأیید کاربر دیگری می‌پردازد؛ v12: ویرایشگر
      // مبلغ هم همین قاعده را دارد و هیچ‌کس فیش خودش را نمی‌پردازد
      await assertPayrollDuty(tx, payroll, input.userId, 'pay');

      // v9.0.266 (TD-804): فیش بی سند حسابداری زنده پرداخت نمی‌شود. پیش‌تر پرداخت آن ۳۲۰۱ را بدهکار و بانک را بستانکار
      // می‌کرد بی آنکه هزینه یا بدهی حقوقی در دفتر باشد. فیش قدیمی بی سند ابتدا با «همگام‌سازی سند» سند می‌گیرد.
      const voucherCandidates = await tx
        .select({
          id: journalVouchers.id,
          sourcePayrollId: journalVouchers.sourcePayrollId,
          referenceId: journalVouchers.referenceId,
          referenceNumber: journalVouchers.referenceNumber,
          voucherType: journalVouchers.voucherType,
          date: journalVouchers.date,
        })
        .from(journalVouchers)
        .where(payrollVouchersWhere(payroll.id, payroll.payrollNumber));
      const payrollVoucher = pickPayrollVoucher(voucherCandidates, payroll.id, payroll.payrollNumber);
      if (!payrollVoucher) {
        throw new ConflictError(
          `فیش ${payroll.payrollNumber} سند حسابداری ندارد؛ پیش از پرداخت، سند آن را با «همگام‌سازی سند» صادر کنید.`,
          undefined,
          'PAYROLL_WITHOUT_VOUCHER'
        );
      }
      // v11 phase 6.1a (M12): wages are paid on or after the day the payslip's voucher records them. Before, a payment dated
      // three weeks before that voucher was accepted and the bank was credited before the liability existed.
      const accruedOn = String(payrollVoucher.date ?? '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(accruedOn) && payIso < accruedOn) {
        throw new ValidationError(
          `تاریخ پرداخت (${toPersianDigits(isoToJalaliDate(payIso))}) نمی‌تواند پیش از تاریخ سند فیش ${payroll.payrollNumber} (${toPersianDigits(isoToJalaliDate(accruedOn))}) باشد؛ پرداختِ پیش از آن را مساعده ثبت کنید تا در فیش کسر شود.`,
          { paymentDate: payIso, payrollVoucherDate: accruedOn },
          'PAYROLL_PAYMENT_BEFORE_ACCRUAL'
        );
      }

      // ۳. پرسنل
      const [pers] = await tx
        .select({ id: personnel.id, fullName: personnel.fullName })
        .from(personnel)
        .where(eq(personnel.id, payroll.personnelId));

      // ۴. محاسبات مبالغ با دقت اعشاری و اعتبارسنجی
      const netPayable = fin(payroll.netPayable ?? 0);
      const alreadyPaid = fin(payroll.paidAmount ?? 0);
      const remainingAmount = netPayable.subtract(alreadyPaid).round(4);

      if (remainingAmount.lessThanOrEqual(0)) {
        throw new ConflictError(`فیش ${payroll.payrollNumber} مانده قابل پرداختی ندارد و قبلاً تسویه شده است.`);
      }

      const payAmount = input.amount !== undefined ? fin(input.amount).round(4) : remainingAmount;

      if (payAmount.lessThanOrEqual(0)) {
        throw new ValidationError('مبلغ پرداختی باید بزرگ‌تر از صفر باشد.');
      }

      if (payAmount.greaterThan(remainingAmount)) {
        // TD-1386: the amounts reach the user, never the error log (the same status and code as before)
        throw new PrivateRefusalError(
          `مبلغ پرداختی (${payrollAmountText(payAmount)}) نمی‌تواند از مانده قابل پرداخت فیش (${payrollAmountText(remainingAmount)}) بیشتر باشد.`,
          422,
          'VALIDATION_ERROR',
        );
      }

      // ۵. حساب «حقوق و دستمزد پرداختنی» (3201) که سند پرداخت بدهکارش می‌کند
      const payableAcc = await AccountMappingService.getWagesPayableAccount(tx);
      if (!payableAcc) {
        throw new NotFoundError('حساب معین «حقوق و دستمزد پرداختنی» (3201) در چارت حساب‌ها یافت نشد');
      }

      const newTotalPaid = alreadyPaid.add(payAmount).round(4);
      const isFullyPaid = newTotalPaid.greaterThanOrEqual(netPayable);
      const nextStatus = isFullyPaid ? 'paid' : 'partially_paid';
      // v7.0.134 (TD-232): تاریخ پرداخت فیش و تراکنش خزانه میلادی ISO (سند حسابداری هم تاریخ را ISO می‌کند)؛
      // از v9.0.461 (TD-927) پیش از تراکنش با `resolveTreasuryWriteDate` خوانده می‌شود.

      const descText = isFullyPaid
        ? `تسویه نهایی ${input.method === 'cash' ? 'نقدی' : input.method === 'pos' ? 'کارتخوان' : 'بانکی'} حقوق ${pers?.fullName || ''} فیش ${payroll.payrollNumber}`
        : `پرداخت مرحله‌ای (قسطی) حقوق ${pers?.fullName || ''} بابت فیش ${payroll.payrollNumber} (مانده پس از پرداخت: ${netPayable.subtract(newTotalPaid).toNumber().toLocaleString('fa-IR')} ریال)`;

      // ۶ تا ۹. v10.2.2 (OBS-R2-52): پرداخت فیش از راه مشترک خزانه (`postTreasuryRow`) ثبت می‌شود، همان راه دریافت و پرداخت
      // فرم خزانه: کاهش مانده حساب با همان نگهبان مانده منفی (کد `TREASURY_BALANCE_INSUFFICIENT`)، شماره از دنباله خزانه،
      // سند پرداخت، ردیف خزانه و رویداد آن در صف ارسال. پیش‌تر این سرویس مانده بانک و ردیف خزانه را خودش می‌نوشت.
      // سند: بدهکار حقوق و دستمزد پرداختنی با تفصیلی پرسنل، بستانکار حساب بانکی / صندوق، هر دو به مبلغ پرداخت.
      let voucherNumber: number | string | null = null;
      const posted = await postTreasuryRow(tx, bank, {
        type: 'payment',
        // v7.0.74: تاریخ تراکنش خزانه ISO است (TD-105)
        date: payIso,
        method: input.method || 'bank_transfer',
        amount: payAmount,
        currency: PAYROLL_CURRENCY,
        exchangeRate: 1,
        partyType: 'personnel',
        partyId: payroll.personnelId,
        partyName: pers?.fullName || '',
        // v9.0.82 (TD-507): هدف پرداخت پرسنل ذخیره می‌شود؛ پرداخت فیش تسویه حقوق است
        purpose: 'settlement',
        trackingNumber: input.paymentReference?.trim() || '',
        payrollId: payroll.id,
        description: input.notes?.trim() || descText,
        createdById: input.userId || null,
        voucher: async (txNum) => {
          const voucher = await VoucherService.createJournalVoucher({
            date: payIso,
            voucherType: 'treasury',
            status: 'draft',
            description: descText,
            referenceModule: 'payroll_payment',
            referenceId: payroll.id,
            referenceNumber: txNum,
            currency: PAYROLL_CURRENCY,
            userId: input.userId,
            username: input.username,
            items: [
              {
                accountId: payableAcc.id,
                detailedType: 'personnel',
                detailedId: payroll.personnelId,
                detailedName: pers?.fullName || 'پرسنل',
                debit: payAmount.toNumber(),
                credit: 0,
                currency: PAYROLL_CURRENCY,
                description: `کاهش تعهد پرداخت حقوق به ${pers?.fullName || ''} بابت فیش ${payroll.payrollNumber}`
              },
              {
                accountId: bank.accountId as number,
                detailedType: 'bank_account',
                detailedId: bank.id,
                detailedName: bank.title,
                debit: 0,
                credit: payAmount.toNumber(),
                currency: PAYROLL_CURRENCY,
                description: `خروج وجه از ${bank.title} بابت پرداخت فیش ${payroll.payrollNumber}`
              }
            ]
          }, tx);
          voucherNumber = voucher.voucherNumber ?? null;
          return voucher;
        },
        // v10.1.66: no amount, remaining balance, name or description (they reach every «*» webhook)
        event: (rowId) => payrollTreasuryEventPayload({
          transactionId: rowId, type: 'withdrawal', currency: PAYROLL_CURRENCY, bank, payroll, isFullyPaid,
        }),
        actor: { userId: input.userId, username: input.username },
        // متن پیشین پیام کمبود مانده پرداخت فیش، با کد مشترک راه خزانه
        insufficientBalance: (balance) => new ValidationError(
          `مانده حساب «${bank.title}» برای این پرداخت کافی نیست (مانده فعلی: ${balance.toNumber().toLocaleString('fa-IR')} ریال)`,
          undefined,
          'TREASURY_BALANCE_INSUFFICIENT'
        ),
      });
      const tr = posted.row;
      const txNum = posted.transactionNumber;
      const voucherId = posted.voucherId;

      // ۱۰. بروزرسانی فیش حقوقی
      await tx.update(pieceworkPayrolls).set({
        paidAmount: money(newTotalPaid),
        status: nextStatus,
        paymentDate: payIso,
        paymentMethod: input.method || 'bank_transfer',
        paymentReference: input.paymentReference?.trim() || payroll.paymentReference,
        version: payroll.version + 1,
      }).where(eq(pieceworkPayrolls.id, payroll.id));

      // ۱۱. فقط در صورت تسویه کامل، لاگ‌های پرکیسی علامت paid می‌گیرند
      if (isFullyPaid) {
        await tx.update(pieceworkLogs)
          .set({ status: 'paid' })
          .where(eq(pieceworkLogs.payrollId, payroll.id));
      }

      const updatedPayroll = {
        ...payroll,
        paidAmount: money(newTotalPaid),
        status: nextStatus,
        paymentDate: payIso,
        paymentMethod: input.method || 'bank_transfer',
        paymentReference: input.paymentReference?.trim() || payroll.paymentReference,
        version: payroll.version + 1,
      };

      // v10.0.259 (TD-950): ممیزی پرداخت در همین تراکنش، با کاربر و IP و مبلغ؛ پیش‌تر مسیر پس از commit و بی مبلغ می‌نوشت
      await auditPayrollPaymentRegistered(tx, updatedPayroll, {
        transactionId: tr.id, transactionNumber: txNum, amount: payAmount.toString(), paidBefore: String(payroll.paidAmount ?? 0),
        voucherId, voucherNumber,
      }, { req: input.req, userId: input.userId, username: input.username });
      // OBS-R2-13 (ت۴۰ بند ۱۱): رویداد «پرداخت فیش حقوق» برای قانون‌ها و وب‌هوک‌ها، یکی برای هر پرداخت
      await recordPayrollEvent(tx, 'paid', updatedPayroll, { userId: input.userId, username: input.username },
        { transactionId: tr.id, isFullyPaid });

      return {
        payroll: updatedPayroll,
        transactionNumber: txNum,
        transactionId: tr.id,
        voucherId,
        voucherNumber,
        paidAmount: payAmount.toNumber(),
        remainingAmount: netPayable.subtract(newTotalPaid).toNumber(),
        isFullyPaid,
        currency: PAYROLL_CURRENCY
      };
    });
  }
}
