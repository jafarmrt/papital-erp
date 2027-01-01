import { and, eq } from 'drizzle-orm';
import { assertRunningDeductionWithinDebt } from './payrollRunningAccount.js';
import { journalVouchers, personnel, pieceworkPayrolls } from '../../db/schema.js';
import { ConflictError, NotFoundError, PrivateRefusalError, ValidationError } from '../../errors/customErrors.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { payrollAmountText } from '../../lib/payroll/payrollCurrency.js';
import { decidedStatutoryParts, type StatutoryKey } from '../../lib/payroll/statutoryDeductions.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { PayrollPaymentService } from '../accounting/payrollPayment.service.js';
import { payrollVouchersWhere } from '../accounting/payrollVoucherLink.js';
import { VoucherService } from '../accounting/voucher.service.js';
import { VoucherSyncService } from '../accounting/voucherSync.service.js';
import { auditPayrollUpdated } from './pieceworkAudit.js';
import { assertPayrollVersion } from './payrollDuties.js';
import { resolvePayrollStatutory, statutoryAuditInfo, statutoryPayrollColumns } from './payrollStatutory.js';
import { statutoryRefusalHint } from './payrollStatutoryMonth.js';
import { commissionPayrollColumns, resolvePayslipCommission } from '../salesCommission/payslipCommission.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';

type AmountInput = number | string;

/** The amount columns a draft edit can change; a change of any makes its user the payslip's last amounts editor */
const EDITED_AMOUNTS = ['totalBonuses', 'salesCommission', 'totalDeductions', 'advanceDeduction', 'runningAccountDeduction',
  'employeeInsurance', 'employerInsurance', 'incomeTax', 'netPayable'] as const;

export interface EditDraftPayrollInput {
  /** v12 (migration 0056): the version of the payslip the form was opened from; a stale one is 409 `OCC_CONFLICT` */
  version: number;
  title?: string;
  bonuses?: AmountInput;
  deductions?: AmountInput;
  /** شرح «سایر کسورات»؛ با کسورات بالای صفر الزامی (TD-861) */
  deductionsDescription?: string;
  advanceDeduction?: AmountInput;
  /** v12 colleague sales part B: «کسر از حساب جاری همکار» */
  runningAccountDeduction?: AmountInput;
  /** v10.0.210 (TD-1087): کسورات قانونی؛ نفرستاده = مبلغ ذخیره‌شده اگر همان مبلغ پیش‌تر با شرح تغییر کرده، وگرنه (و با null) پیشنهاد سرور */
  employeeInsurance?: AmountInput | null;
  employerInsurance?: AmountInput | null;
  incomeTax?: AmountInput | null;
  statutoryOverrideReason?: string;
  /** v12 evaluation: «پورسانت فروش»; left out = the stored amount when it was changed with a reason, else (and with null) the calculated one */
  salesCommission?: AmountInput | null;
  salesCommissionReason?: string;
  userId?: number;
  username: string;
  req?: unknown;
}

/**
 * v10.0.200 (TD-1242، طرح حقوق §۳.۱ بند ۳ و ۴): فیش پیش‌نویس ویرایش می‌شود (عنوان، پاداش، کسورات و شرحش، کسر مساعده) و
 * سند پیش‌نویس آن با همان تراکنش دوباره ساخته می‌شود. پیش‌تر برای اصلاح یک رقم فیش باید باطل و دوباره صادر می‌شد. فیش
 * تأییدشده فقط پس از بازگشت به پیش‌نویس ویرایش می‌شود (۴۰۹ `PAYROLL_NOT_DRAFT`؛ تا وقتی سندش پیش‌نویس است) و فیشی که سندش تأیید شده ویرایش نمی‌شود
 * (۴۰۹ `PAYROLL_VOUCHER_NOT_DRAFT`). کارکرد و حقوق ثابت فیش همان صدور می‌ماند؛ قاعده‌های پاداش، کسورات و مساعده همان صدورند.
 */
