import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { bankAccounts, personnel, pieceworkPayrolls, treasuryTransactions } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { fin } from '../../lib/financialDecimal.js';
import { historyImportAmount } from '../../lib/historyImport/historyImportAmount.js';
import type { TreasuryImportRow, TreasuryImportRowOutcome, TreasuryImportWageSplit } from '../../lib/historyImport/treasuryHistoryImport.js';
import { isPayrollBankCurrency } from '../../lib/payroll/payrollCurrency.js';
import { isPayablePayrollStatus } from '../../lib/payroll/payrollPayable.js';
import { isoToJalaliDate, toPersianDigits } from '../../utils.js';
import { PayrollPaymentService } from '../accounting/payrollPayment.service.js';
import { payrollAccruedAfter, readPayrollVoucher } from '../accounting/payrollVoucherLink.js';
import type { TreasuryAuditActor } from '../accounting/treasury/treasuryAudit.js';
import { TreasuryTransactionService } from '../accounting/treasury/treasuryTransaction.service.js';

/**
 * v12 history import, request 13: a wages row of the treasury Excel. It pays the colleague's approved payslips, oldest first,
 * each up to what it has left; the money no approved payslip stands behind is their advance (owner's rule of 14 Azar 1405),
 * on the same day and from the same account, once the user accepts that amount in the preview.
 */

export interface WageRow {
  row: TreasuryImportRow;
  isoDate: string;
  amount: string;
  description: string;
  method: 'cash' | 'bank_transfer';
}

interface WageActor {
  userId?: number;
  username?: string;
  audit?: TreasuryAuditActor;
}

/** `waiting`: why the row waits for the user; what it made stands in the preview, so the rows after it read true figures */
type WageOutcome = Pick<TreasuryImportRowOutcome, 'created' | 'wages'> & { waiting?: string };

export async function payWages(tx: DbExecutor, wage: WageRow, actor: WageActor): Promise<WageOutcome> {
  const { row } = wage;
  const personnelId = Number(row.personnelId);
  if (!personnelId) throw new ValidationError('برای پرداخت حقوق، همکار ردیف مشخص نیست.', undefined, 'HISTORY_IMPORT_PERSONNEL_REQUIRED');
  const slips = await tx.select({
    id: pieceworkPayrolls.id, payrollNumber: pieceworkPayrolls.payrollNumber, status: pieceworkPayrolls.status,
    netPayable: pieceworkPayrolls.netPayable, paidAmount: pieceworkPayrolls.paidAmount,
  }).from(pieceworkPayrolls)
    .where(and(eq(pieceworkPayrolls.personnelId, personnelId), eq(pieceworkPayrolls.isDeleted, 0)))
    .orderBy(asc(pieceworkPayrolls.endDate), asc(pieceworkPayrolls.id));
  const created: string[] = [];
  const payslips: TreasuryImportWageSplit['payslips'] = [];
  const notes: string[] = [];
  let left = fin(wage.amount);
  for (const slip of slips) {
    if (!left.greaterThan(0)) break;
    const remaining = fin(slip.netPayable).subtract(fin(slip.paidAmount ?? 0)).round(4);
    if (!remaining.greaterThan(0)) continue;
    const number = toPersianDigits(slip.payrollNumber);
    if (!isPayablePayrollStatus(slip.status)) {
      if (slip.status === 'draft') notes.push(`فیش ${number} این همکار هنوز پیش‌نویس است؛ اگر این پول بابت همان فیش است، اول آن را تأیید کنید یا مساعده را در آن کسر کنید.`);
      continue;
    }
    // money given before the payslip's own day cannot pay it (`PAYROLL_PAYMENT_BEFORE_ACCRUAL`): it is an advance on it
    const accruedOn = payrollAccruedAfter(await readPayrollVoucher(tx, slip.id, slip.payrollNumber), wage.isoDate);
    if (accruedOn) {
      notes.push(`فیش تأییدشدهٔ ${number} تاریخ ${toPersianDigits(isoToJalaliDate(accruedOn))} را دارد، پس از این پرداخت؛ برای کسر این مساعده از آن، فیش را به پیش‌نویس برگردانید و «کسر مساعده» را در آن بنویسید.`);
      continue;
    }
    const part = left.lessThan(remaining) ? left : remaining;
    const paid = await PayrollPaymentService.registerPayrollPayment({
      payrollId: slip.id,
      bankAccountId: row.bankAccountId,
      method: wage.method,
      amount: part.round(4).toString(),
      paymentDate: wage.isoDate,
      paymentReference: (row.invoiceRef ?? '').trim(),
      notes: wage.description,
      userId: actor.userId,
      username: actor.username,
    }, tx);
    created.push(paid.transactionNumber);
    payslips.push({ payrollNumber: slip.payrollNumber, amount: part.round(4).toString() });
    left = left.subtract(part);
  }
  if (!left.greaterThan(0)) return { created };

  const [bank] = await tx.select({ currency: bankAccounts.currency }).from(bankAccounts).where(eq(bankAccounts.id, row.bankAccountId));
  if (!isPayrollBankCurrency(bank?.currency)) {
    throw new ValidationError('حساب این ردیف ارزی است؛ حقوق و مساعدهٔ خودکار آن فقط از حساب ریالی ثبت می‌شود. کاربرد ردیف یا حساب آن را درست کنید.', undefined, 'HISTORY_IMPORT_PAYSLIP_REMAINING');
  }
  // the treasury row and the voucher line keep the name they are given, as a hand entry gives the colleague's
  const [colleague] = await tx.select({ fullName: personnel.fullName }).from(personnel).where(eq(personnel.id, personnelId));
  const advance = left.round(4).toString();
  const paid = await TreasuryTransactionService.createTreasuryTransaction({
    type: 'payment',
    date: wage.isoDate,
    method: wage.method,
    amount: Number(advance),
    bankAccountId: row.bankAccountId,
    partyType: 'personnel',
    partyId: personnelId,
    partyName: colleague?.fullName ?? '',
    purpose: 'advance',
    trackingNumber: (row.invoiceRef ?? '').trim(),
    description: [wage.description, '(مساعده)'].filter(Boolean).join(' '),
    ...actor,
  }, tx);
  if (paid.transactionNumber) created.push(paid.transactionNumber);
  const outcome: WageOutcome = { created, wages: { payslips, advance, notes } };
  const accepted = historyImportAmount(row.advanceAccepted);
  if (accepted === historyImportAmount(advance)) return outcome;
  const rest = payslips.length > 0
    ? 'بخشی از این مبلغ بیش از ماندهٔ فیش‌های حقوقی تأییدشدهٔ این همکار است'
    : 'فیش حقوقی تأییدشده‌ای برای این پرداخت نیست';
  const waiting = accepted
    ? 'مبلغ مساعده با آنچه تیک زده بودید فرق کرده است؛ مبلغ تازه را ببینید و دوباره تیک بزنید.'
    : `${rest}؛ اگر مبلغ درست است، ثبت مساعده را تیک بزنید. وگرنه ردیف را درست کنید یا اول فیش حقوقی آن ماه را صادر و تأیید کنید.`;
  return { ...outcome, waiting };
}

