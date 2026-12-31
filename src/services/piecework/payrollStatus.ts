import { and, eq } from 'drizzle-orm';
import type { DbTransaction } from '../../db/drizzle.js';
import { pieceworkLogs, pieceworkPayrolls } from '../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { fin } from '../../lib/financialDecimal.js';
import { payrollStatusLabel } from '../../lib/payroll/payrollStatusLabels.js';
import { VoucherSyncService } from '../accounting/voucherSync.service.js';
import { assertPayrollDuty, assertPayrollVersion } from './payrollDuties.js';
import { assertEidiShareNotSettled, lockPayrollPersonnel } from './payrollEidi.js';
import { onPayslipApproved } from './payrollEvents.js';
import { assertPayrollVoucherStillDraft } from './payrollLiveVouchers.js';
import { auditPayrollUpdated } from './pieceworkAudit.js';

/**
 * The status of a payslip (draft and approved), taken out of `payroll.service.ts` so the approval of one payslip and of the
 * selected ones (v12, request 22) are the same code, inside the caller's transaction.
 */

/**
 * v8.0.28 (TD-281): تنها وضعیت‌هایی که دستی روی فیش تنظیم می‌شوند. «پرداخت‌شده» و «نیمه‌پرداخت» فقط از «ثبت پرداخت» و
 * ابطال فقط از «حذف فیش» است. پیش‌تر هر رشته‌ای پذیرفته می‌شد: «pending» کارکردهای فیش را دوباره در فیش بعدی می‌شمرد و
 * برگرداندن فیش پرداخت‌شده به «approved» ابطال آن را با پرداخت باقی‌مانده ممکن می‌کرد.
 */
const MANUAL_PAYROLL_STATUSES = new Set(['draft', 'approved']);

export interface UpdatePayrollStatusInput {
  status?: string;
  notes?: string;
  /** v11: the net the approver saw; an approval of a payslip whose net is now another is refused */
  expectedNetPayable?: number | string;
  /** v12 (migration 0056): the version of the payslip the user saw, required by the route; a stale one is 409 `OCC_CONFLICT` */
  version?: number;
  userId?: number;
  username: string;
  req?: unknown;
}

/** The status a request asks for ('' = the notes alone), refused before a transaction when it is not set by hand */
export function checkedPayrollStatus(status: string | undefined): string {
  // v9.0.269 (TD-816): تاریخ، روش و شماره پیگیری پرداخت فقط از مسیر «ثبت پرداخت» نوشته می‌شود؛ پیش‌تر این مسیر آن‌ها را
  // روی فیش پرداخت‌شده هم بازنویسی می‌کرد، حتی به «cheque» که TD-411 برای پرداخت حقوق ممنوع کرده است.

  // V10-4.4: گذار وضعیت به «paid» دیگر مستقیم مجاز نیست — فقط از مسیر خزانه‌داری
  if (status && String(status).trim().toLowerCase() === 'paid') {
    throw new ConflictError(
      'علامت‌گذاری دستی «پرداخت‌شده» مجاز نیست. پرداخت حقوق باید از طریق دکمه «ثبت پرداخت» با انتخاب حساب خزانه/بانک انجام شود تا تراکنش مالی و سند تسویه اتمیک صادر گردد.'
    );
  }

  const targetStatus = status ? String(status).trim().toLowerCase() : '';
  if (targetStatus && !MANUAL_PAYROLL_STATUSES.has(targetStatus)) {
    throw new ValidationError(
      // v9.0.328 (TD-815): پیام وضعیت را با برچسب فارسی می‌گوید، نه کد آن
      `وضعیت «${payrollStatusLabel(targetStatus)}» برای فیش حقوقی مجاز نیست؛ فقط «پیش‌نویس» و «تأییدشده» دستی تنظیم می‌شوند. پرداخت از «ثبت پرداخت» و ابطال از «ابطال فیش» انجام می‌شود.`
    );
  }
  return targetStatus;
}

