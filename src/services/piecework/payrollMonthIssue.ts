import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { personnel, pieceworkLogs, pieceworkPayrolls } from '../../db/schema.js';
import { AppError, BadRequestError, BusinessLogicError, ConflictError, ValidationError } from '../../errors/customErrors.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { payrollAmountText } from '../../lib/payroll/payrollCurrency.js';
import { payrollMonthPeriod } from '../../lib/payroll/payrollMonth.js';
import type { PayrollMonthEntry, PayrollMonthFigures, PayrollMonthIssued, PayrollMonthPreview, PayrollMonthRow } from '../../lib/payroll/payrollMonthIssue.js';
import { fixedSalaryPeriodEnd, fixedSalaryPeriodStart, payrollPeriodFutureError, serviceEndOf, serviceStartOf } from '../../lib/payroll/payrollPeriod.js';
import { hasFixedSalaryBetween, salaryTermsOf } from '../../lib/payroll/salaryTerms.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import { toStorageDate } from '../../utils.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { FiscalPeriodService } from '../accounting/fiscalPeriod.service.js';
import { PayrollPaymentService } from '../accounting/payrollPayment.service.js';
import { storedSalaryTerms } from '../personnel/personnelSalaryTerms.js';
import { personnelWithCommissionDue } from '../salesCommission/payslipCommission.js';
import { lockPersonnelRows, refusedFor } from './payrollBatch.js';
import { checkedPayslipRequest, preparePayslip, writePayslip, type PreparedPayslip } from './payrollIssue.js';
import { workLogFreeOfLivePayroll } from './workLogPayrollLink.js';

/**
 * v12, request 22: «صدور فیش‌های ماه». The list and the issue run the one calculation of a payslip (`preparePayslip`), so
 * each net is the net the single issue gives. The list writes nothing and says beside each name why a payslip can't be
 * issued; the issue writes the ticked payslips in one transaction, all or none, and only with the nets the user saw.
 */

type Person = typeof personnel.$inferSelect;

async function finishedMonth(year: number, month: number): Promise<{ startIso: string; endIso: string }> {
  const period = payrollMonthPeriod(year, month);
  if (!period) throw new BadRequestError('ماه فیش معتبر نیست.');
  const startIso = requireStorageDate(period.startDate, 'آغاز ماه');
  const endIso = requireStorageDate(period.endDate, 'پایان ماه');
  const refusal = payrollPeriodFutureError(endIso, await businessTodayIsoDate());
  if (refusal) throw new ValidationError(refusal, undefined, 'PAYROLL_PERIOD_IN_FUTURE');
  // the vouchers of the month are dated on its last day; said once for the month instead of beside every name
  if (await FiscalPeriodService.isClosed(endIso)) {
    throw new BusinessLogicError(`سال مالی ${toPersianDigits(year)} بسته شده است؛ برای ماه‌های آن فیشی صادر نمی‌شود.`);
  }
  return { startIso, endIso };
}

/** Whether some day of the month has a fixed salary inside the person's service (an unknown end counts, so its reason shows) */
function hasFixedSalaryIn(person: Person, terms: Parameters<typeof salaryTermsOf>[0]['salaryTerms'], startIso: string, endIso: string): boolean {
  const fixedEnd = fixedSalaryPeriodEnd(startIso, endIso, serviceEndOf(person));
  const fixedStart = fixedEnd === null ? null : fixedSalaryPeriodStart(startIso, fixedEnd, serviceStartOf(person));
  return fixedEnd !== null && fixedStart !== null && hasFixedSalaryBetween(salaryTermsOf({ ...person, salaryTerms: terms }), fixedStart, fixedEnd);
}

/** Whom the month's list brings: a fixed salary in the month, work without a payslip, a sales commission to be paid, or a payslip that covers its days */
async function monthCandidates(tx: DbExecutor, startIso: string, endIso: string) {
  const people = await tx.select().from(personnel).where(eq(personnel.isDeleted, 0)).orderBy(asc(personnel.fullName), asc(personnel.id));
  const terms = await storedSalaryTerms(tx, people.map(person => person.id));
  const freeWork = await tx.selectDistinct({ personnelId: pieceworkLogs.personnelId, date: pieceworkLogs.date }).from(pieceworkLogs)
    .where(and(eq(pieceworkLogs.isDeleted, 0), workLogFreeOfLivePayroll()));
  const withWork = new Set(freeWork.filter(log => {
    const day = toStorageDate(log.date);
    return !!day && day >= startIso && day <= endIso;
  }).map(log => log.personnelId));
  const withCommission = await personnelWithCommissionDue(tx, people.map(person => person.id), endIso);
  const issued = await tx.select({ id: pieceworkPayrolls.id, payrollNumber: pieceworkPayrolls.payrollNumber, status: pieceworkPayrolls.status, personnelId: pieceworkPayrolls.personnelId })
    .from(pieceworkPayrolls)
    .where(and(eq(pieceworkPayrolls.isDeleted, 0), eq(pieceworkPayrolls.isEidi, 0), lte(pieceworkPayrolls.startDate, endIso), gte(pieceworkPayrolls.endDate, startIso)))
    .orderBy(asc(pieceworkPayrolls.id));
  return people.map(person => ({
    person,
    payslips: issued.filter(p => p.personnelId === person.id).map(p => ({ id: p.id, payrollNumber: p.payrollNumber, status: p.status ?? 'draft' })),
    due: withWork.has(person.id) || withCommission.has(person.id) || hasFixedSalaryIn(person, terms.get(person.id), startIso, endIso),
  })).filter(candidate => candidate.due || candidate.payslips.length > 0);
}

