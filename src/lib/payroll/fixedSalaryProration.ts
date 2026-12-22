import { gregorianToJalali, isoToJalaliDate, toStorageDate } from '../../utils/calendarDate.js';
import { jalaliToGregorian } from '../../utils/dateUtils.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';
import type { ServiceBounds } from './payrollPeriod.js';
import { fixedSalaryOf, salaryTermOn, salaryTermsBetween, type SalaryTerm } from './salaryTerms.js';

/**
 * v8.0.30 (TD-284، تصمیم مالک محصول — گزینه ب): سهم حقوق ثابت فیش برای هر ماه شمسیِ بازه جدا حساب می‌شود و ماه ناقص به
 * نسبت روزها. پیش‌تر هر فیش یک ماه کامل حقوق می‌گرفت (به ماه شمسی تاریخ شروع): فیش دوماهه یک ماه و فیش نیم‌ماهه ماه کامل.
 *
 * قاعده هر ماه (تا جمع فیش‌های یک ماه دقیقاً حقوق روزهای همان ماه شود؛ v12: روزهای یکتا و حقوق همان روز):
 *   روزهای پوشش‌داده‌شده = اجتماع روزهای فیش‌های پیشین آن ماه و روزهای این فیش (روز مشترک یک بار شمرده می‌شود)
 *   سهم این فیش = گرد(جمع حقوق ماهانه هر روز پوشش‌داده‌شده ÷ روزهای ماه، به ریال) − سهم فیش‌های پیشین آن ماه (کف ۰)
 * این فایل بی‌وابستگی به پایگاه‌داده است و سرور (صدور فیش) و مرورگر (راهنمای فرم صدور) هر دو از آن می‌خوانند.
 */

/** سهم حقوق ثابت یک ماه شمسی در یک فیش (piecework_payrolls.fixed_salary_months) */
export interface FixedSalaryMonthShare {
  /** ماه شمسی `YYYY/MM` */
  month: string;
  /** روزهای تازه این فیش در آن ماه؛ v12: روزی که در فیش پیشین آمده شمرده نمی‌شود (صفر = فقط مانده یا تفاوت حقوق ماه) */
  days: number;
  /** روزهای آن ماه شمسی (۲۹ تا ۳۱) */
  monthDays: number;
  /** سهم ریالی (رشته دهدهی، گردشده به ریال) */
  amount: string;
  /** v12: the ISO days of the month this payslip covers, both ends included; absent on older payslips */
  from?: string;
  to?: string;
  /** v12: the part of `amount` that settles the earlier payslips of the month at the salary of their days (may be negative) */
  difference?: string;
}

/** What a month of a payslip that adds no new day is called in its note, its rows and the issue form */
export const FIXED_SALARY_REMAINDER_LABEL = 'مانده یا تفاوت حقوق ماه';

export interface PriorFixedGrant {
  month: string;
  /** ISO days of the month the earlier payslip covers, both ends included */
  from: string;
  to: string;
  /** only this many of those days, which ones is not known (an older payslip whose service dates were changed later) */
  days?: number;
  amount: DecimalValue;
}

/** فیش پیشین (یا ردیف فهرست فیش‌ها) برای محاسبه سهم‌های پیشین */
export interface PayrollFixedSalarySource {
  startDate?: string | null;
  endDate?: string | null;
  totalFixedAmount?: DecimalValue;
  fixedSalaryMonths?: FixedSalaryMonthShare[] | null;
}

const DAY_MS = 86_400_000;
const pad2 = (n: number): string => String(n).padStart(2, '0');

function isoToUtc(iso: string): number {
  return Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
}

const utcToIso = (utc: number): string => new Date(utc).toISOString().slice(0, 10);

/** Days from an ISO day to a later one (0 = the same day) */
const daysApart = (fromIso: string, toIso: string): number => Math.round((isoToUtc(toIso) - isoToUtc(fromIso)) / DAY_MS);

function jalaliMonthStartUtc(jy: number, jm: number): number {
  const [gy, gm, gd] = jalaliToGregorian(jy, jm, 1);
  return Date.UTC(gy, gm - 1, gd);
}

function nextJalaliMonth(jy: number, jm: number): [number, number] {
  return jm === 12 ? [jy + 1, 1] : [jy, jm + 1];
}

/** The first and last ISO day of the Jalali month `YYYY/MM` */
function jalaliMonthRange(month: string): { from: string; to: string } {
  const jy = Number(month.slice(0, 4));
  const jm = Number(month.slice(5, 7));
  const [ny, nm] = nextJalaliMonth(jy, jm);
  return { from: utcToIso(jalaliMonthStartUtc(jy, jm)), to: utcToIso(jalaliMonthStartUtc(ny, nm) - DAY_MS) };
}

