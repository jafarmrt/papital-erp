import { describe, expect, it } from 'vitest';
import {
  fixedSalaryOf, hasFixedSalaryBetween, lastFixedSalaryBetween, salaryTermOn, salaryTermsBetween, salaryTermsOf, salaryTermsRefusal, type SalaryTerm,
} from '../../lib/payroll/salaryTerms';

const term = (effectiveFrom: string, monthlySalary: number | string, salaryType = 'monthly_fixed'): SalaryTerm => ({ effectiveFrom, salaryType, monthlySalary });
const TERMS = [term('', 200), term('2026-06-22', 300), term('2026-10-08', 0, 'piecework')];

describe('the salary of a day (v12)', () => {
  it('is the dossier salary for every day while no second one is entered', () => {
    expect(salaryTermsOf({ salaryType: 'mixed', monthlySalary: '250', salaryTerms: [] })).toEqual([term('', '250', 'mixed')]);
    expect(salaryTermsOf({})).toEqual([term('', 0, 'none')]);
  });

  it('is the last one started by that day, from its first day on', () => {
    const terms = salaryTermsOf({ salaryType: 'piecework', monthlySalary: 0, salaryTerms: [TERMS[2], TERMS[0], TERMS[1]] });
    expect(['2020-01-01', '2026-06-21', '2026-06-22', '2026-10-07', '2026-10-08'].map(day => fixedSalaryOf(salaryTermOn(terms, day)).toNumber())).toEqual([200, 200, 300, 300, 0]);
    expect(salaryTermsBetween(terms, '2026-06-01', '2026-06-22').map(t => t.effectiveFrom)).toEqual(['', '2026-06-22']);
    expect(hasFixedSalaryBetween(terms, '2026-10-01', '2026-10-30')).toBe(true);
    expect(hasFixedSalaryBetween(terms, '2026-10-08', '2026-10-30')).toBe(false);
  });

  it('gives the last fixed salary of a period, also when piecework follows it', () => {
    const last = (from: string, to: string) => lastFixedSalaryBetween(TERMS, from, to).toNumber();
    expect(last('2026-03-21', '2026-06-21')).toBe(200);
    expect(last('2026-03-21', '2027-03-20')).toBe(300);
    expect(last('2026-10-08', '2027-03-20')).toBe(0);
    // an amount kept beside a piecework salary is no fixed salary
    expect(lastFixedSalaryBetween([term('', 500, 'piecework')], '2026-03-21', '2027-03-20').toNumber()).toBe(0);
  });
});

describe('a list of salaries that cannot be saved (v12)', () => {
  const today = '2026-12-22';
  it('needs one salary without a date, one salary a day, no later day than today and no negative amount', () => {
    expect(salaryTermsRefusal(TERMS, today)).toBeNull();
    expect(salaryTermsRefusal([term('2026-06-22', 300)], today)?.code).toBe('PERSONNEL_SALARY_START_MISSING');
    expect(salaryTermsRefusal([term('', 200), term('', 300)], today)?.code).toBe('PERSONNEL_SALARY_START_MISSING');
    expect(salaryTermsRefusal([term('', 200), term('2026-06-22', 300), term('2026-06-22', 400)], today)?.code).toBe('PERSONNEL_SALARY_DATE_REPEATED');
    expect(salaryTermsRefusal([term('', 200), term(today, 300)], today)).toBeNull();
    expect(salaryTermsRefusal([term('', 200), term('2026-12-23', 300)], today)?.code).toBe('PERSONNEL_SALARY_DATE_IN_FUTURE');
    expect(salaryTermsRefusal([term('', '-1')], today)?.code).toBe('PERSONNEL_SALARY_NEGATIVE');
  });
});
