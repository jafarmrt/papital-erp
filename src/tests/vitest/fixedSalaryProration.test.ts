import { describe, expect, it } from 'vitest';
import {
  computeFixedSalaryShares, describeFixedSalaryShares, jalaliMonthDays, jalaliMonthsInPeriod, priorFixedGrantsOf, salaryMonthDifferences,
  type FixedSalaryMonthShare, type PayrollFixedSalarySource,
} from '../../lib/payroll/fixedSalaryProration';
import { payslipFixedSalaryRows } from '../../lib/payroll/payslipFixedSalaryRows';
import type { SalaryTerm } from '../../lib/payroll/salaryTerms';

// v8.0.30 (TD-284، تصمیم مالک محصول — گزینه ب): حقوق ثابت برای هر ماه شمسیِ بازه، ماه ناقص به نسبت روزها
const SALARY = 10_000_000;
const OPEN = { startIso: null, endIso: null };
const term = (effectiveFrom: string, monthlySalary: number, salaryType = 'monthly_fixed'): SalaryTerm => ({ effectiveFrom, salaryType, monthlySalary });
const ONE = [term('', SALARY)];
const S300 = [term('', 300_000_000)];

/** The payslips of one personnel in the order they are issued: each takes what the earlier ones left */
function issueInTurn(terms: SalaryTerm[], periods: Array<[string, string]>, earlier: PayrollFixedSalarySource[] = []) {
  const issued = [...earlier];
  return periods.map(([startDate, endDate]) => {
    const shares = computeFixedSalaryShares(terms, startDate, endDate, issued.flatMap(p => priorFixedGrantsOf(p, OPEN)));
    issued.push({ startDate, endDate, totalFixedAmount: shares.total.toString(), fixedSalaryMonths: shares.months });
    return shares;
  });
}
const totals = (shares: Array<{ total: { toNumber(): number } }>) => shares.map(s => s.total.toNumber());

describe('fixed salary proration by Jalali month (TD-284)', () => {
  it('knows Jalali month lengths, Esfand of leap and common years included', () => {
    expect(jalaliMonthDays('1405/01')).toBe(31);
    expect(jalaliMonthDays('1405/07')).toBe(30);
    expect(jalaliMonthDays('1403/12')).toBe(30);
    expect(jalaliMonthDays('1404/12')).toBe(29);
  });

  it('splits a period into the Jalali months it covers', () => {
    // ۱۴۰۵/۰۱/۰۱ تا ۱۴۰۵/۰۲/۱۰
    expect(jalaliMonthsInPeriod('2026-03-21', '2026-04-30')).toEqual([
      { month: '1405/01', from: '2026-03-21', to: '2026-04-20', coveredDays: 31, monthDays: 31 },
      { month: '1405/02', from: '2026-04-21', to: '2026-04-30', coveredDays: 10, monthDays: 31 },
    ]);
    expect(jalaliMonthsInPeriod('2026-04-30', '2026-03-21')).toEqual([]);
  });

  it('grants one month per Jalali month of a two-month period', () => {
    const shares = computeFixedSalaryShares(ONE, '2026-03-21', '2026-05-21', []);
    expect(shares.total.toNumber()).toBe(2 * SALARY);
    expect(shares.months.map(m => m.amount)).toEqual(['10000000', '10000000']);
    expect(describeFixedSalaryShares(shares.months, ONE)).toBe('');
  });

  it('pro-rates half months and the two halves add up to exactly one month', () => {
    // ۱۴۰۵/۰۴/۰۱ تا ۱۴۰۵/۰۴/۱۵ و ۱۴۰۵/۰۴/۱۶ تا ۱۴۰۵/۰۴/۳۱ (ماه ۳۱ روزه)
    expect(totals(issueInTurn(ONE, [['2026-06-22', '2026-07-06'], ['2026-07-07', '2026-07-22']]))).toEqual([4_838_710, 5_161_290]);
  });

  it('counts a payroll issued before the breakdown as the full month of its start date', () => {
    const legacy = priorFixedGrantsOf({ startDate: '2026-06-22', totalFixedAmount: SALARY, fixedSalaryMonths: [] }, OPEN);
    expect(legacy).toEqual([{ month: '1405/04', from: '2026-06-22', to: '2026-07-22', amount: SALARY }]);
    expect(computeFixedSalaryShares(ONE, '2026-07-07', '2026-07-22', legacy).total.toNumber()).toBe(0);
  });
});