const wageKey = (day: string, bankAccountId: number, personnelId: number, amount: string) => [day, bankAccountId, 'wages', personnelId, amount].join('|');

/**
 * The key a payment to a colleague is looked up with among `bookedWageKeys`, whatever its use: the user may have changed the
 * use before the first post and the same file opens with the use its text suggests. Null for any other row.
 */
export function wageKeyOf(row: TreasuryImportRow, isoDate: string, amount: string): string | null {
  const personnelId = row.kind === 'payslip' ? row.personnelId
    : row.kind === 'payment' && row.partyType === 'personnel' ? row.partyId : null;
  return personnelId ? wageKey(isoDate, row.bankAccountId, Number(personnelId), fin(amount).round(4).toString()) : null;
}

/**
 * One wages row of Excel can stand in the books as several treasury rows (a payment per payslip and an advance), so the same
 * file is found again by the whole amount: the sums of the consecutive wages and advance payments of one colleague on one
 * day from one account. The rows of one Excel row are consecutive, since the import holds the account's lock.
 */
export async function bookedWageKeys(tx: DbExecutor, bankIds: number[], days: string[]): Promise<Set<string>> {
  const keys = new Set<string>();
  if (bankIds.length === 0 || days.length === 0) return keys;
  const day = sql<string>`to_char(${treasuryTransactions.date}::date, 'YYYY-MM-DD')`;
  const rows = await tx.select({
    bankAccountId: treasuryTransactions.bankAccountId, personnelId: treasuryTransactions.partyId, amount: treasuryTransactions.amount, day,
  }).from(treasuryTransactions)
    .where(and(
      inArray(treasuryTransactions.bankAccountId, bankIds),
      inArray(day, days),
      eq(treasuryTransactions.type, 'payment'),
      eq(treasuryTransactions.partyType, 'personnel'),
      inArray(treasuryTransactions.purpose, ['settlement', 'advance']),
      eq(treasuryTransactions.isDeleted, 0),
      eq(treasuryTransactions.status, 'completed'),
      isNull(treasuryTransactions.reversalOfId),
    ))
    .orderBy(asc(treasuryTransactions.id));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const group = [r.day, r.bankAccountId, r.personnelId].join('|');
    groups.set(group, [...(groups.get(group) ?? []), r]);
  }
  for (const group of groups.values()) {
    group.forEach((first, i) => {
      let sum = fin(0);
      for (const r of group.slice(i)) {
        sum = sum.add(r.amount);
        keys.add(wageKey(first.day, Number(first.bankAccountId), Number(first.personnelId), sum.round(4).toString()));
      }
    });
  }
  return keys;
}