/** Writes the status or the notes of one payslip with its voucher, audit row, notice and event, in the caller's transaction. */
export async function writePayrollStatus(tx: DbTransaction, id: number, input: UpdatePayrollStatusInput, targetStatus: string) {
  const currentUserId = input.userId;
  const currentUsername = input.username;
  // v10.0.222 (TD-1089): ترتیب قفل صدور فیش، پرسنل سپس فیش، تا جمع عیدی سال میان بررسی و نوشتن عوض نشود
  await lockPayrollPersonnel(tx, id);
  const [pay] = await tx.select().from(pieceworkPayrolls).where(and(eq(pieceworkPayrolls.id, id), eq(pieceworkPayrolls.isDeleted, 0))).for('update');
  if (!pay) throw new NotFoundError('فیش حقوقی یافت نشد', undefined, 'PAYROLL_NOT_FOUND');
  assertPayrollVersion(pay, input.version);
  // v8.0.28 (TD-281): وضعیت فیشی که پرداخت دارد دستی عوض نمی‌شود (برگرداندنش به «approved» حذف آن را با پرداخت باقی‌مانده ممکن می‌کرد)
  if (targetStatus && (['paid', 'partially_paid'].includes(pay.status || '') || fin(pay.paidAmount ?? 0).isPositive())) {
    throw new ConflictError(`فیش ${pay.payrollNumber} پرداخت ثبت‌شده دارد؛ وضعیت آن فقط از مسیر پرداخت تغییر می‌کند.`);
  }
  if (targetStatus === 'draft' && pay.status !== 'draft') {
    await assertEidiShareNotSettled(tx, pay);
    // v12: the books already count the payslip, so it is corrected by voiding it, never by a draft beside a live voucher
    await assertPayrollVoucherStillDraft(tx, pay);
  }
  // v10.0.193 (TD-1084، طرح حقوق ت۲ و ت۳ الف): صادرکننده فیش آن را تأیید نمی‌کند؛ مدیر سیستم مستثناست. v12: آخرین
  // ویرایشگر مبلغ و خود پرسنل هم نه
  if (targetStatus === 'approved' && pay.status === 'draft') {
    await assertPayrollDuty(tx, pay, currentUserId, 'approve');
    // v11: the issuer may pay what another user approved, so the approval is of the net that user saw
    if (input.expectedNetPayable !== undefined && !fin(input.expectedNetPayable).equals(fin(pay.netPayable ?? 0))) {
      throw new ConflictError(`خالص فیش ${pay.payrollNumber} پس از باز کردن آن عوض شده است؛ فیش را دوباره باز کنید و ببینید، سپس تأیید کنید.`, undefined, 'PAYROLL_CHANGED_SINCE_VIEWED');
    }
  }

  const updates: Partial<typeof pieceworkPayrolls.$inferInsert> = { version: pay.version + 1 };
  if (targetStatus) updates.status = targetStatus;
  // v11: who approved it, read by the issuer's pay rule; back to draft forgets it
  if (targetStatus === 'approved' && pay.status === 'draft') updates.approvedById = currentUserId ?? null;
  if (targetStatus === 'draft') updates.approvedById = null;
  if (input.notes !== undefined) updates.notes = String(input.notes).trim();

  await tx.update(pieceworkPayrolls).set(updates).where(eq(pieceworkPayrolls.id, id));

  // Also update attached logs status
  if (targetStatus) {
    await tx.update(pieceworkLogs)
      .set({ status: targetStatus })
      .where(eq(pieceworkLogs.payrollId, id));
  }

  // Trigger or verify journal voucher inside transaction
  let autoVoucher: { id: number; voucherNumber: number } | null = null;
  if (targetStatus === 'approved') {
    autoVoucher = await VoucherSyncService.autoCreateVoucherForPayroll(
      id,
      currentUserId,
      currentUsername,
      tx,
      { strict: true }
    );
  }
  // v9.0.285 (TD-810): قبل و بعد فیلدهای تغییرکرده و وضعیت با برچسب فارسی (پیش‌تر «به «draft»» پس از commit)
  await auditPayrollUpdated(tx, pay, { ...pay, ...updates } as typeof pay, autoVoucher, { req: input.req, userId: currentUserId, username: currentUsername });
  // v10.1.42 (messenger plan part 3, ت۳ الف): the personnel's linked user hears of the approval, without amounts
  // v10.1.62 (OBS-R2-13): and the PayrollApproved event goes to the outbox in the same transaction
  if (targetStatus === 'approved' && pay.status === 'draft') await onPayslipApproved(tx, pay, { ...pay, ...updates } as typeof pay, { userId: currentUserId, username: currentUsername });

  return { status: 200, payroll: pay, voucher: autoVoucher };
}
