import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { daysOfMonth, jalaliMonthsInPeriod } from './fixedSalaryProration.js';

/**
 * v10.0.210 (TD-1087، OBS-R2-49، طرح حقوق §۳.۳، تصمیم‌های ت۴ تا ت۶ الف): کسورات قانونی فیش حقوق (بیمه سهم کارگر، بیمه سهم
 * کارفرما و مالیات حقوق) از نرخ‌های هر سال جلالی که حسابدار وارد می‌کند. کد هیچ نرخ پیش‌فرضی ندارد؛ سال بی نرخ یعنی فیش
 * کسورات قانونی را حساب نمی‌کند. مبلغ پیشنهادی را سرور حساب می‌کند و فرم صدور فیش نشان می‌دهد؛ مبلغ دیگری فقط با شرح
 * پذیرفته می‌شود. این فایل بی‌وابستگی به پایگاه‌داده است و سرور، فرم نرخ‌ها و فرم فیش هر دو از آن می‌خوانند.
 *
 * قاعده‌ها (ماهانه؛ دوره بیش یا کم از یک ماه به نسبت روزهای هر ماه جلالی، `coveredMonthFraction`؛ v12: روی جمع فیش‌هایی که
 * پایان دوره‌شان در یک ماه جلالی است، همان ماهی که «فهرست بیمه و مالیات» آنها را می‌آورد، پس معافیت و سقف ماه یک بار به کار می‌رود):
 *   ناخالص = جمع ناخالص این فیش‌ها؛ کسر ماه = روزهایی که با هم پوشش می‌دهند (روز مشترک یک بار) ÷ روزهای ماه
 *   پایه بیمه = کمینه(ناخالص، سقف ماهانه × کسر ماه)؛ سقف صفر یعنی بی سقف
 *   بیمه سهم کارگر = گرد(پایه بیمه × درصد کارگر ÷ ۱۰۰)، بیمه سهم کارفرما همین با درصد کارفرما (به ریال)
 *   پایه مالیات = ناخالص − (بیمه سهم کارگر اگر گزینه «از پایه مالیات کم شود» روشن باشد)
 *   مالیات = گرد(جمع هر پله: نرخ × (کمینه(پایه، تا × کسر ماه) − از × کسر ماه) برای بخش مثبت)
 *   v12: پورسانت فروش اگر در تنظیم همان سال مشمول بیمه (یا مالیات) نباشد، از ناخالصِ پایه بیمه (یا مالیات) کنار می‌رود
 *   مبلغ هر فیش = مبلغ جمع − آنچه فیش‌های دیگر همان ماه گرفته‌اند (کف ۰)
 */

export interface TaxBracket {
  /** آغاز پله ماهانه (ریال) */
  from: string;
  /** پایان پله ماهانه (ریال)؛ تهی یعنی بی‌پایان (فقط پله آخر) */
  to: string | null;
  /** نرخ پله به درصد */
  rate: string;
}

export interface StatutoryRates {
  jalaliYear: number;
  employeeInsurancePercent: DecimalValue;
  employerInsurancePercent: DecimalValue;
  /** سقف ماهانه دستمزد مشمول بیمه (ریال)؛ صفر یعنی بی سقف */
  insuranceWageCap: DecimalValue;
  taxBrackets: TaxBracket[];
  /** سهم بیمه کارگر از پایه مالیات کم شود */
  deductInsuranceFromTax: boolean;
  /** v12 evaluation: whether «پورسانت فروش» counts for insurance, and for tax; left out = it does */
  commissionInsured?: boolean;
  commissionTaxed?: boolean;
}

export interface StatutoryCoverage {
  /** «مشمول بیمه» در پرونده پرسنل */
  insurance: boolean;
  /** «مشمول مالیات حقوق» در پرونده پرسنل */
  tax: boolean;
}

export interface StatutoryAmounts {
  employeeInsurance: string;
  employerInsurance: string;
  incomeTax: string;
}

const STATUTORY_KEYS = ['employeeInsurance', 'employerInsurance', 'incomeTax'] as const;
export type StatutoryKey = (typeof STATUTORY_KEYS)[number];

/** What the calculation gave each part of a payslip; null = that part was not calculated (not covered, or a year without rates) */
export type StatutoryCalculated = Record<StatutoryKey, string | null>;

/** Less than a rial apart is a typed fraction, not a difference */
const differs = (a: DecimalValue, b: DecimalValue): boolean => fin(a).subtract(b).abs().greaterThanOrEqual(1);

type PartAmounts = Partial<Record<StatutoryKey, DecimalValue | null>>;

/** The parts whose amount is another one than calculated (a part that was not calculated: than 0) */
export const changedStatutoryParts = (amounts: PartAmounts, calculated: PartAmounts): StatutoryKey[] =>
  STATUTORY_KEYS.filter(key => differs(amounts[key] ?? 0, calculated[key] ?? 0));