/** تعداد روزهای ماه شمسی `YYYY/MM` */
export function jalaliMonthDays(month: string): number {
  const { from, to } = jalaliMonthRange(month);
  return daysApart(from, to) + 1;
}

export interface JalaliMonthPart { month: string; from: string; to: string; coveredDays: number; monthDays: number }

/** ماه‌های شمسی بازه [startIso, endIso] (هر دو شامل) با روزهای پوشش‌داده‌شده و روزهای ماه */
export function jalaliMonthsInPeriod(startIso: string, endIso: string): JalaliMonthPart[] {
  if (!Number.isFinite(isoToUtc(startIso)) || !Number.isFinite(isoToUtc(endIso)) || startIso > endIso) return [];
  let [jy, jm] = gregorianToJalali(Number(startIso.slice(0, 4)), Number(startIso.slice(5, 7)), Number(startIso.slice(8, 10)));
  const months: JalaliMonthPart[] = [];
  for (;;) {
    const month = `${jy}/${pad2(jm)}`;
    const range = jalaliMonthRange(month);
    if (range.from > endIso) break;
    const from = range.from > startIso ? range.from : startIso;
    const to = range.to < endIso ? range.to : endIso;
    months.push({ month, from, to, coveredDays: daysApart(from, to) + 1, monthDays: daysApart(range.from, range.to) + 1 });
    [jy, jm] = nextJalaliMonth(jy, jm);
  }
  return months;
}

/**
 * The days of a month a payslip issued before v12 covers: it stored only their number. They are the days of its period in that
 * month, cut by the start or the end of the service when the number says so; when no cut gives that number, `days` of them.
 */
function coveredDaysOf(entry: FixedSalaryMonthShare, payroll: PayrollFixedSalarySource, service: ServiceBounds): Pick<PriorFixedGrant, 'from' | 'to' | 'days'> | null {
  if (entry.from && entry.to) return { from: entry.from, to: entry.to };
  const days = Number(entry.days) || 0;
  if (days <= 0 || !/^\d{4}\/\d{2}$/.test(entry.month)) return null;
  const month = jalaliMonthRange(entry.month);
  const later = (a: string, b: string | null) => (b && b > a ? b : a);
  const earlier = (a: string, b: string | null) => (b && b < a ? b : a);
  const from = later(month.from, toStorageDate(payroll.startDate ?? '') || null);
  const to = earlier(month.to, toStorageDate(payroll.endDate ?? '') || null);
  const candidates = [
    { from, to },
    { from: later(from, service.startIso), to },
    { from, to: earlier(to, service.endIso) },
    { from: later(from, service.startIso), to: earlier(to, service.endIso) },
  ];
  const exact = candidates.find(range => range.from <= range.to && daysApart(range.from, range.to) + 1 === days);
  return exact ?? { from, to, days };
}

/**
 * سهم‌های حقوق ثابت یک فیش پیشین. فیش پیش از v8.0.30 تفکیک ماهانه ندارد: کل حقوق ثابت آن به ماه شمسی تاریخ شروعش
 * و به‌اندازه همه روزهای آن ماه نسبت داده می‌شود (همان قاعده پیشین «یک بار در ماه»).
 * v12: روزهای پس از پایان همکاری حقوق ندارند، حتی اگر پایان همکاری پس از صدور فیش وارد شده باشد؛ مبلغ آنها پرداخت‌شده می‌ماند.
 */
export function priorFixedGrantsOf(payroll: PayrollFixedSalarySource, service: ServiceBounds): PriorFixedGrant[] {
  const { endIso } = service;
  return issuedGrantsOf(payroll, service).map(grant => (endIso && endIso < grant.to ? { ...grant, to: endIso } : grant));
}

function issuedGrantsOf(payroll: PayrollFixedSalarySource, service: ServiceBounds): PriorFixedGrant[] {
  const months = Array.isArray(payroll.fixedSalaryMonths) ? payroll.fixedSalaryMonths : [];
  if (months.length > 0) {
    return months.flatMap(m => {
      const range = coveredDaysOf(m, payroll, service);
      return range ? [{ month: m.month, ...range, amount: m.amount }] : [];
    });
  }
  if (!fin(payroll.totalFixedAmount ?? 0).isPositive()) return [];
  const month = isoToJalaliDate(payroll.startDate ?? '').slice(0, 7);
  if (!/^\d{4}\/\d{2}$/.test(month)) return [];
  return [{ month, ...jalaliMonthRange(month), amount: payroll.totalFixedAmount }];
}