describe('a day of the month counts once (v12)', () => {

  it('gives the days two payslips share only once', () => {
    // مهر ۱۴۰۵ (۳۰ روز): ۱ تا ۱۵ و سپس ۱ تا ۲۰ ← روی هم ۲۰ روز
    const [first, second] = issueInTurn(S300, [['2026-09-23', '2026-10-07'], ['2026-09-23', '2026-10-12']]);
    expect(totals([first, second])).toEqual([150_000_000, 50_000_000]);
    expect(second.months[0]).toMatchObject({ days: 5, from: '2026-09-23', to: '2026-10-12' });
    // the same days in the other order, a payslip inside another, and one that starts before and ends inside
    expect(totals(issueInTurn(S300, [['2026-09-23', '2026-10-12'], ['2026-09-23', '2026-10-07']]))).toEqual([200_000_000, 0]);
    expect(totals(issueInTurn(S300, [['2026-09-28', '2026-10-02'], ['2026-09-23', '2026-10-12']]))).toEqual([50_000_000, 150_000_000]);
    // two apart and then the whole month: only the days between and after are new
    expect(totals(issueInTurn(S300, [['2026-09-23', '2026-09-27'], ['2026-10-03', '2026-10-07'], ['2026-09-23', '2026-10-22']]))).toEqual([50_000_000, 50_000_000, 200_000_000]);
  });

  it('reads the days of a payslip that stored only their number from its period, cut by the service', () => {
    const old = (days: number, startDate: string, endDate: string): PayrollFixedSalarySource =>
      ({ startDate, endDate, fixedSalaryMonths: [{ month: '1405/07', days, monthDays: 30, amount: String(days * 10_000_000) } as FixedSalaryMonthShare] });
    const days = (source: PayrollFixedSalarySource, startIso: string | null, endIso: string | null) => priorFixedGrantsOf(source, { startIso, endIso }).map(g => [g.from, g.to]);
    expect(days(old(15, '2026-09-23', '2026-10-07'), null, null)).toEqual([['2026-09-23', '2026-10-07']]);
    // a period of the whole month, for one who came on the 16th, and for one who left on the 20th
    expect(days(old(15, '2026-09-23', '2026-10-22'), '2026-10-08', null)).toEqual([['2026-10-08', '2026-10-22']]);
    expect(days(old(20, '2026-09-23', '2026-10-22'), null, '2026-10-12')).toEqual([['2026-09-23', '2026-10-12']]);
    // the service was changed since: the number of days is kept, and they are taken outside the new payslip first
    const moved = priorFixedGrantsOf(old(15, '2026-09-23', '2026-10-22'), OPEN);
    expect(moved).toEqual([{ month: '1405/07', from: '2026-09-23', to: '2026-10-22', days: 15, amount: '150000000' }]);
    const after = (from: string, to: string) => computeFixedSalaryShares(S300, from, to, moved).total.toNumber();
    expect([after('2026-09-23', '2026-10-07'), after('2026-09-23', '2026-10-12'), after('2026-09-23', '2026-10-22')]).toEqual([150_000_000, 150_000_000, 150_000_000]);
    expect(totals([computeFixedSalaryShares(S300, '2026-09-23', '2026-10-12', priorFixedGrantsOf(old(15, '2026-09-23', '2026-10-07'), OPEN))])).toEqual([50_000_000]);
  });
});

