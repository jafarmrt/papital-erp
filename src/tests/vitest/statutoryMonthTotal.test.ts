import { describe, expect, it } from 'vitest';
import { overpaidSharedMonths } from '../../lib/payroll/fixedSalaryProration';
import { salaryTermsOf } from '../../lib/payroll/salaryTerms';
import { decidedStatutoryParts, statutoryMonthDifferences, suggestStatutoryDeductions, type StatutoryPayslip, type StatutoryRates } from '../../lib/payroll/statutoryDeductions';

// full review fixes, package 2: insurance and tax of a Jalali month are calculated once, on the total of its payslips
const M = 1_000_000;
const RATES: StatutoryRates = {
  jalaliYear: 1405, employeeInsurancePercent: '7', employerInsurancePercent: '23', insuranceWageCap: '1163788500', deductInsuranceFromTax: true,
  taxBrackets: [{ from: '0', to: '400000000', rate: '0' }, { from: '400000000', to: '800000000', rate: '10' }, { from: '800000000', to: null, rate: '15' }],
};
const BOTH = { insurance: true, tax: true };
/** Mehr 1405 has 30 days */
const MEHR = { startIso: '2026-09-23', endIso: '2026-10-22' };
const FIRST_HALF = { startIso: '2026-09-23', endIso: '2026-10-07' };
const SECOND_HALF = { startIso: '2026-10-08', endIso: '2026-10-22' };
const SHAHRIVAR = { startIso: '2026-08-23', endIso: '2026-09-22' };
const KEYS = ['employeeInsurance', 'employerInsurance', 'incomeTax'] as const;

type Period = { startIso: string; endIso: string };
const suggest = (gross: number, period: Period, month: StatutoryPayslip[] = [], payrollId?: number, coverage = BOTH) =>
  suggestStatutoryDeductions({ gross: gross * M, ...period, rates: RATES, coverage, month, payrollId });
/** A payslip issued with its suggestion */
function issued(id: number, gross: number, period: Period, month: StatutoryPayslip[] = []): StatutoryPayslip {
  const { employeeInsurance, employerInsurance, incomeTax } = suggest(gross, period, month);
  return { id, payrollNumber: `PAY-${id}`, ...period, gross: String(gross * M), employeeInsurance, employerInsurance, incomeTax, decided: false, calculated: [...KEYS] };
}
const amounts = (...payslips: Array<Pick<StatutoryPayslip, (typeof KEYS)[number]>>) => KEYS.map(key => payslips.reduce((sum, p) => sum + Number(p[key]), 0));