/** The fixed salary of a set of days of one month: each day at the salary in force on it, rounded to the rial once */
function salaryOfDays(terms: SalaryTerm[], days: string[], monthDays: number): FinancialDecimal {
  const perTerm = new Map<SalaryTerm, number>();
  for (const day of days) {
    const term = salaryTermOn(terms, day);
    perTerm.set(term, (perTerm.get(term) ?? 0) + 1);
  }
  let sum = fin(0);
  for (const [term, count] of perTerm) sum = sum.add(fixedSalaryOf(term).multiply(count));
  return sum.divide(monthDays, 10).round(0);
}

/** The ISO days of the Jalali month `YYYY/MM` */
export function daysOfMonth(month: string): string[] {
  const { from, to } = jalaliMonthRange(month);
  return Array.from({ length: daysApart(from, to) + 1 }, (_, index) => utcToIso(isoToUtc(from) + index * DAY_MS));
}

/** The days of a month its payslips cover; a payslip that knows only their number takes days outside [from, to] first */
function countedDays(calendar: string[], grants: PriorFixedGrant[], from: string, to: string): Set<string> {
  const covers = (grant: PriorFixedGrant, day: string) => grant.from <= day && day <= grant.to;
  const counted = new Set(calendar.filter(day => grants.some(grant => grant.days === undefined && covers(grant, day))));
  const inside = (day: string) => Number(from <= day && day <= to);
  // one order for the server and the form, whatever order the payslips were read in
  const byNumber = grants.filter(grant => grant.days !== undefined)
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || Number(a.days) - Number(b.days));
  for (const grant of byNumber) {
    const free = calendar.filter(day => covers(grant, day) && !counted.has(day)).sort((a, b) => inside(a) - inside(b));
    for (const day of free.slice(0, grant.days)) counted.add(day);
  }
  return counted;
}

/** سهم حقوق ثابت فیش بازه [startIso, endIso] با حقوق هر روز (`terms`)، پس از کسر سهم فیش‌های پیشین هر ماه */
export function computeFixedSalaryShares(
  terms: SalaryTerm[],
  startIso: string,
  endIso: string,
  prior: PriorFixedGrant[],
): { total: FinancialDecimal; months: FixedSalaryMonthShare[] } {
  let total = fin(0);
  const months: FixedSalaryMonthShare[] = [];
  for (const { month, from, to, monthDays } of jalaliMonthsInPeriod(startIso, endIso)) {
    const earlier = prior.filter(p => p.month === month);
    const earlierAmount = earlier.reduce((sum, p) => sum.add(p.amount ?? 0), fin(0));
    const calendar = daysOfMonth(month);
    const counted = countedDays(calendar, earlier, from, to);
    const added = calendar.filter(day => from <= day && day <= to && !counted.has(day));
    const left = salaryOfDays(terms, [...counted, ...added], monthDays).subtract(earlierAmount);
    const share = left.isNegative() ? fin(0) : left;
    // beyond the rounding of a rial, what the new days alone do not explain belongs to the earlier payslips of the month
    const difference = share.subtract(salaryOfDays(terms, added, monthDays));
    months.push({
      month, days: added.length, monthDays, amount: share.toString(), from, to,
      ...(difference.abs().greaterThan(1) ? { difference: difference.toString() } : {}),
    });
    total = total.add(share);
  }
  return { total, months };
}

export interface SalaryMonthDifference {
  /** Jalali month `YYYY/MM` */
  month: string;
  /** The live payslips that cover days of the month, oldest first */
  payslips: string[];
  /** Their fixed salary minus the salary of those days (negative = paid less) */
  difference: string;
}

/** The months whose issued payslips hold another fixed salary than `terms` give their days, beyond the rounding of a rial */
export function salaryMonthDifferences(
  terms: SalaryTerm[],
  payslips: Array<PayrollFixedSalarySource & { payrollNumber: string }>,
  service: ServiceBounds,
): SalaryMonthDifference[] {
  const months = new Map<string, { payslips: string[]; grants: PriorFixedGrant[] }>();
  for (const payslip of payslips) {
    const paid = priorFixedGrantsOf(payslip, service);
    for (const grant of paid.length > 0 ? paid : unpaidMonthsOf(payslip, service)) {
      const entry = months.get(grant.month) ?? { payslips: [], grants: [] };
      entry.grants.push(grant);
      if (!entry.payslips.includes(payslip.payrollNumber)) entry.payslips.push(payslip.payrollNumber);
      months.set(grant.month, entry);
    }
  }
  return [...months.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([month, entry]) => {
    const calendar = daysOfMonth(month);
    const paid = entry.grants.reduce((sum, grant) => sum.add(grant.amount ?? 0), fin(0));
    const owed = salaryOfDays(terms, [...countedDays(calendar, entry.grants, calendar[0], calendar[calendar.length - 1])], calendar.length);
    const difference = paid.subtract(owed);
    return difference.abs().greaterThan(1) ? [{ month, payslips: entry.payslips, difference: difference.toString() }] : [];
  });
}

