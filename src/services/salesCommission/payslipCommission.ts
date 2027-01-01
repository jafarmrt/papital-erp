import { orm, type DbExecutor } from '../../db/drizzle.js';
import { PrivateRefusalError, ValidationError } from '../../errors/customErrors.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { payrollAmountText } from '../../lib/payroll/payrollCurrency.js';
import { COMMISSION_REASON_MAX, type PayslipCommissionPreview } from '../../lib/salesCommission/payslipCommission.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { commissionTermsOf } from './commissionTerms.service.js';
import { sellerCommissions, type SellerCommission } from './sellerCommission.js';

/**
 * v12 evaluation: «پورسانت فروش» of a payslip (docs/rules/payroll.md «Sales Commission»). The amount is what is earned up to the
 * end of the period less what the live payslips were given; when that is a minus the payslip takes 0 and the minus waits for
 * the next one, so a return never lowers a salary. Another amount is taken only with a reason, and no other payslip makes up
 * for it, because the payslips are counted with the calculated amount.
 */
export interface PayslipCommissionPeriod {
  personnelId: number;
  startIso: string;
  endIso: string;
  /** a prepayment holds the fixed salary alone */
  isPrepayment?: boolean;
  /** the payslip itself when it is already stored (a draft edit) */
  payrollId?: number;
}

const NONE: PayslipCommissionPreview = { calculated: null, ofPeriod: '0', earlier: '0', carried: '0' };

export async function suggestPayslipCommission(db: DbExecutor, period: PayslipCommissionPeriod): Promise<PayslipCommissionPreview> {
  if (period.isPrepayment) return NONE;
  const own = (await sellerCommissions(db, [period.personnelId], period.endIso)).get(period.personnelId);
  return own ? previewOf(own, period) : NONE;
}

function previewOf(own: SellerCommission, { startIso, endIso, payrollId }: PayslipCommissionPeriod): PayslipCommissionPreview {
  const due = own.dueOn(endIso, payrollId).round(0);
  const dayBefore = new Date(Date.parse(`${startIso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const ofPeriod = own.earnedBy(endIso).subtract(own.earnedBy(dayBefore));
  return {
    calculated: (due.isPositive() ? due : fin(0)).toString(),
    ofPeriod: ofPeriod.toString(),
    earlier: due.subtract(ofPeriod).toString(),
    carried: (due.isNegative() ? due.abs() : fin(0)).toString(),
  };
}

/** The commission each of these personnel would be given with a payslip of the period: the ones with nothing to get are left out */
export async function personnelWithCommissionDue(db: DbExecutor, personnelIds: number[], endIso: string): Promise<Set<number>> {
  const sellers = await sellerCommissions(db, [...(await commissionTermsOf(db, personnelIds)).keys()], endIso);
  return new Set([...sellers].filter(([, own]) => own.dueOn(endIso).greaterThanOrEqual(1)).map(([id]) => id));
}

export interface PayslipCommission {
  amount: string;
  reason: string;
  preview: PayslipCommissionPreview;
}

/** The commission of a payslip that is issued or edited; `entered` empty = the calculated amount */
export async function resolvePayslipCommission(
  db: DbExecutor, period: PayslipCommissionPeriod & { fullName: string }, entered: DecimalValue | null, reason: string | undefined,
): Promise<PayslipCommission> {
  const preview = await suggestPayslipCommission(db, period);
  const typed = entered !== undefined && entered !== null && String(entered).trim() !== '';
  const amount = typed ? fin(entered).round(4) : fin(preview.calculated ?? 0);
  if (amount.isNegative()) {
    throw new ValidationError('پورسانت فروش فیش نمی‌تواند منفی باشد؛ کمبود آن خودش از پورسانت فیش بعدی کم می‌شود.', undefined, 'PAYROLL_NEGATIVE_COMPONENT');
  }
  if (preview.calculated === null) {
    if (amount.isZero()) return { amount: '0', reason: '', preview };
    throw new PrivateRefusalError(
      period.isPrepayment
        ? 'فیش پیش‌پرداخت فقط حقوق ثابت را می‌پردازد و پورسانت فروش ندارد.'
        : `برای ${period.fullName} درصد پورسانت ثبت نشده است؛ مبلغ را در «پاداش» وارد کنید، یا درصد او را در صفحهٔ «پورسانت فروش» ثبت کنید.`,
      422, 'PAYROLL_COMMISSION_NOT_A_SELLER',
    );
  }
  const changed = amount.subtract(preview.calculated).abs().greaterThanOrEqual(1);
  const note = String(reason ?? '').trim().slice(0, COMMISSION_REASON_MAX);
  if (changed && !note) {
    throw new PrivateRefusalError(
      `پورسانت فروش فیش با مبلغ محاسبه‌شده (${payrollAmountText(preview.calculated)}) فرق دارد؛ دلیل تغییر را بنویسید.`,
      422, 'PAYROLL_COMMISSION_REASON_REQUIRED', { calculated: preview.calculated },
    );
  }
  return { amount: amount.toString(), reason: changed ? note : '', preview };
}

/** The columns of the payslip row */
export const commissionPayrollColumns = (commission: PayslipCommission) => ({
  salesCommission: money(commission.amount),
  salesCommissionCalculated: commission.preview.calculated === null ? null : money(commission.preview.calculated),
  salesCommissionReason: commission.reason,
});

/** The preview of the payslip windows; the period as they hold it */
export async function previewPayslipCommission(input: { personnelId: number; startDate: string; endDate: string; payrollId?: number }): Promise<PayslipCommissionPreview> {
  const startIso = requireStorageDate(input.startDate, 'تاریخ شروع دوره فیش');
  const endIso = requireStorageDate(input.endDate, 'تاریخ پایان دوره فیش');
  if (!startIso || !endIso || startIso > endIso) {
    throw new ValidationError('بازه فیش معتبر نیست: تاریخ شروع نباید بعد از پایان باشد.', undefined, 'PAYROLL_PERIOD_INVALID');
  }
  return suggestPayslipCommission(orm, { personnelId: input.personnelId, startIso, endIso, payrollId: input.payrollId });
}