describe('insurance and tax on the total of the month', () => {
  it('gives the payslips of a month the insurance and tax of their total, whatever the split and the order', () => {
    const whole = amounts(suggest(900, MEHR));
    expect(whole).toEqual([63 * M, 207 * M, 45_550_000]);
    for (const [one, two] of [[600, 300], [300, 600], [899, 1]]) {
      const a = issued(1, one, MEHR);
      expect(amounts(a, issued(2, two, MEHR, [a]))).toEqual(whole);
    }
    const a = issued(1, 400, MEHR);
    expect(a.incomeTax).toBe('0');
    expect(suggest(400, MEHR, [a]).incomeTax).toBe('34400000');
    const b = issued(2, 400, MEHR, [a]);
    expect(amounts(a, b, issued(3, 100, MEHR, [a, b]))).toEqual(whole);
  });

  it('gives a payslip of two months, and one of its last month, two months of cap and brackets', () => {
    const both = issued(3, 1_200, { startIso: SHAHRIVAR.startIso, endIso: MEHR.endIso });
    expect(amounts(both)).toEqual(amounts(suggest(600, SHAHRIVAR), suggest(600, MEHR)));
    expect(suggest(600, MEHR, [both])).toMatchObject({ monthFraction: '2', incomeTax: String(2 * 45_550_000 - 2 * 15_800_000) });
  });

  it('uses the wage cap of the month once', () => {
    const a = issued(1, 1_100, MEHR);
    expect(a.employeeInsurance).toBe('77000000');
    expect(Number(a.employeeInsurance) + Number(suggest(500, MEHR, [a]).employeeInsurance)).toBe(81_465_195);
  });

  it('counts the days the payslips cover together, a shared day once', () => {
    const half = issued(1, 450, FIRST_HALF);
    expect(half.incomeTax).toBe(String(200 * M * 0.1 + (450 * 0.93 - 400) * M * 0.15));
    expect(amounts(half, suggest(450, SECOND_HALF, [half]))).toEqual(amounts(suggest(900, MEHR)));
    const whole = issued(2, 450, MEHR);
    expect(amounts(whole, suggest(450, FIRST_HALF, [whole]))).toEqual(amounts(suggest(900, MEHR)));
    expect(suggest(450, FIRST_HALF, [whole]).monthFraction).toBe('1');
  });

  it('keeps an edited payslip out of the total it is compared with', () => {
    const a = issued(1, 600, MEHR);
    const b = issued(2, 300, MEHR, [a]);
    expect(amounts(suggest(600, MEHR, [a, b], 1))).toEqual(amounts(a));
    expect(suggest(600, MEHR, [a, b], 1).counted?.payslips).toEqual(['PAY-2']);
    // with 100M more, the edited payslip carries the difference of the total
    expect(amounts(suggest(700, MEHR, [a, b], 1), b)).toEqual(amounts(suggest(1_000, MEHR)));
    expect(suggest(300, MEHR, [issued(1, 300, MEHR)], 1).counted).toBeNull();
  });

  it('never goes below zero and tells what the others took beyond the month', () => {
    const half = issued(1, 450, FIRST_HALF);
    const next = suggest(10, SECOND_HALF, [half]);
    expect([next.incomeTax, next.excess.incomeTax, next.employeeInsurance, next.excess.employeeInsurance]).toEqual(['0', '19995000', '700000', '0']);
    expect(suggest(300, MEHR, [issued(1, 600, MEHR)]).excess).toEqual({ employeeInsurance: '0', employerInsurance: '0', incomeTax: '0' });
  });

  it('tells how much of the amounts belongs to payslips that took less than their part', () => {
    const none = { employeeInsurance: '0', employerInsurance: '0', incomeTax: '0' };
    // issued before the personnel was covered: the next payslip takes the whole month and says so
    const uncovered = { ...issued(1, 600, MEHR), ...none, calculated: [] };
    const next = suggest(300, MEHR, [uncovered]);
    expect([amounts(next), next.shortfall]).toEqual([amounts(suggest(900, MEHR)), { employeeInsurance: '42000000', employerInsurance: '138000000', incomeTax: '15800000' }]);
    const [a, alone] = [issued(1, 600, MEHR), issued(2, 600, MEHR)];
    expect(suggest(50, MEHR, [a, alone]).shortfall).toEqual({ ...none, incomeTax: String(Number(suggest(1_200, MEHR).incomeTax) - 2 * 15_800_000) });
    // payslips on the total of the month leave nothing, at the wage cap and for an edited earlier payslip too
    const big = issued(1, 1_100, MEHR);
    const capped = issued(2, 500, MEHR, [big]);
    for (const suggestion of [suggest(1_100, MEHR, [big, capped], 1), suggest(500, MEHR, [big, capped], 2), suggest(100, MEHR, [big, capped]), suggest(300, MEHR, [a])]) expect(suggestion.shortfall).toEqual(none);
  });

  it('names the payslips changed with a reason', () => {
    const letter = { ...issued(1, 900, MEHR), decided: true };
    expect(suggest(100, MEHR, [letter, issued(2, 50, MEHR, [letter])]).counted).toMatchObject({ payslips: ['PAY-1', 'PAY-2'], decided: ['PAY-1'] });
  });

  it('gives nothing for a part the personnel is not covered for', () => {
    const a = issued(1, 600, MEHR);
    const taxOnly = suggest(300, MEHR, [a], undefined, { insurance: false, tax: true });
    expect([taxOnly.employeeInsurance, taxOnly.employerInsurance, taxOnly.excess.employeeInsurance]).toEqual(['0', '0', '0']);
    expect(suggest(300, MEHR, [a], undefined, { insurance: false, tax: false })).toMatchObject({ incomeTax: '0', excess: { incomeTax: '0' } });
  });
});

describe('the months whose payslips do not agree with their total', () => {
  const ratesOfYear = (year: number) => (year === 1405 ? RATES : null);
  const gaps = (payslips: StatutoryPayslip[], coverage = BOTH) => statutoryMonthDifferences(payslips, ratesOfYear, coverage);
  const zero = { employeeInsurance: '0', employerInsurance: '0', incomeTax: '0' };

  it('accepts payslips issued on the total and payslips of consecutive pay periods', () => {
    const a = issued(1, 600, MEHR);
    const b = issued(2, 300, MEHR, [a]);
    expect(gaps([issued(3, 900, SHAHRIVAR), a, b])).toEqual([]);
    // pay periods from the 26th to the 25th share days of a month but end in different ones
    expect(gaps([issued(4, 1_500, { startIso: '2026-08-17', endIso: '2026-09-16' }), issued(5, 600, { startIso: '2026-09-17', endIso: '2026-10-17' }), issued(6, 900, { startIso: '2026-10-18', endIso: '2026-11-16' })])).toEqual([]);
  });

  it('names two payslips each calculated alone, and one left after the other was voided', () => {
    const [a, b] = [issued(1, 600, MEHR), issued(2, 300, MEHR)];
    expect(gaps([a, b])).toEqual([{ month: '1405/07', payslips: ['PAY-1', 'PAY-2'], decided: [], difference: { ...zero, incomeTax: '-29750000' } }]);
    expect(gaps([issued(2, 300, MEHR, [a])])).toEqual([{ month: '1405/07', payslips: ['PAY-2'], decided: [], difference: { ...zero, incomeTax: '29750000' } }]);
  });

  it('lists a tax no payslip took once the total of the month has one, when the tax was calculated', () => {
    // 200M over Shahrivar and Mehr gave 600M of Mehr a tax of 0; the first payslip was voided
    const long = issued(1, 200, { startIso: SHAHRIVAR.startIso, endIso: MEHR.endIso });
    const left = issued(2, 600, MEHR, [long]);
    expect([long.incomeTax, left.incomeTax]).toEqual(['0', '0']);
    expect(gaps([left])).toEqual([{ month: '1405/07', payslips: ['PAY-2'], decided: [], difference: { ...zero, incomeTax: '-15800000' } }]);
    expect(gaps([{ ...left, decided: true }])[0].decided).toEqual(['PAY-2']);
  });

  it('leaves out what no payslip of the month took and a year without rates', () => {
    const [a, b] = [issued(1, 600, MEHR), issued(2, 300, MEHR)];
    const uncovered = { ...zero, calculated: [] };
    expect(gaps([{ ...a, ...uncovered }, { ...b, ...uncovered }])).toEqual([]);
    // covered for tax first and for insurance later: the tax is compared without the insurance
    const taxOnly = suggestStatutoryDeductions({ gross: 600 * M, ...MEHR, rates: RATES, coverage: { insurance: false, tax: true } });
    expect(gaps([{ ...a, ...zero, incomeTax: taxOnly.incomeTax, calculated: ['incomeTax'] }])).toEqual([]);
    const later = { startIso: '2027-04-21', endIso: '2027-05-21' };
    expect(gaps([{ ...a, ...later }, { ...b, ...later }])).toEqual([]);
  });
});

