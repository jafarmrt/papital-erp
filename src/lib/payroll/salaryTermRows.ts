import { fin } from '../financialDecimal';
import { fixedSalaryOf, salaryTermsOf, salaryTermsRefusal, type SalaryTerm } from './salaryTerms';
import type { Personnel } from '../../types';
import { salaryTypeOf } from '../personnel/salaryType';

/** v12: one salary of the personnel form. `open` shows its fields; a stored one opens with «اصلاح» */
export interface SalaryTermRow {
  key: number;
  /** ISO day, '' = from the start of the cooperation (the first row) or a new row whose day is not chosen yet */
  effectiveFrom: string;
  salaryType: string;
  monthlySalary: string;
  first: boolean;
  stored: boolean;
  open: boolean;
}

export const FIXED_SALARY_FORM_TYPES = ['monthly_fixed', 'mixed'];

export const NEW_PERSONNEL_SALARY: SalaryTermRow[] = [
  { key: 1, effectiveFrom: '', salaryType: 'none', monthlySalary: '', first: true, stored: false, open: true },
];

const amountText = (value: SalaryTerm['monthlySalary']): string => (value === null || value === undefined || value === '' ? '' : fin(value).toString());

/**
 * The salaries of a personnel as the form shows them, or null when the server did not send them (a reader without the payroll
 * permission): the form then neither shows nor sends a salary. A person whose salary was never set starts with open fields.
 */
export function salaryRowsOf(person: Personnel): SalaryTermRow[] | null {
  if (person.salaryType === undefined) return null;
  const terms = salaryTermsOf(person);
  const unset = terms.length === 1 && salaryTypeOf(terms[0].salaryType) === 'none' && fin(terms[0].monthlySalary ?? 0).isZero();
  return terms.map((term, index) => ({
    key: index + 1,
    effectiveFrom: term.effectiveFrom,
    salaryType: salaryTypeOf(term.salaryType),
    monthlySalary: amountText(term.monthlySalary),
    first: index === 0,
    stored: !unset,
    open: unset,
  }));
}

/** «تغییر حقوق از تاریخ»: a row with the salary model of the last one, its day and amount empty */
export function withNewSalaryRow(rows: SalaryTermRow[]): SalaryTermRow[] {
  const last = rows[rows.length - 1];
  const key = Math.max(0, ...rows.map(row => row.key)) + 1;
  return [...rows, { key, effectiveFrom: '', salaryType: last?.salaryType ?? 'none', monthlySalary: '', first: false, stored: false, open: true }];
}

const isFixed = (row: SalaryTermRow): boolean => FIXED_SALARY_FORM_TYPES.includes(row.salaryType);

/** The list as the API takes it; a model without a fixed salary sends no amount, since the form shows none */
export function salaryTermsPayload(rows: SalaryTermRow[]): SalaryTerm[] {
  return rows.map(row => ({ effectiveFrom: row.effectiveFrom, salaryType: row.salaryType, monthlySalary: isFixed(row) ? row.monthlySalary : '0' }));
}

export function salaryRowsChanged(before: SalaryTermRow[], after: SalaryTermRow[]): boolean {
  if (before.length !== after.length) return true;
  return after.some((row, index) => {
    const old = before[index];
    return row.effectiveFrom !== old.effectiveFrom || row.salaryType !== old.salaryType || !fin(row.monthlySalary || 0).equals(fin(old.monthlySalary || 0));
  });
}

/** Why the form does not send these salaries, or null */
export function salaryRowsError(rows: SalaryTermRow[], todayIso: string): string | null {
  const refusal = salaryTermsRefusal(salaryTermsPayload(rows), todayIso);
  if (refusal) return refusal.message;
  const empty = rows.find(row => isFixed(row) && (row.monthlySalary === '' || (!row.first && !row.stored && !fixedSalaryOf(row).isPositive())));
  if (!empty) return null;
  return empty.first ? 'مبلغ حقوق ماهانه از آغاز همکاری را وارد کنید.' : 'مبلغ حقوق ماهانه تغییر تازه را وارد کنید.';
}
