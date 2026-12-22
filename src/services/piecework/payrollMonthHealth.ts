import { and, asc, eq, inArray, or } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { personnel, pieceworkPayrolls } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import { overpaidSharedMonths, type SalaryMonthDifference } from '../../lib/payroll/fixedSalaryProration.js';
import { serviceBoundsOf } from '../../lib/payroll/payrollPeriod.js';
import { salaryTermsOf } from '../../lib/payroll/salaryTerms.js';
import { statutoryMonthDifferences, type StatutoryMonthDifference } from '../../lib/payroll/statutoryDeductions.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import type { HealthCheckTestResult } from '../../types.js';
import { storedSalaryTerms } from '../personnel/personnelSalaryTerms.js';
import { listStatutoryRates, ratesOf } from './payrollStatutory.js';
import { countedPayslip, statutoryAmountsText, statutoryPayslipColumns, statutoryPayslipOf } from './payrollStatutoryMonth.js';

/**
 * v12 (full review fixes, package 2): issued payslips keep their amounts, so the months whose payslips do not agree with the
 * rules of today (a day is paid once; insurance and tax are calculated on the total of the month) are only listed here.
 */

export interface PayslipMonths<T> { personnelId: number; personnelName: string; months: T[] }

function groupByPersonnel<T extends { personnelId: number }>(rows: T[]): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const row of rows) groups.set(row.personnelId, [...(groups.get(row.personnelId) ?? []), row]);
  return groups;
}

/** The personnel whose live payslips share days of a month and together pay more fixed salary than its days earn */
export async function findSharedPayslipDays(): Promise<Array<PayslipMonths<SalaryMonthDifference>>> {
  const payslips = groupByPersonnel(await orm.select({
    personnelId: pieceworkPayrolls.personnelId, payrollNumber: pieceworkPayrolls.payrollNumber,
    startDate: pieceworkPayrolls.startDate, endDate: pieceworkPayrolls.endDate,
    totalFixedAmount: pieceworkPayrolls.totalFixedAmount, fixedSalaryMonths: pieceworkPayrolls.fixedSalaryMonths,
  }).from(pieceworkPayrolls)
    .where(and(eq(pieceworkPayrolls.isDeleted, 0), eq(pieceworkPayrolls.isEidi, 0)))
    .orderBy(asc(pieceworkPayrolls.startDate), asc(pieceworkPayrolls.id)));
  const ids = [...payslips].filter(([, rows]) => rows.length > 1).map(([id]) => id);
  if (ids.length === 0) return [];
  const [people, terms] = await Promise.all([
    orm.select().from(personnel).where(inArray(personnel.id, ids)).orderBy(asc(personnel.id)), storedSalaryTerms(orm, ids),
  ]);
  return people.flatMap(person => {
    const months = overpaidSharedMonths(salaryTermsOf({ ...person, salaryTerms: terms.get(person.id) }), payslips.get(person.id) ?? [], serviceBoundsOf(person));
    return months.length > 0 ? [{ personnelId: person.id, personnelName: person.fullName, months }] : [];
  });
}

export function buildSharedDaysHealthTest(entries: Array<PayslipMonths<SalaryMonthDifference>>): HealthCheckTestResult {
  return {
    id: 'payroll_shared_days',
    category: 'accounts',
    title: 'فیش‌های حقوقی با روز مشترک',
    description: 'هر روز یک ماه یک بار حقوق ثابت دارد، حتی اگر دو فیش آن روز را پوشش دهند. فیش‌هایی که پیش از این قاعده صادر شده‌اند خودکار عوض نمی‌شوند',
    status: entries.length > 0 ? 'warning' : 'healthy',
    scoreImpact: 0,
    count: entries.length,
    message: entries.length === 0
      ? 'هیچ دو فیشی برای یک روز حقوق ثابت اضافه نداده‌اند.'
      : `فیش‌های ${toPersianDigits(String(entries.length))} نفر از پرسنل روز مشترک دارند و روی هم بیشتر از حقوق روزهای آن ماه شده‌اند. برای اصلاح، یکی از فیش‌ها را باطل و دوباره صادر کنید؛ اگر فیش پرداخت شده است، تفاوت را در «سایر کسورات» فیش بعدی با شرح وارد کنید.`,
    items: entries.map(e => ({
      id: e.personnelId,
      code: String(e.personnelId),
      title: e.personnelName || 'پرسنل',
      subtitle: e.months.map(m => `${toPersianDigits(m.month)}: ${fin(m.difference).toNumber().toLocaleString('fa-IR')} ریال بیشتر`).join('؛ '),
      details: e.months.map(m => `${toPersianDigits(m.month)}: فیش ${m.payslips.join('، ')}`).join('؛ '),
    })),
    metrics: { payrollSharedDays: entries.length },
  };
}

