import { and, asc, desc, eq, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { cheques, colleagueExpenses, creditPurchases, journalVouchers, personnel, settlementAllocations, treasuryTransactions } from '../../../db/schema.js';
import { ValidationError } from '../../../errors/customErrors.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { creditPurchaseTitle } from '../../../lib/treasury/creditPurchase.js';
import type { SettlementAllocationView } from '../../../lib/treasury/settlementAllocation.js';
import { formatPersianCode, formatPersianNumber } from '../../../utils/persianNumber.js';
import { liveAllocationCondition } from './liveAllocations.js';

/**
 * v12 request 20: what a purchase on credit (`credit_purchases`) still owes, and the check of a part put on it. It is settled
 * like a document, by the parts of payments, paid cheques and colleague expenses in `settlement_allocations`, so one payment
 * is split between documents and credit purchases and is never counted twice. Always in rials.
 */

export type CreditPurchaseRow = typeof creditPurchases.$inferSelect;

const titleOf = (purchase: Pick<CreditPurchaseRow, 'id' | 'reference'>) => formatPersianCode(creditPurchaseTitle(purchase));

/** Level 60, beside the documents (which are locked first); the row, or undefined when there is none */
export async function lockCreditPurchase(tx: DbExecutor, id: number): Promise<CreditPurchaseRow | undefined> {
  const [row] = await tx.select().from(creditPurchases).where(eq(creditPurchases.id, id)).for('no key update');
  return row;
}

/** The sum of the live parts on each of these purchases */
export async function settledOfCreditPurchases(db: DbExecutor, ids: readonly number[]): Promise<Map<number, FinancialDecimal>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: settlementAllocations.creditPurchaseId, total: sql<string>`COALESCE(SUM(${settlementAllocations.amount}), 0)::text` })
    .from(settlementAllocations)
    .leftJoin(treasuryTransactions, eq(treasuryTransactions.id, settlementAllocations.treasuryTransactionId))
    .leftJoin(cheques, eq(cheques.id, settlementAllocations.chequeId))
    .where(and(inArray(settlementAllocations.creditPurchaseId, [...ids]), liveAllocationCondition))
    .groupBy(settlementAllocations.creditPurchaseId);
  return new Map(rows.map(r => [Number(r.id), fin(r.total)]));
}

/** What is left to pay, never below zero; a voided purchase owes nothing */
export async function creditPurchaseRemaining(db: DbExecutor, purchase: Pick<CreditPurchaseRow, 'id' | 'amount' | 'status'>): Promise<FinancialDecimal> {
  if (purchase.status !== 'active') return fin(0);
  const left = fin(purchase.amount).subtract((await settledOfCreditPurchases(db, [purchase.id])).get(purchase.id) ?? 0).round(4);
  return left.isNegative() ? fin(0) : left;
}

/** The rule of a part on a credit purchase, under its lock: a payment in rials to the same supplier, up to what is left */
export async function lockAndCheckCreditPurchasePart(
  tx: DbExecutor,
  source: { direction: 'receipt' | 'payment'; partyType: string; partyId: number | null; partyName: string; currency: string },
  part: { creditPurchaseId: number; amount: DecimalValue },
): Promise<void> {
  const purchase = await lockCreditPurchase(tx, part.creditPurchaseId);
  if (!purchase || purchase.status !== 'active') {
    throw new ValidationError(`خرید نسیه شماره ${formatPersianNumber(part.creditPurchaseId)} یافت نشد یا ابطال شده است.`, undefined, 'TREASURY_DOCUMENT_INVALID');
  }
  if (source.direction !== 'payment' || source.partyType !== 'supplier' || Number(source.partyId) !== purchase.supplierId) {
    throw new ValidationError(`خرید نسیهٔ «${titleOf(purchase)}» فقط با پرداخت به تأمین‌کنندهٔ خودش تسویه می‌شود، نه «${source.partyName.trim()}».`, undefined, 'TREASURY_DOCUMENT_PARTY_MISMATCH');
  }
  const currency = (source.currency || 'IRR').trim().toUpperCase();
  if (currency !== 'IRR') {
    throw new ValidationError(`خرید نسیهٔ «${titleOf(purchase)}» ریالی است و با پول ${currency} تسویه نمی‌شود.`, undefined, 'TREASURY_DOCUMENT_CURRENCY_MISMATCH');
  }
  const left = await creditPurchaseRemaining(tx, purchase);
  if (fin(part.amount).round(4).greaterThan(left)) {
    throw new ValidationError(
      `مبلغ ${formatPersianNumber(fin(part.amount).toNumber())} از ماندهٔ خرید نسیهٔ «${titleOf(purchase)}» (${formatPersianNumber(left.toNumber())}) بیشتر است؛ مازاد را علی‌الحساب بگذارید.`,
      { remaining: left.toNumber() },
      'TREASURY_AMOUNT_EXCEEDS_DOCUMENT_REMAINING',
    );
  }
}

