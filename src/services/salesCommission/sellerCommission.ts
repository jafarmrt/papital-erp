import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { pieceworkPayrolls } from '../../db/schema.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { groupRowsBy } from '../../lib/groupRows.js';
import type { PeriodBucket } from '../../lib/reports/reportPeriods.js';
import {
  commissionDue, commissionMonths, commissionSteps, earnedUntil, lastCountedDay, targetMonths, type CommissionPayslip, type CommissionStep, type TargetMonth,
} from '../../lib/salesCommission/commissionLedger.js';
import type { CommissionTermView } from '../../lib/salesCommission/commissionTerms.js';
import { salesOfMonths, sellerInvoices, type SellerInvoice } from './commissionFacts.js';
import { commissionTermsOf } from './commissionTerms.service.js';

/** v12 evaluation: the commission of some sellers worked out now, for the payslip and the page «پورسانت فروش». */
export interface GrantedPayslip extends CommissionPayslip {
  payrollNumber: string;
  status: string;
  /** what it pays; another amount than `calculated` has a reason */
  paid: DecimalValue;
  reason: string;
}

export interface SellerCommission {
  terms: CommissionTermView[];
  invoices: SellerInvoice[];
  steps: CommissionStep[];
  targets: TargetMonth[];
  /** the live payslips that took a commission, oldest first */
  payslips: GrantedPayslip[];
  earnedBy: (dayIso: string) => FinancialDecimal;
  /** left to pay with a payslip that ends on the day; negative = paid more than earned. `exceptPayslip` is one under edit. */
  dueOn: (endIso: string, exceptPayslip?: number) => FinancialDecimal;
}

async function grantedPayslips(db: DbExecutor, personnelIds: number[]): Promise<Map<number, GrantedPayslip[]>> {
  const rows = await db.select({
    id: pieceworkPayrolls.id, personnelId: pieceworkPayrolls.personnelId, payrollNumber: pieceworkPayrolls.payrollNumber, status: pieceworkPayrolls.status,
    endIso: pieceworkPayrolls.endDate, calculated: pieceworkPayrolls.salesCommissionCalculated, paid: pieceworkPayrolls.salesCommission, reason: pieceworkPayrolls.salesCommissionReason,
  }).from(pieceworkPayrolls)
    .where(and(inArray(pieceworkPayrolls.personnelId, personnelIds), eq(pieceworkPayrolls.isDeleted, 0), isNotNull(pieceworkPayrolls.salesCommissionCalculated)))
    .orderBy(asc(pieceworkPayrolls.endDate), asc(pieceworkPayrolls.id));
  return new Map([...groupRowsBy(rows, row => row.personnelId)].map(([id, own]) => [id, own.map(row => ({
    id: row.id, payrollNumber: row.payrollNumber, status: row.status ?? 'draft', endIso: row.endIso,
    calculated: fin(row.calculated ?? 0).toString(), paid: fin(row.paid).toString(), reason: row.reason,
  }))]));
}

/** The commission of each of these personnel who has numbers, or a payslip that took one; the others are not in the answer */
export async function sellerCommissions(db: DbExecutor, personnelIds: number[], untilIso: string): Promise<Map<number, SellerCommission>> {
  const answer = new Map<number, SellerCommission>();
  if (personnelIds.length === 0) return answer;
  const termsOf = await commissionTermsOf(db, personnelIds);
  const granted = await grantedPayslips(db, personnelIds);
  const ids = personnelIds.filter(id => termsOf.has(id) || granted.has(id));
  if (ids.length === 0) return answer;
  const invoicesOf = groupRowsBy(await sellerInvoices(db, ids.filter(id => termsOf.has(id))), invoice => invoice.sellerId);
  const monthsOf = new Map<number, PeriodBucket[]>(ids.map(id => [id, commissionMonths(termsOf.get(id) ?? [], lastCountedDay(granted.get(id) ?? [], untilIso))]));
  // one read over the months of them all
  const everyMonth = [...new Map([...monthsOf.values()].flat().map(month => [month.key, month])).values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  const sales = await salesOfMonths(db, ids.filter(id => (monthsOf.get(id) ?? []).length > 0), everyMonth);
  for (const id of ids) {
    const terms = termsOf.get(id) ?? [];
    const invoices = invoicesOf.get(id) ?? [];
    const payslips = granted.get(id) ?? [];
    const steps = invoices.flatMap(invoice => commissionSteps(invoice, terms));
    const targets = targetMonths(monthsOf.get(id) ?? [], terms, sales.get(id) ?? new Map());
    const earnedBy = (dayIso: string) => earnedUntil(steps, targets, dayIso);
    answer.set(id, {
      terms, invoices, steps, targets, payslips, earnedBy,
      dueOn: (endIso, exceptPayslip) => commissionDue(earnedBy, payslips.filter(payslip => payslip.id !== exceptPayslip), endIso),
    });
  }
  return answer;
}
