import { and, asc, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { journalVouchers } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { isLegacyPayrollVoucher, payrollVouchersWhere } from '../accounting/payrollVoucherLink.js';

type PayrollRef = { id: number; payrollNumber: string };

/**
 * The live vouchers of a payslip, locked, oldest first; read after the payslip row lock by its void and its return to draft.
 *
 * TD-242: سند فیش فقط از پیوند صریح source_payroll_id (یا سند قدیمی بدون پیوند با الگوی دقیق VoucherSync)؛ پیش‌تر
 * (reference_module = 'payroll', reference_id = شناسه فیش) سند معکوس/اصلاحیِ سند فیش دیگری را — که reference_id آن شناسه
 * «سند حسابداری مبدأ» است — برمی‌گرداند و ابطال فیش آن را معکوس یا حذف می‌کرد.
 */
export async function lockLivePayrollVouchers(tx: DbExecutor, payroll: PayrollRef): Promise<Array<typeof journalVouchers.$inferSelect>> {
  const candidates = await tx
    .select()
    .from(journalVouchers)
    .where(payrollVouchersWhere(payroll.id, payroll.payrollNumber))
    .orderBy(asc(journalVouchers.id))
    .for('update');

  const live: typeof candidates = [];
  for (const v of candidates) {
    if (v.sourcePayrollId === payroll.id) {
      live.push(v);
      continue;
    }
    if (!isLegacyPayrollVoucher(v, payroll.id, payroll.payrollNumber)) continue;
    // سند قدیمی بدون پیوند که حسابدار قبلاً معکوسش کرده است دوباره معکوس نمی‌شود (همان رفتار TD-193 برای اسناد انبار)
    const [alreadyReversed] = await tx.select({ id: journalVouchers.id }).from(journalVouchers)
      .where(and(
        eq(journalVouchers.referenceId, v.id),
        eq(journalVouchers.referenceNumber, `REV-V${v.voucherNumber}`),
        eq(journalVouchers.isDeleted, 0)
      ));
    if (!alreadyReversed) live.push(v);
  }
  return live;
}

/** v12: a payslip goes back to draft only while its voucher is a draft; an approved or permanent one is undone by voiding the payslip */
export async function assertPayrollVoucherStillDraft(tx: DbExecutor, payroll: PayrollRef): Promise<void> {
  const inBooks = (await lockLivePayrollVouchers(tx, payroll)).find(v => v.status !== 'draft');
  if (!inBooks) return;
  throw new ConflictError(
    `سند حسابداری ${toPersianDigits(inBooks.voucherNumber)} فیش ${payroll.payrollNumber} تأیید شده است و فیش به پیش‌نویس برنمی‌گردد؛ برای اصلاح، فیش را باطل و دوباره صادر کنید.`,
    undefined,
    'PAYROLL_VOUCHER_NOT_DRAFT',
  );
}
