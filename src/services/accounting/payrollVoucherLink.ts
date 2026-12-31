import { and, eq, inArray, isNull, or, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { journalVouchers } from '../../db/schema.js';

/**
 * TD-242: یافتن سند حسابداری یک فیش حقوقی پرکیسی.
 *
 * سند فیش فقط از پیوند صریح journal_vouchers.source_payroll_id یافته می‌شود (مهاجرت 0035، همان الگوی
 * source_document_id در TD-193). اسناد معکوس/اصلاحی (REV-V…، CORR-V…، VOID-REPOST-V…، REPOST-V…) ماژول
 * مرجع 'payroll' را نگه می‌دارند ولی reference_id آن‌ها شناسه «سند حسابداری مبدأ» است؛ پس جست‌وجو با
 * (reference_module = 'payroll', reference_id = شناسه فیش) سند فیش دیگری را برمی‌گرداند.
 *
 * «سند قدیمی بدون پیوند»: سندی که پیش از مهاجرت 0035 دقیقاً با الگوی VoucherSync صادر شده
 * (voucher_type = 'payroll'، reference_module = 'payroll'، reference_id = شناسه فیش و reference_number = شماره فیش)
 * ولی مهاجرت آن را پیوند نداد چون فیش بیش از یک سند این‌چنینی داشت. این اسناد هرگز سند معکوس/اصلاحی نیستند
 * (شماره عطف آن‌ها پیشوند REV-V/CORR-V/… دارد) و همچنان سند همان فیش شمرده می‌شوند تا سند دوم صادر نشود و
 * ابطال فیش آن‌ها را هم باطل کند.
 */

type PayrollVoucherRef = {
  id: number;
  sourcePayrollId: number | null;
  referenceId: number | null;
  referenceNumber: string | null;
  voucherType: string | null;
};

function legacyPayrollVoucherShape(): SQL {
  return and(
    isNull(journalVouchers.sourcePayrollId),
    eq(journalVouchers.voucherType, 'payroll'),
    eq(journalVouchers.referenceModule, 'payroll'),
  ) as SQL;
}

/** سندهای یک فیش، حذف‌شده‌ها هم: سند پیوندشده یا سند قدیمی بدون پیوند با الگوی دقیق VoucherSync. */
export function payrollVoucherLinkWhere(payrollId: number, payrollNumber: string): SQL {
  return or(
    eq(journalVouchers.sourcePayrollId, payrollId),
    and(
      legacyPayrollVoucherShape(),
      eq(journalVouchers.referenceId, payrollId),
      eq(journalVouchers.referenceNumber, payrollNumber.trim()),
    ),
  ) as SQL;
}

/** اسناد فعال یک فیش */
export function payrollVouchersWhere(payrollId: number, payrollNumber: string): SQL {
  return and(eq(journalVouchers.isDeleted, 0), payrollVoucherLinkWhere(payrollId, payrollNumber)) as SQL;
}

/**
 * نامزدهای سند فعال چند فیش (برای فهرست). تطبیق شماره فیش برای اسناد بدون پیوند با
 * `pickPayrollVoucher` در TypeScript انجام می‌شود.
 */
export function payrollVouchersForListWhere(payrollIds: number[]): SQL {
  return and(
    eq(journalVouchers.isDeleted, 0),
    or(
      inArray(journalVouchers.sourcePayrollId, payrollIds),
      and(legacyPayrollVoucherShape(), inArray(journalVouchers.referenceId, payrollIds)),
    ),
  ) as SQL;
}

/** آیا این سند سند قدیمی بدون پیوندِ همین فیش است؟ */
export function isLegacyPayrollVoucher(v: PayrollVoucherRef, payrollId: number, payrollNumber: string): boolean {
  return v.sourcePayrollId === null
    && v.voucherType === 'payroll'
    && v.referenceId === payrollId
    && (v.referenceNumber || '') === payrollNumber.trim();
}

/**
 * سند حسابداری یک فیش از میان نامزدها، همیشه همان سند (ترتیب ثابت): سند پیوندشده؛ در غیر این صورت قدیمی‌ترین
 * سند بدون پیوند با الگوی دقیق VoucherSync.
 */
export function pickPayrollVoucher<T extends PayrollVoucherRef>(candidates: T[], payrollId: number, payrollNumber: string): T | undefined {
  const linked = candidates.find(v => v.sourcePayrollId === payrollId);
  if (linked) return linked;
  return candidates
    .filter(v => isLegacyPayrollVoucher(v, payrollId, payrollNumber))
    .sort((a, b) => a.id - b.id)[0];
}

/** The live voucher of a payslip, read with the caller's transaction; undefined when it has none. */
export async function readPayrollVoucher(tx: DbExecutor, payrollId: number, payrollNumber: string) {
  const candidates = await tx
    .select({
      id: journalVouchers.id,
      sourcePayrollId: journalVouchers.sourcePayrollId,
      referenceId: journalVouchers.referenceId,
      referenceNumber: journalVouchers.referenceNumber,
      voucherType: journalVouchers.voucherType,
      date: journalVouchers.date,
    })
    .from(journalVouchers)
    .where(payrollVouchersWhere(payrollId, payrollNumber));
  return pickPayrollVoucher(candidates, payrollId, payrollNumber);
}

/**
 * v11 phase 6.1a (M12): wages are paid on or after the day the payslip's voucher records them. That day when a payment of
 * `payIso` comes before it, else null (a legacy voucher without an ISO date refuses nothing).
 */
export function payrollAccruedAfter(voucher: { date: string | null } | undefined, payIso: string): string | null {
  const accruedOn = String(voucher?.date ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(accruedOn) && payIso < accruedOn ? accruedOn : null;
}