/**
 * The parts of a stored payslip that somebody changed with a reason. The other parts were calculated, so a draft edit
 * calculates them again. A payslip from before the calculated amounts were kept (`calculated` null) does not say which part
 * was changed: all three.
 */
export function decidedStatutoryParts({ amounts, reason, calculated }: {
  amounts: PartAmounts; reason: string | null | undefined; calculated: StatutoryCalculated | null | undefined;
}): StatutoryKey[] {
  if (!(reason ?? '').trim()) return [];
  return calculated ? changedStatutoryParts(amounts, calculated) : [...STATUTORY_KEYS];
}

/**
 * A live payslip of the personnel whose period ends in the month. Its amounts are what it takes off the total of the month:
 * the ones it holds or, for a part somebody changed with a reason, the one the calculation gave it, so that no other payslip
 * makes up for the change.
 */
export interface StatutoryPayslip extends StatutoryAmounts {
  id: number;
  payrollNumber: string;
  startIso: string;
  endIso: string;
  gross: DecimalValue;
  /** the part of the gross that is a sales commission */
  commission?: DecimalValue;
  /** a part of it counts with the calculated amount in place of the one it holds */
  decided: boolean;
  /** the parts that were calculated at its issue or last edit, a calculated 0 included */
  calculated: StatutoryKey[];
}

/** The other payslips of the month and the sum of what they take off its total */
export interface StatutoryCounted extends StatutoryAmounts {
  payslips: string[];
  /** those of them that count with a calculated amount, since the one they hold was changed with a reason */
  decided: string[];
  gross: string;
}

export interface StatutorySuggestion extends StatutoryAmounts {
  /** the bases and the month fraction of the total: this payslip and the counted ones together */
  insuranceBase: string;
  taxBase: string;
  monthFraction: string;
  /** null when no other payslip of the personnel ends in the month */
  counted: StatutoryCounted | null;
  /** taken by the other payslips beyond the total of the month (this payslip then takes 0) */
  excess: StatutoryAmounts;
  /** the part of this payslip's amounts that the other payslips should have taken (issued before coverage or the rates) */
  shortfall: StatutoryAmounts;
}

export const STATUTORY_OVERRIDE_REASON_MAX = 500;
export const STATUTORY_PERCENT_MAX = 100;

/** سال جلالی دوره فیش: سال تاریخ پایان دوره (`YYYY-MM-DD`) */
export function payrollStatutoryYear(endIso: string): number | null {
  const jalali = isoToJalaliDate(endIso);
  const year = Number(String(jalali).slice(0, 4));
  return Number.isInteger(year) && year > 1300 ? year : null;
}

type Period = Pick<StatutoryPayslip, 'startIso' | 'endIso'>;

/** چند ماه جلالی را این دوره‌ها با هم پوشش می‌دهند: جمع (روزهای یکتای پوشش‌داده‌شده هر ماه ÷ روزهای آن ماه) */
export function coveredMonthFraction(periods: Period[]): FinancialDecimal {
  const months = new Map<string, Array<{ from: string; to: string }>>();
  for (const { startIso, endIso } of periods) {
    for (const part of jalaliMonthsInPeriod(startIso, endIso)) months.set(part.month, [...(months.get(part.month) ?? []), part]);
  }
  let fraction = fin(0);
  for (const [month, parts] of months) {
    const calendar = daysOfMonth(month);
    const covered = calendar.filter(day => parts.some(part => part.from <= day && day <= part.to));
    fraction = fraction.add(fin(covered.length).divide(calendar.length, 10));
  }
  return fraction;
}

const ZERO_AMOUNTS: StatutoryAmounts = { employeeInsurance: '0', employerInsurance: '0', incomeTax: '0' };

/** مالیات پله‌ای پایه با پله‌های ماهانه ضرب در کسر ماه (پیش از گرد کردن) */
function bracketTax(base: FinancialDecimal, brackets: TaxBracket[], fraction: FinancialDecimal): FinancialDecimal {
  let tax = fin(0);
  for (const b of brackets) {
    const from = fin(b.from).multiply(fraction);
    const to = b.to === null || String(b.to).trim() === '' ? null : fin(b.to).multiply(fraction);
    const top = to === null || base.lessThan(to) ? base : to;
    if (top.greaterThan(from)) tax = tax.add(top.subtract(from).multiply(fin(b.rate)).divide(100, 10));
  }
  return tax;
}

type KeyAmounts = Record<StatutoryKey, FinancialDecimal>;

const byKey = (of: (key: StatutoryKey) => FinancialDecimal): KeyAmounts =>
  ({ employeeInsurance: of('employeeInsurance'), employerInsurance: of('employerInsurance'), incomeTax: of('incomeTax') });