describe('the parts of a payslip somebody changed', () => {
  const calculated = { employeeInsurance: '4465195', employerInsurance: '14671355', incomeTax: null };
  const amounts = { employeeInsurance: '4465195.4', employerInsurance: '14671355', incomeTax: '0' };

  it('names only the parts that differ from their calculation, by a rial or more', () => {
    expect(decidedStatutoryParts({ amounts, reason: 'letter', calculated })).toEqual([]);
    expect(decidedStatutoryParts({ amounts: { ...amounts, employeeInsurance: '4465196.2' }, reason: 'letter', calculated })).toEqual(['employeeInsurance']);
    // typed while nothing was calculated for it
    expect(decidedStatutoryParts({ amounts: { ...amounts, incomeTax: '500' }, reason: 'letter', calculated })).toEqual(['incomeTax']);
    expect(decidedStatutoryParts({ amounts: { ...amounts, incomeTax: '500' }, reason: ' ', calculated })).toEqual([]);
  });

  it('names all three for a payslip changed before the calculation was kept', () => {
    expect(decidedStatutoryParts({ amounts, reason: 'letter', calculated: null })).toEqual([...KEYS]);
  });
});

describe('the months whose payslips pay a shared day twice', () => {
  const terms = salaryTermsOf({ salaryType: 'mixed', monthlySalary: 300 * M });
  const service = { startIso: null, endIso: null };
  const payslip = (payrollNumber: string, from: string, to: string, days: number, amount: number) => ({
    payrollNumber, startDate: from, endDate: to, totalFixedAmount: amount * M, fixedSalaryMonths: [{ month: '1405/07', days, monthDays: 30, amount: String(amount * M), from, to }],
  });
  const first = payslip('PAY-1', '2026-09-23', '2026-10-07', 15, 150);

  it('names them with what they pay beyond the days', () => {
    expect(overpaidSharedMonths(terms, [first, payslip('PAY-2', '2026-09-28', '2026-10-22', 25, 250)], service))
      .toEqual([{ month: '1405/07', payslips: ['PAY-1', 'PAY-2'], difference: String(100 * M) }]);
  });

  it('counts a payslip without a monthly breakdown as the whole month it starts in', () => {
    const whole = { payrollNumber: 'PAY-1', startDate: '2026-09-23', endDate: '2026-10-22', totalFixedAmount: 300 * M, fixedSalaryMonths: [] };
    expect(overpaidSharedMonths(terms, [whole, payslip('PAY-2', '2026-09-28', '2026-10-22', 25, 250)], service)[0].difference).toBe(String(250 * M));
    // an older version kept the days of a payslip whose fixed salary was already paid
    const lower = salaryTermsOf({ salaryType: 'mixed', monthlySalary: 270 * M });
    expect(overpaidSharedMonths(lower, [whole, payslip('PAY-2', '2026-09-28', '2026-10-22', 25, 0)], service)).toEqual([]);
  });

  it('leaves out shared days paid once (also after the salary was corrected), and payslips without a shared day', () => {
    const lower = salaryTermsOf({ salaryType: 'mixed', monthlySalary: 270 * M });
    expect(overpaidSharedMonths(lower, [first, payslip('PAY-2', '2026-09-28', '2026-10-22', 15, 150)], service)).toEqual([]);
    expect(overpaidSharedMonths(terms, [first, payslip('PAY-2', '2026-09-28', '2026-10-22', 15, 150)], service)).toEqual([]);
    expect(overpaidSharedMonths(terms, [first, payslip('PAY-2', '2026-10-08', '2026-10-22', 15, 200)], service)).toEqual([]);
  });
});
