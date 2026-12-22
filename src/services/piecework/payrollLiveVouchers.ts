import { and, asc, eq, inArray, or } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { journalVouchers } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { isLegacyPayrollVoucher, payrollVouchersWhere } from '../accounting/payrollVoucherLink.js';
import { voucherActiveReversals } from '../accounting/voucherSource.js';

type PayrollRef = { id: number; payrollNumber: string };
type VoucherRow = typeof journalVouchers.$inferSelect;

/**
 * The vouchers a payslip issued, locked, oldest first; read after the payslip row lock by its void and its return to draft.
 *
 * TD-242: سند فیش فقط از پیوند صریح source_payroll_id (یا سند قدیمی بدون پیوند با الگوی دقیق VoucherSync)؛ پیش‌تر
 * (reference_module = 'payroll', reference_id = شناسه فیش) سند معکوس/اصلاحیِ سند فیش دیگری را — که reference_id آن شناسه
 * «سند حسابداری مبدأ» است — برمی‌گرداند و ابطال فیش آن را معکوس یا حذف می‌کرد.
 */
async function lockPayrollVouchers(tx: DbExecutor, payroll: PayrollRef): Promise<VoucherRow[]> {
  const candidates = await tx
    .select()
    .from(journalVouchers)
    .where(payrollVouchersWhere(payroll.id, payroll.payrollNumber))
    .orderBy(asc(journalVouchers.id))
    .for('update');
  return candidates.filter(v => v.sourcePayrollId === payroll.id || isLegacyPayrollVoucher(v, payroll.id, payroll.payrollNumber));
}

/**
 * The vouchers the void of a payslip undoes: one the accountant has already reversed is out of the books and is left as it
 * is (as TD-193 does for stock documents). One that a live correction voucher replaced is refused (409
 * `PAYROLL_VOUCHER_CORRECTED`): that correction is a voucher of its own and is undone first.
 */
export async function lockVoidablePayrollVouchers(tx: DbExecutor, payroll: PayrollRef): Promise<VoucherRow[]> {
  const vouchers = await lockPayrollVouchers(tx, payroll);
  const reversals = await voucherActiveReversals(tx, vouchers);
  const reversed = vouchers.filter(v => reversals.has(v.id));
  if (reversed.length > 0) {
    const corrections = await tx.select({ id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber }).from(journalVouchers)
      .where(and(
        eq(journalVouchers.isDeleted, 0),
        or(...reversed.map(v => and(
          eq(journalVouchers.referenceId, v.id),
          inArray(journalVouchers.referenceNumber, [`CORR-V${v.voucherNumber}`, `REPOST-V${v.voucherNumber}`]),
        ))),
      ))
      .orderBy(asc(journalVouchers.id));
    const undone = await voucherActiveReversals(tx, corrections);
    const live = corrections.find(c => !undone.has(c.id));
    if (live) {
      throw new ConflictError(
        `سند فیش ${payroll.payrollNumber} پیش‌تر با سند ${toPersianDigits(live.voucherNumber)} اصلاح شده است؛ اول آن سند را در «اسناد حسابداری» برگردانید (یا اگر پیش‌نویس است حذف کنید)، سپس فیش را باطل کنید.`,
        { voucherId: live.id },
        'PAYROLL_VOUCHER_CORRECTED',
      );
    }
  }
  return vouchers.filter(v => !reversals.has(v.id));
}

/** v12: a payslip goes back to draft only while its voucher is a draft; an approved or permanent one is undone by voiding the payslip */
export async function assertPayrollVoucherStillDraft(tx: DbExecutor, payroll: PayrollRef): Promise<void> {
  const issued = (await lockPayrollVouchers(tx, payroll)).find(v => v.status !== 'draft');
  if (!issued) return;
  throw new ConflictError(
    `سند حسابداری ${toPersianDigits(issued.voucherNumber)} فیش ${payroll.payrollNumber} تأیید شده است و فیش به پیش‌نویس برنمی‌گردد؛ برای اصلاح، فیش را باطل و دوباره صادر کنید.`,
    undefined,
    'PAYROLL_VOUCHER_NOT_DRAFT',
  );
}
