import { and, desc, eq, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { accounts, cheques, creditPurchases, customers, journalVouchers, productionProjects, settlementAllocations, treasuryTransactions } from '../../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { fin } from '../../../lib/financialDecimal.js';
import { purchaseRefKeys } from '../../../lib/treasury/purchaseRef.js';
import { LockHierarchyLevel, validateLockOrder } from '../../../lib/lockOrder.js';
import { money } from '../../../lib/money.js';
import { creditPurchaseProblem, creditPurchaseTitle, type CreditPurchase, type CreditPurchaseList } from '../../../lib/treasury/creditPurchase.js';
import { idempotentTransactionIn } from '../../../middleware/idempotency.js';
import { formatPersianCode, formatPersianNumber } from '../../../utils/persianNumber.js';
import { creditPurchaseParts, lockCreditPurchase, settledOfCreditPurchases } from './creditPurchaseSettlement.js';
import { assertProjectOnExpense, expenseLineDetail, projectTitleOf, resolveExpenseProjects } from './expenseProject.js';
import { liveAllocationCondition } from './liveAllocations.js';
import { assertPurchaseAccounts } from './pettyCashExpense.service.js';
import { lockPaymentsOfCreditPurchases, settleCreditPurchaseFromPayments, type SettledAdvance } from './purchaseAdvances.js';
import { assertSettlementOutsideClosedYears } from './settlementClosedYear.js';
import type { TreasuryAuditActor } from './treasuryAudit.js';
import { resolveTreasuryWriteDate } from './treasuryDate.js';
import { resolveTreasuryPartyName } from './treasuryLinks.js';
import { TreasuryTransactionService } from './treasuryTransaction.service.js';

/**
 * v12 request 20: a purchase on credit that no warehouse receipt records (freight, a service, a piece of equipment). No money
 * moves, so there is no treasury row: its draft voucher debits the account of the purchase (with its project) and credits the
 * supplier. It is always in rials, as a petty cash statement is. Payments settle it like a document
 * (`creditPurchaseSettlement.ts`); one with a number is settled at once from the earlier payments that named the same number.
 * Goods that came into the warehouse are not recorded here: their receipt already made the debt.
 *
 * It is changed only by voiding it: the draft voucher is soft-deleted, an approved one reversed, and the money of the payments
 * on it goes back on account in the same transaction.
 */
export interface CreditPurchaseInput {
  supplierId: number;
  date?: string;
  reference?: string;
  accountId: number;
  projectId?: number | null;
  /** v12: on the voucher row of the purchase */
  costCenterId?: number | null;
  amount: number | string;
  description?: string;
  attachments?: unknown[];
  userId?: number;
  username?: string;
  audit?: TreasuryAuditActor;
}

const CURRENCY = 'IRR';
export const CREDIT_PURCHASE_LIST_DEFAULT = 100;

export async function createCreditPurchase(input: CreditPurchaseInput, executor?: DbExecutor): Promise<CreditPurchase & { settledFrom: SettledAdvance[] }> {
  const problem = creditPurchaseProblem(input);
  if (problem) throw new ValidationError(problem, undefined, 'CREDIT_PURCHASE_INVALID');
  const amount = fin(input.amount);
  const reference = (input.reference ?? '').trim();
  const [referenceKey = ''] = purchaseRefKeys(reference);
  const description = (input.description ?? '').trim();
  const projectId = input.projectId || null;
  const date = await resolveTreasuryWriteDate(input.date, 'تاریخ خرید');

  return idempotentTransactionIn(executor, async (tx) => {
    const supplierName = String(await resolveTreasuryPartyName(tx, 'supplier', input.supplierId));
    const account = (await assertPurchaseAccounts(tx, [input.accountId])).get(input.accountId);
    if (!account) throw new NotFoundError('حساب خرید پیدا نشد.');
    assertProjectOnExpense([{ accountId: input.accountId, projectId }], new Map([[input.accountId, account]]));
    const project = (await resolveExpenseProjects(tx, [projectId])).get(projectId ?? 0);
    const payable = await TreasuryTransactionService.supplierPayableAccount(tx);
    if (!payable) {
      throw new NotFoundError('حساب «حساب‌های پرداختنی تجاری» در نگاشت حساب‌ها پیدا نشد؛ آن را در تنظیمات حسابداری تعیین کنید.', undefined, 'CREDIT_PURCHASE_ACCOUNT_MISSING');
    }
    const numbered = { supplierId: input.supplierId, refs: referenceKey ? [referenceKey] : [] };
    // before the voucher takes its number: the void of a payment takes its row and then a voucher number
    await lockPaymentsOfCreditPurchases(tx, [numbered]);

    const voucherText = [`خرید نسیه از ${supplierName}`, reference && `شمارهٔ ${reference}`, description].filter(Boolean).join('، ');
    const line = { currency: CURRENCY, exchangeRate: 1, description: voucherText };
    const voucher = await TreasuryTransactionService.createDebtVoucher('credit_purchase', {
      date,
      description: voucherText,
      currency: CURRENCY,
      attachments: input.attachments,
      userId: input.userId,
      username: input.username,
      items: [
        { ...line, accountId: input.accountId, ...expenseLineDetail(project), costCenterId: input.costCenterId, debit: amount, credit: 0 },
        { ...line, accountId: payable.id, detailedType: 'supplier', detailedId: input.supplierId, detailedName: supplierName, debit: 0, credit: amount },
      ],
    }, tx);
    const [row] = await tx.insert(creditPurchases).values({
      supplierId: input.supplierId, date, reference, referenceKey, accountId: input.accountId, projectId, amount: money(amount), description,
      voucherId: voucher.id, createdById: input.userId || null,
    }).returning();
    const title = creditPurchaseTitle(row);
    const actor = { userId: input.userId, username: input.username, userFullName: input.audit?.userFullName, req: input.audit?.req };
    const settledFrom = await settleCreditPurchaseFromPayments(tx, { ...numbered, id: row.id, amount, title }, actor);
    const settled = settledFrom.reduce((sum, part) => sum.add(part.amount), fin(0));
    const created: CreditPurchase = {
      id: row.id, supplierId: input.supplierId, supplierName, date, reference,
      accountId: input.accountId, accountCode: account.code, accountName: account.name, projectId, projectTitle: projectTitleOf(project),
      amount: amount.toNumber(), settled: settled.toNumber(), remaining: amount.subtract(settled).toNumber(),
      description, status: 'active', voucherId: voucher.id, voucherNumber: Number(voucher.voucherNumber),
      parts: (await creditPurchaseParts(tx, [row.id])).map(({ creditPurchaseId: _of, ...part }) => part),
    };
    await logActivity({
      tx, ...actor, action: 'CREATE', entity: 'credit_purchase', entityId: String(row.id),
      description: `ثبت خرید نسیه از ${supplierName}${reference ? ` (شمارهٔ ${reference})` : ''} به مبلغ ${formatPersianNumber(amount.toNumber(), 4)} ریال`,
      details: { before: null, after: created },
    });
    return { ...created, settledFrom };
  });
}

/** Voids the purchase: its voucher is deleted or reversed, and the payments on it go back on account */
export async function voidCreditPurchase(id: number, params: { reason: string; userId?: number; username?: string; audit?: TreasuryAuditActor }): Promise<{ id: number; status: 'voided'; voucherAction: 'deleted' | 'reversed' }> {
  const reason = (params.reason ?? '').trim();
  if (!reason) throw new ValidationError('دلیل ابطال را بنویسید.', undefined, 'CREDIT_PURCHASE_VOID_REASON');
  return idempotentTransactionIn(undefined, async (tx) => {
    validateLockOrder([
      { name: 'creditPurchase', hierarchyLevel: LockHierarchyLevel.DOCUMENTS },
      { name: 'journalVoucher', hierarchyLevel: LockHierarchyLevel.JOURNAL_VOUCHERS },
    ]);
    const row = await lockCreditPurchase(tx, id);
    if (!row) throw new NotFoundError('خرید نسیه یافت نشد.');
    if (row.status !== 'active') throw new ConflictError('این خرید نسیه پیش‌تر ابطال شده است.', undefined, 'CREDIT_PURCHASE_ALREADY_VOIDED');
    const title = formatPersianCode(creditPurchaseTitle(row));
    const parts = await creditPurchaseParts(tx, [id]);
    const ofColleague = parts.filter(part => part.source === 'colleague_expense');
    if (ofColleague.length > 0) {
      // that voucher debits the supplier for this very purchase, so its money can't be left on account
      throw new ConflictError(
        `خرید نسیهٔ «${title}» با پول همکار (${ofColleague.map(part => part.status).join('، ')}) پرداخت شده است و باطل نمی‌شود. اول آن خرید را در «هزینهٔ پرداختی همکار» ابطال کنید.`,
        { colleagueExpenses: ofColleague.map(part => part.sourceId) }, 'CREDIT_PURCHASE_PAID_BY_COLLEAGUE',
      );
    }
    await assertPartsOutsideClosedYears(tx, id, title);
    let voucherAction: 'deleted' | 'reversed' = 'deleted';
    if (row.voucherId) {
      voucherAction = (await TreasuryTransactionService.voidDebtVoucher({
        voucherId: row.voucherId, reason: `ابطال خرید نسیهٔ ${title}: ${reason}`, userId: params.userId, username: params.username, externalTx: tx,
      })).action;
    }
    await tx.update(settlementAllocations).set({ isDeleted: 1 })
      .where(and(eq(settlementAllocations.creditPurchaseId, id), eq(settlementAllocations.isDeleted, 0)));
    await tx.update(creditPurchases).set({ status: 'voided', voidReason: reason, voidedAt: new Date().toISOString(), voidedById: params.userId || null })
      .where(eq(creditPurchases.id, id));
    await logActivity({
      tx, req: params.audit?.req, userId: params.userId, username: params.username, userFullName: params.audit?.userFullName,
      action: 'DELETE', entity: 'credit_purchase', entityId: String(id),
      description: `ابطال خرید نسیهٔ ${title}: ${reason}${parts.length > 0 ? `؛ پول ${parts.map(part => part.sourceNumber).join('، ')} دوباره علی‌الحساب شد` : ''}`,
      details: { before: { status: row.status, voucherId: row.voucherId, amount: fin(row.amount).toNumber(), parts }, after: { status: 'voided', reason, voucherAction, parts: [] } },
    });
    return { id, status: 'voided' as const, voucherAction };
  });
}

/** What a payment or cheque dated in a closed year settles does not change, so such a part keeps the purchase */
async function assertPartsOutsideClosedYears(tx: DbExecutor, id: number, title: string): Promise<void> {
  const sources = await tx.select({ day: sql<string>`left(COALESCE(${treasuryTransactions.date}::text, ${cheques.issueDate}::text), 10)`, number: sql<string>`COALESCE(${treasuryTransactions.transactionNumber}, ${cheques.chequeNumber})` })
    .from(settlementAllocations)
    .leftJoin(treasuryTransactions, eq(treasuryTransactions.id, settlementAllocations.treasuryTransactionId))
    .leftJoin(cheques, eq(cheques.id, settlementAllocations.chequeId))
    .where(and(eq(settlementAllocations.creditPurchaseId, id), liveAllocationCondition));
  for (const source of sources.sort((a, b) => a.day.localeCompare(b.day))) {
    await assertSettlementOutsideClosedYears(tx, { sourceDate: source.day, action: `برداشتن پرداخت «${source.number}» از خرید نسیهٔ «${title}»` });
  }
}

/** The purchases newest first, each with what is paid and left and the payments on it, and what is left of all live ones together */
export async function listCreditPurchases(filter: { supplierId?: number; limit?: number } = {}): Promise<CreditPurchaseList> {
  const ofSupplier = filter.supplierId ? eq(creditPurchases.supplierId, filter.supplierId) : undefined;
  const rows = await orm.select({
    purchase: creditPurchases, supplierName: customers.name, accountCode: accounts.code, accountName: accounts.name,
    projectTitle: productionProjects.title, voucherNumber: journalVouchers.voucherNumber,
  }).from(creditPurchases)
    .innerJoin(customers, eq(customers.id, creditPurchases.supplierId))
    .innerJoin(accounts, eq(accounts.id, creditPurchases.accountId))
    .leftJoin(productionProjects, eq(productionProjects.id, creditPurchases.projectId))
    .leftJoin(journalVouchers, eq(journalVouchers.id, creditPurchases.voucherId))
    .where(ofSupplier)
    .orderBy(desc(creditPurchases.date), desc(creditPurchases.id))
    .limit(filter.limit ?? CREDIT_PURCHASE_LIST_DEFAULT);
  const live = await orm.select({ id: creditPurchases.id, amount: creditPurchases.amount }).from(creditPurchases).where(and(eq(creditPurchases.status, 'active'), ofSupplier));
  const settled = await settledOfCreditPurchases(orm, live.map(p => p.id));
  const leftOf = (purchase: { id: number; amount: unknown }) => fin(purchase.amount as string).subtract(settled.get(purchase.id) ?? 0).round(4);
  const parts = await creditPurchaseParts(orm, rows.filter(r => r.purchase.status === 'active').map(r => r.purchase.id));
  return {
    totalRemaining: live.reduce((sum, p) => sum.add(leftOf(p)), fin(0)).toNumber(),
    rows: rows.map(({ purchase: p, ...names }) => ({
      id: p.id, supplierId: p.supplierId, supplierName: names.supplierName, date: p.date, reference: p.reference,
      accountId: p.accountId, accountCode: names.accountCode, accountName: names.accountName,
      projectId: p.projectId, projectTitle: names.projectTitle ?? '',
      amount: fin(p.amount).toNumber(),
      settled: p.status === 'active' ? (settled.get(p.id) ?? fin(0)).toNumber() : 0,
      remaining: p.status === 'active' ? leftOf(p).toNumber() : 0,
      description: p.description, status: p.status === 'voided' ? 'voided' : 'active',
      voucherId: p.voucherId, voucherNumber: names.voucherNumber === null ? null : Number(names.voucherNumber),
      parts: parts.filter(part => part.creditPurchaseId === p.id),
    })),
  };
}