/** An amount as the payslip's `numeric(18,4)` column keeps it */
const rial = (amount: DecimalValue): number => fin(amount).round(4).toNumber();

function figuresOf(prepared: PreparedPayslip): PayrollMonthFigures {
  return {
    workCount: prepared.eligibleLogs.length,
    work: rial(prepared.pieceworkTotalFin),
    fixed: rial(prepared.fixedPortionFin),
    bonuses: rial(prepared.totBonusesFin),
    commission: rial(prepared.commission.amount),
    deductions: rial(prepared.totDeductionsFin),
    employeeInsurance: rial(prepared.statutory.amounts.employeeInsurance),
    incomeTax: rial(prepared.statutory.amounts.incomeTax),
    advanceDeduction: rial(prepared.advanceDeductionFin),
    runningAccountDeduction: rial(prepared.runningDeductionFin),
    net: rial(prepared.netFin),
  };
}

const requestOf = (entry: PayrollMonthEntry, period: { startIso: string; endIso: string }) =>
  checkedPayslipRequest({ ...entry, startDate: period.startIso, endDate: period.endIso, username: '' });

/** No work and no salary left for someone who already has a payslip in the month is not a fault: the month is done for them */
const NOTHING_LEFT_CODES = new Set(['PAYROLL_NO_PENDING_WORK', 'PAYROLL_SERVICE_ENDED', 'PAYROLL_SERVICE_NOT_STARTED']);

export async function previewPayrollMonth(input: { year: number; month: number; entries: PayrollMonthEntry[] }): Promise<PayrollMonthPreview> {
  const period = await finishedMonth(input.year, input.month);
  const entries = new Map(input.entries.map(entry => [entry.personnelId, entry]));
  return orm.transaction(async (tx) => {
    const rows: PayrollMonthRow[] = [];
    for (const { person, payslips } of await monthCandidates(tx, period.startIso, period.endIso)) {
      const balance = await PayrollPaymentService.getPersonnelAdvanceBalance(person.id, tx);
      const entry = entries.get(person.id) ?? { personnelId: person.id };
      const row: PayrollMonthRow = {
        personnelId: person.id, fullName: person.fullName, payslips, figures: null, problem: null, nothingLeft: false,
        outstandingAdvance: balance.outstandingAdvance, runningAccountDebt: balance.runningAccountDebt, warnings: [],
      };
      try {
        const prepared = await preparePayslip(tx, await requestOf(entry, period), {
          lock: false, offeredAdvance: entry.advanceDeduction === undefined ? fin(balance.outstandingAdvance) : undefined,
        });
        row.figures = figuresOf(prepared);
        row.warnings = [prepared.statutory.warning, prepared.eidi.warning].filter((text): text is string => !!text);
      } catch (err) {
        if (!(err instanceof AppError) || err.statusCode >= 500) throw err;
        row.nothingLeft = payslips.length > 0 && NOTHING_LEFT_CODES.has(err.code);
        row.problem = row.nothingLeft ? null : err.message;
      }
      rows.push(row);
    }
    const { startDate, endDate } = payrollMonthPeriod(input.year, input.month)!;
    return { year: input.year, month: input.month, startDate, endDate, rows };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export interface PayrollMonthIssueRow extends PayrollMonthEntry {
  /** the net the user saw on the list; a payslip whose net is now another is not issued, and none of the others either */
  expectedNetPayable: number | string;
}

export async function issuePayrollMonth(input: {
  year: number; month: number; rows: PayrollMonthIssueRow[]; userId?: number; username: string; req?: unknown;
}): Promise<PayrollMonthIssued> {
  const ids = input.rows.map(row => row.personnelId);
  if (new Set(ids).size !== ids.length) throw new BadRequestError('یک همکار دو بار در فهرست صدور آمده است؛ پنجره را ببندید و دوباره باز کنید.');
  const period = await finishedMonth(input.year, input.month);
  return idempotentTransaction(async (tx) => {
    const names = await lockPersonnelRows(tx, ids);
    // every payslip is worked out and checked before the first one is written, so a refusal about one of them costs no
    // payslip number (a refusal of the write itself, such as a locked day, does, as on the single issue)
    const prepared: Array<{ row: PayrollMonthIssueRow; payslip: PreparedPayslip }> = [];
    for (const row of [...input.rows].sort((a, b) => a.personnelId - b.personnelId)) {
      const payslip = await refusedFor(names.get(row.personnelId) ?? 'همکار انتخاب‌شده', { personnelId: row.personnelId }, async () => {
        const payslipNow = await preparePayslip(tx, await requestOf(row, period), { lock: true });
        if (!payslipNow.netFin.equals(fin(row.expectedNetPayable))) {
          throw new ConflictError(
            `خالص فیش از وقتی فهرست را دیدید عوض شده است (اکنون ${payrollAmountText(payslipNow.netFin)})؛ هیچ فیشی صادر نشد. فهرست تازه را ببینید و دوباره صادر کنید.`,
            undefined, 'PAYROLL_CHANGED_SINCE_VIEWED',
          );
        }
        return payslipNow;
      });
      prepared.push({ row, payslip });
    }
    const payslips: PayrollMonthIssued['payslips'] = [];
    let total = fin(0);
    for (const { row, payslip } of prepared) {
      // what still refuses here (a locked day, a missing account) is about the month, not about one person
      const { payroll } = await writePayslip(tx, payslip, { userId: input.userId, username: input.username, req: input.req });
      payslips.push({ id: payroll.id, payrollNumber: payroll.payrollNumber, personnelId: row.personnelId, netPayable: rial(payslip.netFin) });
      total = total.add(payslip.netFin);
    }
    return { payslips, totalNet: rial(total) };
  });
}