/** The covered personnel whose payslips of a month hold another insurance or tax than the calculation on the total of the month */
export async function findStatutoryMonthGaps(): Promise<Array<PayslipMonths<StatutoryMonthDifference>>> {
  const people = await orm.select({ id: personnel.id, fullName: personnel.fullName, insurance: personnel.isInsuranceCovered, tax: personnel.isTaxCovered })
    .from(personnel).where(or(eq(personnel.isInsuranceCovered, 1), eq(personnel.isTaxCovered, 1))).orderBy(asc(personnel.id));
  if (people.length === 0) return [];
  const [rates, rows] = await Promise.all([
    listStatutoryRates(),
    orm.select({ ...statutoryPayslipColumns, personnelId: pieceworkPayrolls.personnelId })
      .from(pieceworkPayrolls).where(and(countedPayslip(), inArray(pieceworkPayrolls.personnelId, people.map(p => p.id))))
      .orderBy(asc(pieceworkPayrolls.id)),
  ]);
  const payslips = groupByPersonnel(rows);
  const ratesOfYear = (year: number) => { const view = rates.find(r => r.jalaliYear === year); return view ? ratesOf(view) : null; };
  return people.flatMap(person => {
    const own = (payslips.get(person.id) ?? []).map(statutoryPayslipOf);
    const months = statutoryMonthDifferences(own, ratesOfYear, { insurance: person.insurance === 1, tax: person.tax === 1 });
    return months.length > 0 ? [{ personnelId: person.id, personnelName: person.fullName, months }] : [];
  });
}

function gapText({ difference }: StatutoryMonthDifference): string {
  const side = (more: boolean) => statutoryAmountsText({
    employeeInsurance: fin(difference.employeeInsurance).isPositive() === more ? difference.employeeInsurance : '0',
    employerInsurance: fin(difference.employerInsurance).isPositive() === more ? difference.employerInsurance : '0',
    incomeTax: fin(difference.incomeTax).isPositive() === more ? difference.incomeTax : '0',
  });
  return [[side(true), 'بیشتر'], [side(false), 'کمتر']].filter(([text]) => text).map(([text, word]) => `${text} ${word}`).join('، ');
}

export function buildStatutoryMonthHealthTest(entries: Array<PayslipMonths<StatutoryMonthDifference>>): HealthCheckTestResult {
  return {
    id: 'payroll_statutory_month_total',
    category: 'accounts',
    title: 'بیمه و مالیات حقوق ناهمخوان با جمع ماه',
    description: 'بیمه و مالیات هر ماه روی جمع فیش‌های همان ماه حساب می‌شود. ماه هر فیش، ماه پایان دوره آن است. وقتی یکی از فیش‌های ماه باطل شود، نرخ‌های سال عوض شود یا فیش‌ها پیش از این قاعده صادر شده باشند، مبلغ فیش‌های مانده خودکار عوض نمی‌شود. ماهی که هیچ فیشش بیمه (یا مالیات) ندارد برای همان بخش بررسی نمی‌شود',
    status: entries.length > 0 ? 'warning' : 'healthy',
    scoreImpact: 0,
    count: entries.length,
    message: entries.length === 0
      ? 'بیمه و مالیات ماه‌های بررسی‌شده با جمع فیش‌های همان ماه می‌خواند.'
      : `بیمه یا مالیات فیش‌های ${toPersianDigits(String(entries.length))} نفر از پرسنل با محاسبه روی جمع ماه نمی‌خواند. فیش پیش‌نویس را ویرایش و ذخیره کنید تا دوباره حساب شود (مبلغی که با شرح تغییر کرده می‌ماند، مگر کادرش را خالی کنید) و فیش تأییدشده را باطل و دوباره صادر کنید؛ فیش پرداخت‌شده تنها پس از ابطال پرداختش باطل می‌شود.`,
    items: entries.map(e => ({
      id: e.personnelId,
      code: String(e.personnelId),
      title: e.personnelName || 'پرسنل',
      subtitle: e.months.map(m => `${toPersianDigits(m.month)}: ${gapText(m)}`).join('؛ '),
      details: e.months.map(m => `${toPersianDigits(m.month)}: فیش ${m.payslips.join('، ')}${m.decided.length > 0 ? ` (برای فیش ${m.decided.join('، ')}، به‌جای مبلغی که با شرح تغییر کرده، مبلغ محاسبه‌شده شمرده شده است)` : ''}`).join('؛ '),
    })),
    metrics: { payrollStatutoryMonthGaps: entries.length },
  };
}