export async function editDraftPayroll(id: number, input: EditDraftPayrollInput) {
  return idempotentTransaction(async (tx) => {
    const [head] = await tx.select({ personnelId: pieceworkPayrolls.personnelId }).from(pieceworkPayrolls)
      .where(and(eq(pieceworkPayrolls.id, id), eq(pieceworkPayrolls.isDeleted, 0)));
    if (!head) throw new NotFoundError('فیش حقوقی یافت نشد');
    // ترتیب قفل همان صدور فیش: پرسنل، سپس فیش
    const [person] = await tx.select({ fullName: personnel.fullName, isInsuranceCovered: personnel.isInsuranceCovered, isTaxCovered: personnel.isTaxCovered }).from(personnel).where(eq(personnel.id, head.personnelId)).for('update');
    const [before] = await tx.select().from(pieceworkPayrolls)
      .where(and(eq(pieceworkPayrolls.id, id), eq(pieceworkPayrolls.isDeleted, 0))).for('update');
    if (!before) throw new NotFoundError('فیش حقوقی یافت نشد');
    assertPayrollVersion(before, input.version);
    // v10.0.222 (TD-1089): فیش عیدی ویرایش نمی‌شود؛ باطل و دوباره صادر می‌شود
    if (before.isEidi === 1) {
      throw new ConflictError(`فیش ${before.payrollNumber} فیش عیدی است و ویرایش نمی‌شود؛ آن را باطل و دوباره صادر کنید.`, undefined, 'PAYROLL_EIDI_NOT_EDITABLE');
    }
    if (before.status !== 'draft') {
      throw new ConflictError(`فیش ${before.payrollNumber} پیش‌نویس نیست؛ برای ویرایش، دارنده «تأیید فیش حقوق» نخست آن را به پیش‌نویس برگرداند، یا اگر سند حسابداری آن تأیید شده است فیش را باطل و دوباره صادر کنید.`, undefined, 'PAYROLL_NOT_DRAFT');
    }

    const bonuses = fin(input.bonuses ?? before.totalBonuses ?? 0);
    const deductions = fin(input.deductions ?? before.totalDeductions ?? 0);
    const advance = fin(input.advanceDeduction ?? before.advanceDeduction ?? 0);
    const running = fin(input.runningAccountDeduction ?? before.runningAccountDeduction ?? 0);
    const negative = [bonuses.isNegative() && 'پاداش', deductions.isNegative() && 'کسورات', advance.isNegative() && 'کسر مساعده',
      running.isNegative() && 'کسر از حساب جاری همکار'].filter(Boolean);
    if (negative.length > 0) {
      throw new ValidationError(`${negative.join('، ')} فیش نمی‌تواند منفی باشد؛ کاهش حقوق را در «کسورات» و افزایش را در «پاداش» وارد کنید.`, undefined, 'PAYROLL_NEGATIVE_COMPONENT');
    }
    const description = deductions.isPositive() ? String(input.deductionsDescription ?? before.deductionsDescription ?? '').trim() : '';
    if (deductions.isPositive() && !description) {
      throw new ValidationError('برای «سایر کسورات» شرح بنویسید، مثلاً بابت چه چیزی کسر می‌شود.', undefined, 'PAYROLL_DEDUCTIONS_DESCRIPTION_REQUIRED');
    }
    // مانده مساعده از دفتر کل (TD-807) کسر همین فیش را در سند پیش‌نویسش شمرده است؛ پس سقف = مانده + کسر کنونی این فیش
    if (advance.isPositive()) {
      const { outstandingAdvance } = await PayrollPaymentService.getPersonnelAdvanceBalance(before.personnelId, tx);
      const ceiling = fin(outstandingAdvance).add(before.advanceDeduction ?? 0);
      if (advance.greaterThan(ceiling)) {
        throw new PrivateRefusalError(`کسر مساعده (${payrollAmountText(advance)}) از مانده مساعده تسویه‌نشده ${person?.fullName ?? ''} (${payrollAmountText(ceiling)}) بیشتر است.`, 422, 'PAYROLL_ADVANCE_EXCEEDS_BALANCE');
      }
    }
    // v12 colleague sales part B: the same ceiling for the running account (its draft voucher already credited this payslip's
    // deduction, so the ceiling is the debt plus that)
    await assertRunningDeductionWithinDebt(tx, {
      personnelId: before.personnelId, fullName: person?.fullName ?? '', deduction: running, alreadyDeducted: before.runningAccountDeduction ?? 0, statusCode: 422,
    });
    // v10.0.210 (TD-1087): کسورات قانونی با ناخالص تازه؛ مبلغی که پیش‌تر با شرح تغییر کرده می‌ماند مگر دوباره فرستاده شود
    const commission = await resolvePayslipCommission(tx, {
      personnelId: before.personnelId, fullName: person?.fullName ?? '', startIso: before.startDate, endIso: before.endDate, isPrepayment: before.isPrepayment === 1, payrollId: id,
    }, input.salesCommission !== undefined ? input.salesCommission : before.salesCommissionReason ? before.salesCommission.toString() : null, input.salesCommissionReason ?? before.salesCommissionReason);
    const gross = fin(before.totalPieceworkAmount ?? 0).add(before.totalFixedAmount ?? 0).add(bonuses).add(commission.amount);
    const decided = decidedStatutoryParts({ amounts: before, reason: before.statutoryOverrideReason, calculated: before.statutoryCalculated });
    const enteredPart = (key: StatutoryKey) => (input[key] !== undefined ? input[key] : decided.includes(key) ? before[key].toString() : null);
    const statutory = await resolvePayrollStatutory(tx, {
      person: { id: before.personnelId, ...person },
      period: { startIso: before.startDate, endIso: before.endDate, payrollId: id },
      gross,
      commission: commission.amount,
      entered: { employeeInsurance: enteredPart('employeeInsurance'), employerInsurance: enteredPart('employerInsurance'), incomeTax: enteredPart('incomeTax') },
      overrideReason: input.statutoryOverrideReason ?? before.statutoryOverrideReason ?? '',
    });
    const net = gross.subtract(statutory.amounts.employeeInsurance).subtract(statutory.amounts.incomeTax)
      .subtract(deductions).subtract(advance).subtract(running).round(4);
    if (net.isNegative()) {
      throw new PrivateRefusalError(`جمع بیمه، مالیات، کسورات، کسر مساعده و کسر از حساب جاری همکار از اجزای فیش بیشتر است؛ مقادیر را اصلاح کنید.${statutoryRefusalHint(statutory)}`, 422, 'PAYROLL_NET_NEGATIVE');
    }

    // سند فیش پیش‌نویس با همان تراکنش کنار می‌رود و از روی فیش ویرایش‌شده دوباره ساخته می‌شود
    const vouchers = await tx.select({ id: journalVouchers.id, status: journalVouchers.status, voucherNumber: journalVouchers.voucherNumber })
      .from(journalVouchers).where(payrollVouchersWhere(before.id, before.payrollNumber)).for('update');
    const locked = vouchers.find(v => v.status !== 'draft');
    if (locked) {
      throw new ConflictError(`سند حسابداری ${toPersianDigits(locked.voucherNumber)} فیش ${before.payrollNumber} تأیید شده است؛ فیش پیش‌نویس با سند تأییدشده ویرایش نمی‌شود. فیش را باطل و دوباره صادر کنید.`, undefined, 'PAYROLL_VOUCHER_NOT_DRAFT');
    }

    const title = input.title !== undefined && String(input.title).trim() ? String(input.title).trim() : before.title;
    const amounts = {
      totalBonuses: money(bonuses.round(4)),
      totalDeductions: money(deductions.round(4)),
      advanceDeduction: money(advance.round(4)),
      runningAccountDeduction: money(running.round(4)),
      ...commissionPayrollColumns(commission),
      ...statutoryPayrollColumns(statutory),
      netPayable: money(net),
    };
    // v12: who last changed an amount, read by the duty rule; an edit of the words alone leaves it as it was
    const changesAmounts = EDITED_AMOUNTS.some(key => !fin(amounts[key]).equals(fin(before[key] ?? 0)));
    const [after] = await tx.update(pieceworkPayrolls).set({
      title,
      deductionsDescription: description,
      ...amounts,
      amountsEditedById: changesAmounts ? input.userId ?? null : before.amountsEditedById,
      version: before.version + 1,
    }).where(eq(pieceworkPayrolls.id, id)).returning();

    for (const v of vouchers) {
      await VoucherService.voidSourceVoucher({ voucherId: v.id, reason: `ویرایش فیش پیش‌نویس ${before.payrollNumber}`, userId: input.userId, username: input.username, externalTx: tx });
    }
    const voucher = await VoucherSyncService.autoCreateVoucherForPayroll(id, input.userId, input.username, tx, { strict: true });
    await auditPayrollUpdated(tx, before, after, voucher, { req: input.req, userId: input.userId, username: input.username },
      statutoryAuditInfo(statutory));
    return { payroll: after, voucher, statutoryWarning: statutory.warning };
  });
}