/**
 * The months in which a day two payslips cover was paid by both, so that together they pay more fixed salary than the days
 * earn. Since v12 a payslip records only its new days, so a shared day paid once is not named here.
 */
export function overpaidSharedMonths(
  terms: SalaryTerm[],
  payslips: Array<PayrollFixedSalarySource & { payrollNumber: string }>,
  service: ServiceBounds,
): SalaryMonthDifference[] {
  const paidTwice = (month: string): boolean => {
    const grants = payslips.flatMap(payslip => issuedGrantsOf(payslip, service)).filter(grant => grant.month === month);
    const calendar = daysOfMonth(month);
    const paidDays = payslips.reduce((sum, payslip) => sum + paidDaysOf(payslip, month), 0);
    return paidDays > countedDays(calendar, grants, calendar[0], calendar[calendar.length - 1]).size;
  };
  return salaryMonthDifferences(terms, payslips, service).filter(({ month, difference }) => fin(difference).isPositive() && paidTwice(month));
}

/** How many days of a month a payslip paid; an older one kept its days also when it paid nothing for them, or no breakdown at all */
function paidDaysOf(payslip: PayrollFixedSalarySource, month: string): number {
  const months = Array.isArray(payslip.fixedSalaryMonths) ? payslip.fixedSalaryMonths : [];
  if (months.length > 0) return months.filter(share => share.month === month && fin(share.amount).isPositive()).reduce((sum, share) => sum + (Number(share.days) || 0), 0);
  const starts = isoToJalaliDate(payslip.startDate ?? '').slice(0, 7) === month;
  return starts && fin(payslip.totalFixedAmount ?? 0).isPositive() ? jalaliMonthDays(month) : 0;
}

/** The months of a payslip issued while its days had no fixed salary, each with nothing paid */
function unpaidMonthsOf(payslip: PayrollFixedSalarySource, service: ServiceBounds): PriorFixedGrant[] {
  const start = toStorageDate(payslip.startDate ?? '') || '';
  const end = toStorageDate(payslip.endDate ?? '') || '';
  const from = service.startIso && service.startIso > start ? service.startIso : start;
  const to = service.endIso && service.endIso < end ? service.endIso : end;
  return jalaliMonthsInPeriod(from, to).map(part => ({ month: part.month, from: part.from, to: part.to, amount: 0 }));
}

/**
 * یادداشت فیش: تفکیک ماهانه حقوق ثابت، فقط وقتی سهم ماهی با حقوق کامل یک ماه برابر نیست (ماه ناقص، تغییر حقوق در میان ماه یا
 * فیش پیشین همان ماه)
 */
export function describeFixedSalaryShares(months: FixedSalaryMonthShare[], terms: SalaryTerm[]): string {
  const fa = (n: DecimalValue) => fin(n).toNumber().toLocaleString('fa-IR');
  const salariesIn = (m: FixedSalaryMonthShare) => (m.from && m.to ? salaryTermsBetween(terms, m.from, m.to) : []);
  if (months.every(m => m.days === m.monthDays && !m.difference && salariesIn(m).length === 1)) return '';
  const describe = (m: FixedSalaryMonthShare): string => {
    if (m.days === 0) return `${m.month} — روزهایش در فیش پیشین آمده است${fin(m.amount).isZero() ? '' : `؛ ${FIXED_SALARY_REMAINDER_LABEL}: ${fa(m.amount)} ریال`}`;
    const changes = salariesIn(m).slice(1).map(term => ` (حقوق ماهانه از ${isoToJalaliDate(term.effectiveFrom)}: ${fa(fixedSalaryOf(term))} ریال)`).join('');
    const difference = m.difference ? `، با تفاوت فیش‌های پیشین همین ماه (${fa(m.difference)} ریال)` : '';
    return `${m.month} — ${fa(m.days)} از ${fa(m.monthDays)} روز: ${fa(m.amount)} ریال${changes}${difference}`;
  };
  return `حقوق ثابت به تفکیک ماه شمسی: ${months.map(describe).join('؛ ')}`;
}