export interface OpenCreditPurchase { purchase: CreditPurchaseRow; settled: FinancialDecimal; remaining: FinancialDecimal }

/** The live credit purchases of a supplier, oldest first, with what is paid and left of each (also those paid in full) */
export async function creditPurchasesOf(db: DbExecutor, supplierId: number, filter: { referenceKeys?: readonly string[]; until?: string } = {}): Promise<OpenCreditPurchase[]> {
  if (filter.referenceKeys?.length === 0) return [];
  const rows = await db.select().from(creditPurchases)
    .where(and(
      eq(creditPurchases.supplierId, supplierId),
      eq(creditPurchases.status, 'active'),
      filter.referenceKeys ? inArray(creditPurchases.referenceKey, [...filter.referenceKeys]) : undefined,
      filter.until ? lte(creditPurchases.date, filter.until) : undefined,
    ))
    .orderBy(asc(creditPurchases.date), asc(creditPurchases.id));
  const settled = await settledOfCreditPurchases(db, rows.map(r => r.id));
  return rows.map(purchase => {
    const paid = settled.get(purchase.id) ?? fin(0);
    const left = fin(purchase.amount).subtract(paid).round(4);
    return { purchase, settled: paid, remaining: left.isNegative() ? fin(0) : left };
  });
}

/** The live parts put on these purchases, newest first, with where each comes from */
export async function creditPurchaseParts(db: DbExecutor, ids: readonly number[]): Promise<Array<SettlementAllocationView & { creditPurchaseId: number }>> {
  if (ids.length === 0) return [];
  const day = (column: unknown): SQL<string> => sql<string>`left(${column}::text, 10)`;
  const rows = await db.select({
    id: settlementAllocations.id,
    creditPurchaseId: settlementAllocations.creditPurchaseId,
    reference: creditPurchases.reference,
    amount: settlementAllocations.amount,
    treasuryId: settlementAllocations.treasuryTransactionId,
    transactionNumber: treasuryTransactions.transactionNumber,
    treasuryDate: day(treasuryTransactions.date),
    method: treasuryTransactions.method,
    chequeId: settlementAllocations.chequeId,
    chequeNumber: cheques.chequeNumber,
    chequeDate: day(cheques.issueDate),
    chequeStatus: cheques.status,
    expenseId: settlementAllocations.colleagueExpenseId,
    expenseDate: colleagueExpenses.date,
    colleagueName: personnel.fullName,
    voucherNumber: journalVouchers.voucherNumber,
  }).from(settlementAllocations)
    .innerJoin(creditPurchases, eq(creditPurchases.id, settlementAllocations.creditPurchaseId))
    .leftJoin(treasuryTransactions, eq(treasuryTransactions.id, settlementAllocations.treasuryTransactionId))
    .leftJoin(cheques, eq(cheques.id, settlementAllocations.chequeId))
    .leftJoin(colleagueExpenses, eq(colleagueExpenses.id, settlementAllocations.colleagueExpenseId))
    .leftJoin(personnel, eq(personnel.id, colleagueExpenses.personnelId))
    .leftJoin(journalVouchers, eq(journalVouchers.id, colleagueExpenses.voucherId))
    .where(and(inArray(settlementAllocations.creditPurchaseId, [...ids]), liveAllocationCondition))
    .orderBy(desc(settlementAllocations.id));
  return rows.map(r => {
    const base = {
      id: r.id, documentId: null, creditPurchaseId: Number(r.creditPurchaseId), amount: fin(r.amount).toNumber(),
      refNumber: creditPurchaseTitle({ id: Number(r.creditPurchaseId), reference: r.reference }),
    };
    if (r.treasuryId !== null) return { ...base, source: 'treasury' as const, sourceId: r.treasuryId, sourceNumber: r.transactionNumber ?? '', date: r.treasuryDate ?? '', status: r.method ?? '' };
    if (r.chequeId !== null) return { ...base, source: 'cheque' as const, sourceId: r.chequeId, sourceNumber: r.chequeNumber ?? '', date: r.chequeDate ?? '', status: r.chequeStatus ?? '' };
    return { ...base, source: 'colleague_expense' as const, sourceId: Number(r.expenseId), sourceNumber: String(r.voucherNumber ?? ''), date: r.expenseDate ?? '', status: r.colleagueName ?? '' };
  });
}
