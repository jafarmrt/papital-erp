import { asc, inArray } from 'drizzle-orm';
import { pieceworkPayrolls } from '../../db/schema.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../errors/customErrors.js';
import { fin } from '../../lib/financialDecimal.js';
import type { PayrollSelectedApproved } from '../../lib/payroll/payrollMonthIssue.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import { lockPersonnelRows, refusedFor } from './payrollBatch.js';
import { writePayrollStatus } from './payrollStatus.js';

/**
 * v12, request 22: «تأیید انتخاب‌شده‌ها». Every selected payslip is approved by the same code as its own «تأیید فیش» button
 * (`writePayrollStatus`: duties, version, the net the approver saw, voucher, audit row, notice and event), in one
 * transaction: a refusal of one names its payslip and approves none.
 */
export async function approveSelectedPayrolls(input: {
  payslips: Array<{ id: number; version: number; expectedNetPayable: number | string }>;
  userId?: number; username: string; req?: unknown;
}): Promise<PayrollSelectedApproved> {
  const ids = input.payslips.map(payslip => payslip.id);
  if (new Set(ids).size !== ids.length) throw new BadRequestError('یک فیش دو بار انتخاب شده است؛ صفحه را تازه کنید و دوباره انتخاب کنید.');
  return idempotentTransaction(async (tx) => {
    // the lock order of one approval: the personnel, then the payslips
    const heads = await tx.select({ personnelId: pieceworkPayrolls.personnelId }).from(pieceworkPayrolls).where(inArray(pieceworkPayrolls.id, ids));
    await lockPersonnelRows(tx, [...new Set(heads.map(head => head.personnelId))]);
    const locked = await tx.select().from(pieceworkPayrolls).where(inArray(pieceworkPayrolls.id, ids)).orderBy(asc(pieceworkPayrolls.id)).for('update');
    const approved: PayrollSelectedApproved['payslips'] = [];
    let total = fin(0);
    for (const payslip of [...input.payslips].sort((a, b) => a.id - b.id)) {
      const row = locked.find(candidate => candidate.id === payslip.id);
      if (!row) throw new NotFoundError('یکی از فیش‌های انتخاب‌شده یافت نشد؛ هیچ فیشی تأیید نشد. صفحه را تازه کنید.', { payrollId: payslip.id }, 'PAYROLL_NOT_FOUND');
      const { voucher } = await refusedFor(`هیچ فیشی تأیید نشد. فیش ${row.payrollNumber}`, { payrollId: row.id }, async () => {
        if (row.isDeleted) throw new ConflictError('این فیش باطل شده است.', undefined, 'PAYROLL_NOT_DRAFT');
        if (row.status !== 'draft') throw new ConflictError('این فیش دیگر پیش‌نویس نیست.', undefined, 'PAYROLL_NOT_DRAFT');
        return writePayrollStatus(tx, row.id, {
          version: payslip.version, expectedNetPayable: payslip.expectedNetPayable, userId: input.userId, username: input.username, req: input.req,
        }, 'approved');
      });
      approved.push({ id: row.id, payrollNumber: row.payrollNumber, voucherNumber: voucher?.voucherNumber ?? null });
      total = total.add(fin(row.netPayable ?? 0));
    }
    return { payslips: approved, totalNet: total.round(4).toNumber() };
  });
}
