import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { personnelSalaryTerms, pieceworkPayrolls } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { salaryMonthDifferences, type SalaryMonthDifference } from '../../lib/payroll/fixedSalaryProration.js';
import { serviceBoundsOf, type ServiceDates } from '../../lib/payroll/payrollPeriod.js';
import { fixedSalaryOf, salaryTermsOf, salaryTermsRefusal, sortedSalaryTerms, type SalarySource, type SalaryTerm } from '../../lib/payroll/salaryTerms.js';
import { SALARY_TYPE_SHORT_LABELS, salaryTypeOf } from '../../lib/personnel/salaryType.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';

/**
 * v12 (full review fixes, package 2): the dated salaries of a personnel. `personnel.salary_type` and `monthly_salary` stay the
 * salary of today; both are written in the same transaction as this table, on the personnel version the form was opened from.
 */

/** The stored dated salaries of some personnel, oldest first; one with a single salary has none */
export async function storedSalaryTerms(db: DbExecutor, personnelIds: number[]): Promise<Map<number, SalaryTerm[]>> {
  const byPersonnel = new Map<number, SalaryTerm[]>();
  if (personnelIds.length === 0) return byPersonnel;
  const rows = await db.select().from(personnelSalaryTerms)
    .where(and(inArray(personnelSalaryTerms.personnelId, personnelIds), eq(personnelSalaryTerms.isDeleted, 0)))
    .orderBy(asc(personnelSalaryTerms.personnelId), asc(personnelSalaryTerms.effectiveFrom));
  for (const row of rows) {
    const terms = byPersonnel.get(row.personnelId) ?? [];
    terms.push({ effectiveFrom: row.effectiveFrom, salaryType: row.salaryType, monthlySalary: fin(row.monthlySalary).toString() });
    byPersonnel.set(row.personnelId, terms);
  }
  return byPersonnel;
}

/** Every salary of a personnel, oldest first (at least one) */
export async function salaryTermsOfPersonnel(db: DbExecutor, person: SalarySource & { id: number }): Promise<SalaryTerm[]> {
  const stored = await storedSalaryTerms(db, [person.id]);
  return salaryTermsOf({ ...person, salaryTerms: stored.get(person.id) });
}

/** Adds the dated salaries to list or detail rows (readers without the salary scope lose the key with the other salary fields) */
export async function withSalaryTerms<T extends { id: number }>(db: DbExecutor, rows: T[]): Promise<Array<T & { salaryTerms: SalaryTerm[] }>> {
  const stored = await storedSalaryTerms(db, rows.map(row => row.id));
  return rows.map(row => ({ ...row, salaryTerms: stored.get(row.id) ?? [] }));
}

export interface SalaryInput {
  salaryType?: string;
  monthlySalary?: DecimalValue;
  salaryTerms?: Array<{ effectiveFrom: string; salaryType: string; monthlySalary?: DecimalValue }>;
}

/**
 * The salaries a create or an edit asks for. A list comes whole, each salary with its start day. An edit that sends another
 * salary without the list is refused (422 `PERSONNEL_SALARY_DATE_REQUIRED`): the day a salary starts is never assumed.
 */
export function requestedSalaryTerms(input: SalaryInput, stored: SalaryTerm[] | null, todayIso: string): SalaryTerm[] {
  if (input.salaryTerms) {
    const terms = sortedSalaryTerms(input.salaryTerms.map(term => ({
      effectiveFrom: requireStorageDate(term.effectiveFrom, 'تاریخ شروع حقوق'),
      salaryType: salaryTypeOf(term.salaryType),
      monthlySalary: fin(term.monthlySalary ?? 0).toString(),
    })));
    const refusal = salaryTermsRefusal(terms, todayIso);
    if (refusal) throw new ValidationError(refusal.message, undefined, refusal.code);
    return terms;
  }
  const last = stored?.[stored.length - 1];
  const salaryType = input.salaryType === undefined ? last?.salaryType ?? 'none' : salaryTypeOf(input.salaryType);
  const monthlySalary = input.monthlySalary === undefined ? last?.monthlySalary ?? 0 : input.monthlySalary;
  if (!stored || !last) return [{ effectiveFrom: '', salaryType, monthlySalary: fin(monthlySalary).toString() }];
  if (salaryType !== salaryTypeOf(last.salaryType) || !fin(monthlySalary).equals(fin(last.monthlySalary ?? 0))) {
    throw new ValidationError(
      'برای تغییر حقوق، تاریخ شروع آن لازم است؛ صفحه را تازه کنید و تغییر را در بخش «حقوق» فرم پرسنل با «تغییر حقوق از تاریخ» وارد کنید.',
      undefined,
      'PERSONNEL_SALARY_DATE_REQUIRED',
    );
  }
  return stored;
}