const positive = (value: FinancialDecimal): FinancialDecimal => (value.isPositive() ? value : fin(0));
const textOf = (amounts: KeyAmounts): StatutoryAmounts => ({
  employeeInsurance: amounts.employeeInsurance.round(0).toString(),
  employerInsurance: amounts.employerInsurance.round(0).toString(),
  incomeTax: amounts.incomeTax.round(0).toString(),
});

const heldBy = (payslips: StatutoryPayslip[]): KeyAmounts => byKey(key => payslips.reduce((sum, payslip) => sum.add(fin(payslip[key])), fin(0)));
export const isCovered = (coverage: StatutoryCoverage, key: StatutoryKey): boolean => (key === 'incomeTax' ? coverage.tax : coverage.insurance);
const beyondRial = (value: FinancialDecimal): FinancialDecimal => (value.greaterThanOrEqual(1) ? value : fin(0));

/** The insurance and tax of some payslips on their total */
function totalOf(payslips: Array<Period & { gross: DecimalValue; commission?: DecimalValue }>, rates: StatutoryRates, coverage: StatutoryCoverage) {
  const fraction = coveredMonthFraction(payslips);
  const gross = payslips.reduce((sum, payslip) => sum.add(positive(fin(payslip.gross))), fin(0));
  const commission = payslips.reduce((sum, payslip) => sum.add(fin(payslip.commission ?? 0)), fin(0));
  const insured = rates.commissionInsured === false ? positive(gross.subtract(commission)) : gross;
  const taxed = rates.commissionTaxed === false ? positive(gross.subtract(commission)) : gross;
  const cap = fin(rates.insuranceWageCap ?? 0);
  const capped = cap.isPositive() ? cap.multiply(fraction) : null;
  const insuranceBase = coverage.insurance ? (capped && insured.greaterThan(capped) ? capped : insured) : fin(0);
  const employeeInsurance = insuranceBase.multiply(fin(rates.employeeInsurancePercent)).divide(100, 10).round(0);
  const employerInsurance = insuranceBase.multiply(fin(rates.employerInsurancePercent)).divide(100, 10).round(0);
  const taxBase = coverage.tax ? positive(taxed.subtract(rates.deductInsuranceFromTax ? employeeInsurance : 0)) : fin(0);
  const incomeTax = coverage.tax ? bracketTax(taxBase, rates.taxBrackets, fraction).round(0) : fin(0);
  return { fraction, gross, insuranceBase, taxBase, amounts: { employeeInsurance, employerInsurance, incomeTax } };
}

/**
 * کسورات قانونی پیشنهادی فیشی با ناخالص `gross` در دوره [startIso, endIso]. پرسنلی که مشمول بیمه یا مالیات نیست برای همان
 * بخش صفر می‌گیرد؛ بی نرخ (`rates` تهی) همه صفرند.
 * v12: `month` holds the live payslips of the personnel whose period ends in the same Jalali month; `payrollId` is the
 * payslip itself when it is one of them (a draft edit).
 */
export function suggestStatutoryDeductions(input: {
  gross: DecimalValue;
  commission?: DecimalValue;
  startIso: string;
  endIso: string;
  rates: StatutoryRates | null;
  coverage: StatutoryCoverage;
  month?: StatutoryPayslip[];
  payrollId?: number;
}): StatutorySuggestion {
  const { rates, coverage } = input;
  if (!rates) {
    const monthFraction = coveredMonthFraction([input]).round(6).toString();
    return { ...ZERO_AMOUNTS, insuranceBase: '0', taxBase: '0', monthFraction, counted: null, excess: ZERO_AMOUNTS, shortfall: ZERO_AMOUNTS };
  }
  const others = (input.month ?? []).filter(payslip => payslip.id !== input.payrollId);
  const held = heldBy(others);
  const total = totalOf([...others, input], rates, coverage);
  const left = byKey(key => (isCovered(coverage, key) ? total.amounts[key].subtract(held[key]) : fin(0)));
  const alone = totalOf([input], rates, coverage).amounts;
  const ofOthers = totalOf(others, rates, coverage).amounts;
  const shortfall = byKey(key => {
    const [missing, extra] = [ofOthers[key].subtract(held[key]), left[key].subtract(alone[key])];
    return beyondRial(missing.lessThan(extra) ? missing : extra);
  });
  return {
    ...textOf(byKey(key => positive(left[key]))),
    insuranceBase: total.insuranceBase.round(0).toString(),
    taxBase: total.taxBase.round(0).toString(),
    monthFraction: total.fraction.round(6).toString(),
    counted: others.length === 0 ? null : {
      payslips: others.map(payslip => payslip.payrollNumber),
      decided: others.filter(payslip => payslip.decided).map(payslip => payslip.payrollNumber),
      gross: others.reduce((sum, payslip) => sum.add(fin(payslip.gross)), fin(0)).round(0).toString(),
      ...textOf(held),
    },
    excess: textOf(byKey(key => beyondRial(fin(0).subtract(left[key])))),
    shortfall: textOf(shortfall),
  };
}

