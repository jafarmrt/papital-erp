import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';

/**
 * v12 (full review fixes, package 2): the salary of a personnel by its start day. A payslip takes the salary that was in force
 * on each day it covers, so a raise reaches the days from its date on and never the months before. The server (issue, eidi) and
 * the browser (the personnel form and the hint of the issue form) read these rules from here.
 */
export interface SalaryTerm {
  /** ISO day this salary starts; '' = from the start of the cooperation */
  effectiveFrom: string;
  salaryType: string;
  monthlySalary: DecimalValue;
}

/** A personnel row or a list row; `salaryTerms` is empty until a second salary is entered */
export interface SalarySource {
  salaryType?: string | null;
  monthlySalary?: DecimalValue;
  salaryTerms?: SalaryTerm[] | null;
}

const FIXED_SALARY_TYPES = ['monthly_fixed', 'mixed'];

/** The salaries of a personnel, oldest first; without dated salaries the one in the dossier holds for every day */
export function salaryTermsOf(person: SalarySource): SalaryTerm[] {
  const dated = Array.isArray(person.salaryTerms) ? person.salaryTerms : [];
  if (dated.length > 0) return sortedSalaryTerms(dated);
  return [{ effectiveFrom: '', salaryType: String(person.salaryType || 'none'), monthlySalary: person.monthlySalary ?? 0 }];
}

export function sortedSalaryTerms<T extends { effectiveFrom: string }>(terms: T[]): T[] {
  return [...terms].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : 0));
}

/** The salary in force on an ISO day (`terms` oldest first) */
export function salaryTermOn(terms: SalaryTerm[], iso: string): SalaryTerm {
  let current = terms[0];
  for (const term of terms) if (term.effectiveFrom <= iso) current = term;
  return current;
}

/** The salaries in force on some day of [fromIso, toIso], oldest first */
export function salaryTermsBetween(terms: SalaryTerm[], fromIso: string, toIso: string): SalaryTerm[] {
  const first = salaryTermOn(terms, fromIso);
  return terms.filter(term => term === first || (term.effectiveFrom > fromIso && term.effectiveFrom <= toIso));
}

/** The fixed monthly salary of a term: zero for a piecework one, whatever amount is stored beside it */
export function fixedSalaryOf(term: SalaryTerm): FinancialDecimal {
  return FIXED_SALARY_TYPES.includes(term.salaryType) ? fin(term.monthlySalary ?? 0) : fin(0);
}

/** Whether any day of [fromIso, toIso] has a fixed monthly salary */
export function hasFixedSalaryBetween(terms: SalaryTerm[], fromIso: string, toIso: string): boolean {
  return salaryTermsBetween(terms, fromIso, toIso).some(term => fixedSalaryOf(term).isPositive());
}

/** The last fixed monthly salary in force between two days, or zero: what the labor-law eidi of a year is computed on */
export function lastFixedSalaryBetween(terms: SalaryTerm[], fromIso: string, toIso: string): FinancialDecimal {
  const fixed = salaryTermsBetween(terms, fromIso, toIso).map(fixedSalaryOf).filter(salary => salary.isPositive());
  return fixed[fixed.length - 1] ?? fin(0);
}

export interface SalaryTermsRefusal { code: string; message: string }

/** Why a list of salaries cannot be saved (server 422 with this code, form before sending), or null */
export function salaryTermsRefusal(terms: SalaryTerm[], todayIso: string): SalaryTermsRefusal | null {
  if (terms.filter(term => term.effectiveFrom === '').length !== 1) {
    return { code: 'PERSONNEL_SALARY_START_MISSING', message: 'برای هر تغییر حقوق تاریخ شروع آن را وارد کنید؛ فقط حقوق اول، از آغاز همکاری، بی تاریخ است.' };
  }
  const days = terms.map(term => term.effectiveFrom);
  const repeated = days.find((day, index) => days.indexOf(day) !== index);
  if (repeated) {
    return { code: 'PERSONNEL_SALARY_DATE_REPEATED', message: `برای ${toPersianDigits(isoToJalaliDate(repeated))} دو حقوق وارد شده است؛ یکی را بردارید.` };
  }
  const future = days.find(day => day > todayIso);
  if (future) {
    return { code: 'PERSONNEL_SALARY_DATE_IN_FUTURE', message: `تاریخ شروع حقوق (${toPersianDigits(isoToJalaliDate(future))}) پس از امروز است؛ تغییر حقوق را از روزی که آغاز می‌شود وارد کنید.` };
  }
  if (terms.some(term => fin(term.monthlySalary ?? 0).isNegative())) {
    return { code: 'PERSONNEL_SALARY_NEGATIVE', message: 'حقوق ماهانه نمی‌تواند منفی باشد.' };
  }
  return null;
}