describe('the end of a service entered after the payslip of its month (v12)', () => {
  it('owes no day after it, for a payslip with its days, with their number only and with neither', () => {
    const left = { startIso: null, endIso: '2026-10-07' };
    const raised = [term('', 400_000_000)];
    const [whole] = issueInTurn(S300, [['2026-09-23', '2026-10-22']]);
    const base = { payrollNumber: 'PAY-1', startDate: '2026-09-23', endDate: '2026-10-22', totalFixedAmount: '300000000' };
    const byNumber = [{ month: '1405/07', days: 30, monthDays: 30, amount: '300000000' }];
    for (const fixedSalaryMonths of [whole.months, byNumber, null]) {
      // 15 days of 400M are 200M, and 300M were paid
      expect(salaryMonthDifferences(raised, [{ ...base, fixedSalaryMonths }], left)).toEqual([{ month: '1405/07', payslips: ['PAY-1'], difference: '100000000' }]);
      expect(computeFixedSalaryShares(raised, '2026-09-23', '2026-10-07', priorFixedGrantsOf({ ...base, fixedSalaryMonths }, left)).total.toNumber()).toBe(0);
    }
  });

  it('gives the same amount in whatever order older payslips are read', () => {
    const older = (days: number, startDate: string, endDate: string) => priorFixedGrantsOf({ startDate, endDate, fixedSalaryMonths: [{ month: '1405/07', days, monthDays: 30, amount: String(days * 10_000_000) }] }, OPEN);
    const a = older(12, '2026-09-24', '2026-10-19');
    const b = older(9, '2026-09-27', '2026-10-12');
    const next = (prior: typeof a) => computeFixedSalaryShares(S300, '2026-10-20', '2026-10-21', prior).total.toNumber();
    expect(next([...b, ...a])).toBe(next([...a, ...b]));
  });
});

