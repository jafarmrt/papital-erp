import { and, asc, eq, gte, lte } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { pieceworkPayrolls } from '../../db/schema.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { daysOfMonth } from '../../lib/payroll/fixedSalaryProration.js';
import {
  decidedStatutoryParts, type StatutoryAmounts, type StatutoryCalculated, type StatutoryKey, type StatutoryPayslip, type StatutorySuggestion,
} from '../../lib/payroll/statutoryDeductions.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';

/**
 * v12 (full review fixes, package 2): insurance and payroll tax are monthly, so they are calculated on the total of the live
 * payslips whose period ends in a Jalali month, the payslips «فهرست بیمه و مالیات» shows for that month. A payslip issued before the split (`is_statutory_split = 0`) kept its deductions among «سایر
 * کسورات», and an eidi payslip has a rule of its own; neither is counted.
 */

const LABELS: Array<[StatutoryKey, string]> = [
  ['employeeInsurance', 'بیمه سهم کارگر'],
  ['employerInsurance', 'بیمه سهم کارفرما'],
  ['incomeTax', 'مالیات حقوق'],
];

export const statutoryPayslipColumns = {
  id: pieceworkPayrolls.id,
  payrollNumber: pieceworkPayrolls.payrollNumber,
  startIso: pieceworkPayrolls.startDate,
  endIso: pieceworkPayrolls.endDate,
  piecework: pieceworkPayrolls.totalPieceworkAmount,
  fixed: pieceworkPayrolls.totalFixedAmount,
  bonuses: pieceworkPayrolls.totalBonuses,
  commission: pieceworkPayrolls.salesCommission,
  employeeInsurance: pieceworkPayrolls.employeeInsurance,
  employerInsurance: pieceworkPayrolls.employerInsurance,
  incomeTax: pieceworkPayrolls.incomeTax,
  overrideReason: pieceworkPayrolls.statutoryOverrideReason,
  calculated: pieceworkPayrolls.statutoryCalculated,
};

export const countedPayslip = () => and(eq(pieceworkPayrolls.isDeleted, 0), eq(pieceworkPayrolls.isEidi, 0), eq(pieceworkPayrolls.isStatutorySplit, 1));

type StatutoryPayslipRow = Record<Exclude<keyof typeof statutoryPayslipColumns, 'calculated' | StatutoryKey>, unknown> & Record<StatutoryKey, DecimalValue> & { calculated: StatutoryCalculated | null };

/**
 * A part changed with a reason counts with its calculated amount. One that was never calculated (no coverage or no rates then,
 * or a payslip from before migration 0061) counts with the amount the payslip holds.
 */
export function statutoryPayslipOf(row: StatutoryPayslipRow): StatutoryPayslip {
  const { calculated } = row;
  const replaced = decidedStatutoryParts({ amounts: row, reason: String(row.overrideReason ?? ''), calculated }).filter(key => (calculated?.[key] ?? null) !== null);
  const text = (value: unknown) => fin((value ?? 0) as DecimalValue).toString();
  const taken = (key: StatutoryKey) => text(replaced.includes(key) ? calculated?.[key] : row[key]);
  return {
    id: Number(row.id),
    payrollNumber: String(row.payrollNumber ?? ''),
    startIso: String(row.startIso ?? ''),
    endIso: String(row.endIso ?? ''),
    gross: fin(text(row.piecework)).add(text(row.fixed)).add(text(row.bonuses)).add(text(row.commission)).toString(),
    commission: text(row.commission),
    employeeInsurance: taken('employeeInsurance'),
    employerInsurance: taken('employerInsurance'),
    incomeTax: taken('incomeTax'),
    decided: replaced.length > 0,
    calculated: LABELS.map(([key]) => key).filter(key => (calculated?.[key] ?? null) !== null),
  };
}

/** The counted payslips of a personnel whose period ends in the Jalali month of `endIso` */
export async function payslipsOfStatutoryMonth(db: DbExecutor, personnelId: number, endIso: string): Promise<StatutoryPayslip[]> {
  const days = daysOfMonth(isoToJalaliDate(endIso).slice(0, 7));
  const rows = await db.select(statutoryPayslipColumns).from(pieceworkPayrolls)
    .where(and(
      eq(pieceworkPayrolls.personnelId, personnelId), countedPayslip(),
      gte(pieceworkPayrolls.endDate, days[0]), lte(pieceworkPayrolls.endDate, days[days.length - 1]),
    ))
    .orderBy(asc(pieceworkPayrolls.id));
  return rows.map(statutoryPayslipOf);
}

/** The non-zero amounts in words, e.g. «بیمه سهم کارگر ۷٬۰۰۰ ریال و مالیات حقوق ۵۰۰ ریال» */
export function statutoryAmountsText(amounts: StatutoryAmounts): string {
  return LABELS.filter(([key]) => !fin(amounts[key]).isZero())
    .map(([key, label]) => `${label} ${fin(amounts[key]).abs().toNumber().toLocaleString('fa-IR')} ریال`).join(' و ');
}

const withoutParts = (amounts: StatutoryAmounts, parts: StatutoryKey[]): StatutoryAmounts => ({ ...amounts, ...Object.fromEntries(parts.map(key => [key, '0'])) });

/**
 * Told when the other payslips of the month took more, or less, than their part of its total. `decided` are the parts of this
 * payslip that somebody typed: it does not take the missing part of those.
 */
export function statutoryMonthWarning({ counted, excess, shortfall }: StatutorySuggestion, decided: StatutoryKey[] = []): string | null {
  if (!counted) return null;
  const numbers = counted.payslips.join('، ');
  const [more, less] = [statutoryAmountsText(excess), statutoryAmountsText(withoutParts(shortfall, decided))];
  return [
    more && `بیمه و مالیات محاسبه‌شده فیش‌های دیگر این ماه (${numbers}) از محاسبه روی جمع ماه بیشتر است: ${more}. این فیش آن را برنمی‌گرداند. فیش پیش‌نویس با ویرایش و ذخیره دوباره حساب می‌شود، مگر مبلغش با شرح تغییر کرده باشد؛ فیش تأییدشده با ابطال و صدور دوباره.`,
    less && `در فیش‌های دیگر این ماه (${numbers}) کمتر از سهم آنها کسر شده است و مبلغ محاسبه‌شده این فیش آن را هم دارد: ${less}. اگر نباید از این فیش کسر شود، مبلغ دیگری با شرح وارد کنید.`,
  ].filter(Boolean).join(' ') || null;
}

/** Added to the refusal of a negative net when other payslips of the month raised the calculated insurance and tax of this one */
export function statutoryRefusalHint({ suggestion, decided }: { suggestion: StatutorySuggestion; decided: StatutoryKey[] }): string {
  const { counted, employeeInsurance, incomeTax } = suggestion;
  const text = statutoryAmountsText(withoutParts({ employeeInsurance, employerInsurance: '0', incomeTax }, decided));
  return counted && text
    ? ` این مبلغ روی جمع ماه و با فیش ${counted.payslips.join('، ')} حساب شده است: ${text}؛ اگر باید کمتر کسر شود، مبلغ دیگری با شرح وارد کنید.`
    : '';
}

/** The line of the payslip notes that says its insurance and tax were calculated together with other payslips */
export function statutoryMonthNote({ suggestion, overrideReason }: { suggestion: StatutorySuggestion; overrideReason: string }): string {
  return suggestion.counted && !overrideReason ? `هنگام صدور، بیمه و مالیات روی جمع ماه و با فیش ${suggestion.counted.payslips.join('، ')} حساب شد` : '';
}