export interface StatutoryMonthDifference {
  /** Jalali month `YYYY/MM` of the period ends */
  month: string;
  payslips: string[];
  /** those that count with a calculated amount, as in `StatutoryCounted` */
  decided: string[];
  /** what the payslips of the month take minus the calculation on their total (negative = less was taken) */
  difference: StatutoryAmounts;
}

/**
 * The months whose live payslips together take another insurance or tax than the calculation on their total. Insurance, or
 * tax, that no payslip of the month took and none was calculated for is left out: the personnel may have been covered only later.
 */
export function statutoryMonthDifferences(
  payslips: StatutoryPayslip[],
  ratesOfYear: (jalaliYear: number) => StatutoryRates | null,
  coverage: StatutoryCoverage,
): StatutoryMonthDifference[] {
  const months = new Map<string, StatutoryPayslip[]>();
  for (const payslip of payslips) {
    const month = isoToJalaliDate(payslip.endIso).slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), payslip]);
  }
  return [...months.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([month, own]) => {
    const rates = ratesOfYear(Number(month.slice(0, 4)));
    if (!rates) return [];
    const held = heldBy(own);
    const taken = (key: StatutoryKey) => held[key].isPositive() || own.some(payslip => payslip.calculated.includes(key));
    const covered = {
      insurance: coverage.insurance && (taken('employeeInsurance') || taken('employerInsurance')),
      tax: coverage.tax && taken('incomeTax'),
    };
    const total = totalOf(own, rates, covered).amounts;
    const difference = byKey(key => {
      const value = isCovered(covered, key) ? held[key].subtract(total[key]) : fin(0);
      return value.abs().greaterThanOrEqual(1) ? value : fin(0);
    });
    if (STATUTORY_KEYS.every(key => difference[key].isZero())) return [];
    const numbers = (payslips: StatutoryPayslip[]) => payslips.map(payslip => payslip.payrollNumber);
    return [{ month, payslips: numbers(own), decided: numbers(own.filter(payslip => payslip.decided)), difference: textOf(difference) }];
  });
}

/** مبلغ واردشده با مبلغ پیشنهادی فرق دارد؟ (هر سه کادر؛ اختلاف کمتر از یک ریال یکی است) */
export function statutoryOverridden(entered: StatutoryAmounts, suggested: StatutoryAmounts): boolean {
  return changedStatutoryParts(entered, suggested).length > 0;
}

/** خطای فارسی نرخ‌های یک سال، یا تهی (مشترک فرم نرخ‌ها و سرور) */
export function statutoryRatesError(rates: StatutoryRates): string | null {
  if (!Number.isInteger(rates.jalaliYear) || rates.jalaliYear < 1390 || rates.jalaliYear > 1500) return 'سال جلالی نرخ‌ها معتبر نیست.';
  const percent = (v: DecimalValue) => { const d = fin(v); return !d.isNegative() && d.lessThanOrEqual(STATUTORY_PERCENT_MAX); };
  if (!percent(rates.employeeInsurancePercent)) return 'درصد بیمه سهم کارگر باید از ۰ تا ۱۰۰ باشد.';
  if (!percent(rates.employerInsurancePercent)) return 'درصد بیمه سهم کارفرما باید از ۰ تا ۱۰۰ باشد.';
  if (fin(rates.insuranceWageCap ?? 0).isNegative()) return 'سقف دستمزد مشمول بیمه نمی‌تواند منفی باشد.';
  let previousTo: FinancialDecimal | null = fin(0);
  for (const [i, b] of rates.taxBrackets.entries()) {
    const n = i + 1;
    const last = i === rates.taxBrackets.length - 1;
    if (!percent(b.rate)) return `نرخ پله ${n} مالیات باید از ۰ تا ۱۰۰ باشد.`;
    if (previousTo === null || !fin(b.from).equals(previousTo)) return `پله ${n} مالیات باید از پایان پله پیش از خود (یا صفر) آغاز شود.`;
    const open = b.to === null || String(b.to).trim() === '';
    if (open && !last) return `فقط پله آخر مالیات می‌تواند بی‌پایان باشد.`;
    if (!open && !fin(b.to).greaterThan(fin(b.from))) return `پایان پله ${n} مالیات باید از آغازش بیشتر باشد.`;
    previousTo = open ? null : fin(b.to);
  }
  return null;
}
