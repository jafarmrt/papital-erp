import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { pieceworkLogs, pieceworkPayrolls } from '../../db/schema.js';
import { AppError, BadRequestError, NotFoundError } from '../../errors/customErrors.js';
import { VoucherSyncService } from '../accounting/voucherSync.service.js';
import { auditPayrollDeleted } from './pieceworkAudit.js';
import { voidPayrollVouchers } from './payrollLiveVouchers.js';
import { onPayslipDeleted } from './payrollEvents.js';
import { assertEidiShareNotSettled, lockPayrollPersonnel } from './payrollEidi.js';
import { checkedPayslipRequest, preparePayslip, writePayslip, type GeneratePayrollInput } from './payrollIssue.js';
import { checkedPayrollStatus, writePayrollStatus, type UpdatePayrollStatusInput } from './payrollStatus.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';

export type { GeneratePayrollInput } from './payrollIssue.js';

/**
 * چرخه عمر فیش حقوقی پرکیسی: صدور، تغییر وضعیت، همگام‌سازی سند و ابطال.
 * 10.3 package 6 (TD-1386, decision t5 A): a refusal is a thrown AppError with the same HTTP status and Persian message
 * the route answered before, never a returned `{ status, error }`. A returned refusal committed the transaction it was
 * found in (the locks and any write before it), and every caller had to remember to look at it.
 */

export class PieceworkPayrollService {
  /** صدور فیش حقوقی جدید برای یک پرسنل در بازه تاریخ. */
  static async generatePayroll(input: GeneratePayrollInput) {
    const request = await checkedPayslipRequest(input);
    // V4.0.4 (TD-091 / Subphase 3.1): کل چرخه صدور فیش، قفل ردیفی کارکردها، محاسبه مالی و سند دوبل داخل یک تراکنش واحد اتمیک
    return idempotentTransaction(async (tx) => writePayslip(tx, await preparePayslip(tx, request, { lock: true }), input));
  }

  /** تغییر وضعیت فیش (به‌جز «paid» که فقط از مسیر خزانه‌داری مجاز است) و صدور/بررسی سند. */
  static async updatePayrollStatus(id: number, input: UpdatePayrollStatusInput) {
    const targetStatus = checkedPayrollStatus(input.status);
    return idempotentTransaction(tx => writePayrollStatus(tx, id, input, targetStatus));
  }

  /** ثبت یا همگام‌سازی صریح سند حسابداری فیش. */
  static async syncPayrollVoucher(id: number, audit: { userId?: number; username: string }) {
    return idempotentTransaction(async (tx) => {
      const [pay] = await tx.select().from(pieceworkPayrolls).where(and(eq(pieceworkPayrolls.id, id), eq(pieceworkPayrolls.isDeleted, 0))).for('update');
      if (!pay) throw new NotFoundError('فیش حقوقی یافت نشد', undefined, 'PAYROLL_NOT_FOUND');

      const voucher = await VoucherSyncService.autoCreateVoucherForPayroll(
        id,
        audit.userId,
        audit.username,
        tx,
        { strict: true }
      );

      if (!voucher) {
        throw new AppError('ایجاد سند حسابداری برای این فیش حقوقی ناموفق بود یا سرفصل‌های معین دستمزد تعریف نشده‌اند.', 400, 'PAYROLL_VOUCHER_NOT_CREATED');
      }

      return { status: 200, payroll: pay, voucher };
    });
  }

  /**
   * Cancels and soft-deletes a piecework payroll, reverses its financial voucher,
   * and unlinks its logs back to pending state (RULE 01 & RULE 09).
   */
  static async deletePayroll(
    payrollId: number,
    options?: {
      userId?: number;
      username?: string;
      reason?: string;
      externalTx?: DbExecutor;
      req?: unknown;
    }
  ): Promise<typeof pieceworkPayrolls.$inferSelect> {
    const operatorName = options?.username || 'سیستم';
    const operatorId = options?.userId ?? null;
    const reason = options?.reason || `ابطال و حذف فیش حقوقی`;

    const executeDelete = async (tx: DbExecutor) => {
      await lockPayrollPersonnel(tx, payrollId);
      const [pay] = await tx
        .select()
        .from(pieceworkPayrolls)
        .where(and(eq(pieceworkPayrolls.id, payrollId), eq(pieceworkPayrolls.isDeleted, 0)))
        .for('update');

      if (!pay) {
        throw new NotFoundError('فیش حقوقی یافت نشد');
      }

      // V4.0.33: Guard against deleting payrolls with treasury payment records
      if (['paid', 'partially_paid'].includes(pay.status || '')) {
        throw new BadRequestError(
          'این فیش حقوقی دارای تراکنش پرداخت خزانه‌ای ثبت‌شده است؛ ابطال آن مجاز نیست مگر اینکه ابتدا پرداخت‌های آن از «سابقه پرداخت» همین فیش ابطال شوند.'
        );
      }

      // v10.0.222 (TD-1089): سهم عیدی پرداخت‌شده در فیش عیدی آزاد نمی‌شود
      await assertEidiShareNotSettled(tx, pay);
      const voidedVoucherIds = await voidPayrollVouchers(tx, pay, { reason: `${reason} #${pay.payrollNumber || payrollId}`, userId: operatorId ?? undefined, username: operatorName });

      // Unlink logs back to pending
      const freedLogs = await tx
        .update(pieceworkLogs)
        .set({ payrollId: null, status: 'pending' })
        .where(eq(pieceworkLogs.payrollId, payrollId))
        .returning({ id: pieceworkLogs.id });

      // Soft delete payroll
      const [updatedPay] = await tx
        .update(pieceworkPayrolls)
        .set({ isDeleted: 1 })
        .where(eq(pieceworkPayrolls.id, payrollId))
        .returning();

      // v9.0.285 (TD-810): عکس فیش، دلیل، سندهای باطل‌شده و کارکردهای آزادشده در همان تراکنش
      await auditPayrollDeleted(tx, pay, {
        reason,
        voidedVoucherIds,
        freedLogIds: freedLogs.map(l => l.id),
      }, { req: options?.req, userId: operatorId ?? undefined, username: operatorName });
      // v10.1.66 (ت۴۰): a payslip past draft told its subscribers so; its delete is told too, in this transaction
      await onPayslipDeleted(tx, pay, updatedPay || pay, { userId: operatorId ?? undefined, username: operatorName });

      return updatedPay || pay;
    };

    return options?.externalTx ? executeDelete(options.externalTx) : idempotentTransaction(executeDelete);
  }
}