describe('each day at the salary in force on it (v12)', () => {
  it('leaves the months before a raise at their own salary', () => {
    // ۳۰۰ تا پایان مهر، ۴۰۰ از ۱ آبان ۱۴۰۵
    const terms = [term('', 300_000_000), term('2026-10-23', 400_000_000)];
    expect(totals(issueInTurn(terms, [['2026-09-23', '2026-10-22'], ['2026-09-23', '2026-10-22'], ['2026-10-23', '2026-11-21']]))).toEqual([300_000_000, 0, 400_000_000]);
  });

  it('splits a month at the day of the raise, in one payslip and in two', () => {
    const terms = [term('', 300_000_000), term('2026-10-08', 400_000_000)];
    const [whole] = issueInTurn(terms, [['2026-09-23', '2026-10-22']]);
    expect(whole.total.toNumber()).toBe(350_000_000);
    expect(describeFixedSalaryShares(whole.months, terms)).toBe('حقوق ثابت به تفکیک ماه شمسی: 1405/07 — ۳۰ از ۳۰ روز: ۳۵۰٬۰۰۰٬۰۰۰ ریال (حقوق ماهانه از 1405/07/16: ۴۰۰٬۰۰۰٬۰۰۰ ریال)');
    expect(totals(issueInTurn(terms, [['2026-09-23', '2026-10-07'], ['2026-10-08', '2026-10-22']]))).toEqual([150_000_000, 200_000_000]);
  });

  it('gives the difference of a raise entered after the payslip of the month, and says so', () => {
    const [first] = issueInTurn([term('', 300_000_000)], [['2026-09-23', '2026-10-22']]);
    const earlier: PayrollFixedSalarySource = { startDate: '2026-09-23', endDate: '2026-10-22', fixedSalaryMonths: first.months };
    const raised = [term('', 300_000_000), term('2026-09-23', 400_000_000)];
    const [second] = issueInTurn(raised, [['2026-09-23', '2026-10-22']], [earlier]);
    expect(second.months[0]).toMatchObject({ days: 0, amount: '100000000', difference: '100000000' });
    expect(describeFixedSalaryShares(second.months, raised)).toContain('روزهایش در فیش پیشین آمده است؛ مانده یا تفاوت حقوق ماه: ۱۰۰٬۰۰۰٬۰۰۰ ریال');
    expect(payslipFixedSalaryRows({ totalFixedAmount: 100_000_000, fixedSalaryMonths: second.months })).toEqual([{ month: 'مهر ۱۴۰۵', share: 'مانده یا تفاوت حقوق ماه', amount: 100_000_000 }]);
    // a salary corrected downwards takes the surplus off the rest of the same month, never below zero
    const half = computeFixedSalaryShares([term('', 300_000_000)], '2026-09-23', '2026-10-07', []);
    const lowered = [term('', 200_000_000)];
    const rest = computeFixedSalaryShares(lowered, '2026-10-08', '2026-10-22', priorFixedGrantsOf({ fixedSalaryMonths: half.months }, OPEN));
    expect(rest.months[0]).toMatchObject({ days: 15, amount: '50000000', difference: '-50000000' });
    expect(describeFixedSalaryShares(rest.months, lowered)).toContain('با تفاوت فیش‌های پیشین همین ماه');
    expect(computeFixedSalaryShares([term('', 100_000_000)], '2026-10-08', '2026-10-22', priorFixedGrantsOf({ fixedSalaryMonths: half.months }, OPEN)).total.toNumber()).toBe(0);
  });

  it('names the months whose payslips hold another salary than their days have now', () => {
    const payslip = (payrollNumber: string, startDate: string, endDate: string, terms: SalaryTerm[], earlier: PayrollFixedSalarySource[] = []) => {
      const [shares] = issueInTurn(terms, [[startDate, endDate]], earlier);
      return { payrollNumber, startDate, endDate, totalFixedAmount: shares.total.toString(), fixedSalaryMonths: shares.months };
    };
    const at300 = [term('', 300_000_000)];
    const at400 = [term('', 400_000_000)];
    const mehr = payslip('PAY-1', '2026-09-23', '2026-10-22', at300);
    const aban = payslip('PAY-2', '2026-10-23', '2026-11-21', at400);
    // the dossier was raised without a date before v12, and the true salaries are entered now
    expect(salaryMonthDifferences([term('', 300_000_000), term('2026-10-23', 400_000_000)], [mehr, aban], OPEN)).toEqual([]);
    expect(salaryMonthDifferences([term('', 300_000_000), term('2026-09-23', 400_000_000)], [mehr, aban], OPEN)).toEqual([{ month: '1405/07', payslips: ['PAY-1'], difference: '-100000000' }]);
    expect(salaryMonthDifferences(at300, [mehr, aban], OPEN)).toEqual([{ month: '1405/08', payslips: ['PAY-2'], difference: '100000000' }]);
    // only the days a payslip covers count, and two payslips of a month are one sum
    const late = payslip('PAY-3', '2026-10-08', '2026-10-22', at300);
    expect(salaryMonthDifferences([term('', 200_000_000), term('2026-10-08', 300_000_000)], [late], OPEN)).toEqual([]);
    const early = payslip('PAY-4', '2026-09-23', '2026-10-22', at300, [late]);
    expect(salaryMonthDifferences(at400, [late, early], OPEN)).toEqual([{ month: '1405/07', payslips: ['PAY-3', 'PAY-4'], difference: '-100000000' }]);
    // a payslip issued as piecework, inside the service only
    const piecework = { payrollNumber: 'PAY-5', startDate: '2026-09-23', endDate: '2026-10-22', totalFixedAmount: '0', fixedSalaryMonths: null };
    expect(salaryMonthDifferences(at300, [piecework], { startIso: '2026-10-08', endIso: null })).toEqual([{ month: '1405/07', payslips: ['PAY-5'], difference: '-150000000' }]);
  });

  it('pays no fixed salary for the days of a piecework salary', () => {
    const terms = [term('', 300_000_000), term('2026-10-08', 300_000_000, 'piecework')];
    expect(totals(issueInTurn(terms, [['2026-09-23', '2026-10-22'], ['2026-10-23', '2026-11-21']]))).toEqual([150_000_000, 0]);
  });
});