const sameTerm = (a: SalaryTerm, b: SalaryTerm): boolean =>
  a.effectiveFrom === b.effectiveFrom && a.salaryType === b.salaryType && fin(a.monthlySalary ?? 0).equals(fin(b.monthlySalary ?? 0));

export const sameSalaryTerms = (a: SalaryTerm[], b: SalaryTerm[]): boolean => a.length === b.length && a.every((term, index) => sameTerm(term, b[index]));

/** Stores the list after the personnel row of the same transaction was written; a single salary needs no row here */
export async function writeSalaryTerms(tx: DbExecutor, personnelId: number, terms: SalaryTerm[], userId: number | undefined): Promise<void> {
  const wanted = terms.length > 1 ? terms : [];
  const rows = await tx.select().from(personnelSalaryTerms)
    .where(and(eq(personnelSalaryTerms.personnelId, personnelId), eq(personnelSalaryTerms.isDeleted, 0)));
  const replaced = rows.filter(row => !wanted.some(term => sameTerm(term, row)));
  if (replaced.length > 0) {
    await tx.update(personnelSalaryTerms).set({ isDeleted: 1 }).where(inArray(personnelSalaryTerms.id, replaced.map(row => row.id)));
  }
  const added = wanted.filter(term => !rows.some(row => sameTerm(term, row)));
  if (added.length > 0) {
    await tx.insert(personnelSalaryTerms).values(added.map(term => ({
      personnelId, effectiveFrom: term.effectiveFrom, salaryType: term.salaryType, monthlySalary: money(term.monthlySalary ?? 0), createdById: userId ?? null,
    })));
  }
}

/** The list as the audit row and the activity log show it, one salary a line in the order of their days */
export function salaryTermsAudit(terms: SalaryTerm[]): string {
  return terms.map(term => {
    const from = term.effectiveFrom ? `از ${toPersianDigits(isoToJalaliDate(term.effectiveFrom))}` : 'از آغاز همکاری';
    const fixed = fixedSalaryOf(term);
    const amount = fixed.isPositive() ? `، ${fixed.toNumber().toLocaleString('fa-IR')} ریال` : '';
    return `${from}: ${SALARY_TYPE_SHORT_LABELS[salaryTypeOf(term.salaryType)]}${amount}`;
  }).join(' | ');
}

/**
 * The months whose live payslips (not eidi) hold another fixed salary than the saved salaries give their days. They keep the
 * amount they were issued with; the form names them after the save.
 */
export async function payslipSalaryDifferences(db: DbExecutor, person: SalarySource & ServiceDates & { id: number }, terms: SalaryTerm[]): Promise<SalaryMonthDifference[]> {
  const rows = await db.select({
    payrollNumber: pieceworkPayrolls.payrollNumber, startDate: pieceworkPayrolls.startDate, endDate: pieceworkPayrolls.endDate,
    totalFixedAmount: pieceworkPayrolls.totalFixedAmount, fixedSalaryMonths: pieceworkPayrolls.fixedSalaryMonths,
  })
    .from(pieceworkPayrolls)
    .where(and(eq(pieceworkPayrolls.personnelId, person.id), eq(pieceworkPayrolls.isDeleted, 0), eq(pieceworkPayrolls.isEidi, 0)))
    .orderBy(asc(pieceworkPayrolls.startDate), asc(pieceworkPayrolls.id));
  return salaryMonthDifferences(terms, rows, serviceBoundsOf(person));
}
