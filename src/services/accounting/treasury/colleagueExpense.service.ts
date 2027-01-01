import { and, desc, eq, inArray } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { accounts, colleagueExpenseLines, colleagueExpenses, customers, journalVouchers, personnel, productionProjects, settlementAllocations } from '../../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { money } from '../../../lib/money.js';
import { toLatinDigits } from '../../../lib/numericInput.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { validateLockOrder, LockHierarchyLevel } from '../../../lib/lockOrder.js';
import { pettyCashLineAmount, pettyCashStatementError, type PettyCashLineInput } from '../../../lib/treasury/pettyCash.js';
import { colleagueExpenseLineDescription, type ColleagueExpense, type ColleagueExpenseList } from '../../../lib/treasury/colleagueExpense.js';
import { idempotentTransactionIn } from '../../../middleware/idempotency.js';
import { lockAdvancePersonnel } from './advanceVoidGuard.js';
import { assertPurchaseAccounts } from './pettyCashExpense.service.js';
import { colleagueAccountBalance } from './colleagueAccountBalance.js';
import type { TreasuryAuditActor } from './treasuryAudit.js';
import { resolveTreasuryWriteDate } from './treasuryDate.js';
import { TreasuryTransactionService } from './treasuryTransaction.service.js';
import { assertProjectOnExpense, expenseLineDetail, projectTitleOf, resolveExpenseProjects } from './expenseProject.js';

/**
 * v11 (the 1405 replay, tool 4; owner's decisions 7 Aban 1405): an expense a colleague paid for the company from their own
 * pocket. No money moves, so there is no treasury row: its draft voucher debits each line's account (an expense or cost account,
 * or, v12 request 20, a fixed asset; never a control account) and credits the colleague's running account (mapped colleague current account, 3208, a
 * control account) on their detail. Petty cash given to the colleague or a payback is a treasury payment «حساب جاری همکار»
 * (debit), money they hand back a receipt of it (credit), so the account may stand on either side. VAT, seller and invoice
 * number are never required, as on a petty cash statement. The record and its lines stay in `colleague_expenses` /
 * `colleague_expense_lines`; the voucher is sourced (`VOUCHER_HAS_SOURCE`) and changes only by voiding the record: a draft
 * voucher is soft-deleted, an approved one reversed (`voidSourceVoucher`). The colleague's row is locked (level 30) first.
 *
 * v12 request 20: a supplier's recorded debt a colleague paid (`colleaguePurchase.service.ts`) is a row of the same tables with
 * its `supplier_id`: one line on the trade payables account, and the parts of `settlement_allocations` it settles; its void
 * takes both back.
 */

const CURRENCY = 'IRR';

export interface ColleagueExpenseInput {
  personnelId: number;
  date?: string;
  description?: string;
  lines: PettyCashLineInput[];
  /** the scans of the receipts, kept on the voucher */
  attachments?: unknown[];
  userId?: number;
  username?: string;
  audit?: TreasuryAuditActor;
}

/** Locks the colleague; a void also takes a colleague deleted since (their expense can still turn out wrong). */
export async function lockColleague(tx: DbExecutor, personnelId: number, options: { allowDeleted?: boolean } = {}): Promise<{ id: number; name: string }> {
  await lockAdvancePersonnel(tx, personnelId);
  const [row] = await tx.select({ id: personnel.id, name: personnel.fullName }).from(personnel)
    .where(options.allowDeleted ? eq(personnel.id, personnelId) : and(eq(personnel.id, personnelId), eq(personnel.isDeleted, 0)));
  if (!row) throw new NotFoundError('همکار یافت نشد یا حذف شده است.', undefined, 'COLLEAGUE_EXPENSE_PERSONNEL_INVALID');
  return row;
}

async function currentAccount(tx: DbExecutor) {
  const account = await TreasuryTransactionService.colleagueCurrentAccount(tx);
  if (!account) {
    throw new NotFoundError('حساب «حساب جاری همکاران» در نگاشت حساب‌ها پیدا نشد؛ آن را در تنظیمات حسابداری تعیین کنید.', undefined, 'COLLEAGUE_EXPENSE_ACCOUNT_MISSING');
  }
  return account;
}

/** Records the expense; inside the history import's transaction a savepoint of it, otherwise its own transaction. */
export async function createColleagueExpense(input: ColleagueExpenseInput, executor?: DbExecutor): Promise<ColleagueExpense> {
  const statementError = pettyCashStatementError(input.lines);
  if (statementError) throw new ValidationError(statementError, undefined, 'COLLEAGUE_EXPENSE_LINES_INVALID');
  if (!Number.isInteger(input.personnelId) || input.personnelId <= 0) {
    throw new ValidationError('همکاری را که هزینه را پرداخته از فهرست انتخاب کنید.', undefined, 'COLLEAGUE_EXPENSE_PERSONNEL_INVALID');
  }
  const lines = input.lines.map((line, i) => ({
    lineNo: i + 1,
    accountId: Number(line.accountId),
    amount: fin(pettyCashLineAmount(line.amount)).round(4),
    description: (line.description ?? '').trim(),
    sellerName: (line.sellerName ?? '').trim(),
    invoiceNumber: toLatinDigits(line.invoiceNumber ?? '').trim(),
    projectId: line.projectId ?? null,
    costCenterId: line.costCenterId ?? null,
  }));
  const date = await resolveTreasuryWriteDate(input.date, 'تاریخ هزینه');
  const description = (input.description ?? '').trim();

  return await idempotentTransactionIn(executor, async (tx) => {
    validateLockOrder([
      { name: 'personnel', hierarchyLevel: LockHierarchyLevel.PARTIES },
      { name: 'journalVoucher', hierarchyLevel: LockHierarchyLevel.JOURNAL_VOUCHERS },
    ]);
    const accountsById = await assertPurchaseAccounts(tx, lines.map(l => l.accountId));
    assertProjectOnExpense(lines, accountsById);
    // the projects before the colleague, as the history import and a work log lock them
    const projects = await resolveExpenseProjects(tx, lines.map(l => l.projectId));
    const colleague = await lockColleague(tx, input.personnelId);
    return postColleagueExpense(tx, {
      colleague,
      date,
      description,
      voucherDescription: description || `هزینهٔ پرداختی ${colleague.name} از جیب خود`,
      logText: `ثبت هزینهٔ پرداختی ${colleague.name}`,
      supplier: null,
      lines: lines.map(line => ({
        ...line,
        account: accountsById.get(line.accountId) ?? { code: '', name: '' },
        detail: expenseLineDetail(projects.get(line.projectId ?? 0)),
        projectTitle: projectTitleOf(projects.get(line.projectId ?? 0)),
      })),
    }, input);
  });
}

type ExpenseLineDetail = ReturnType<typeof expenseLineDetail> | { detailedType: string; detailedId: number; detailedName: string };

/** What a colleague paid, checked and with its accounts and details found, under the colleague's lock */
export interface ColleagueExpensePosting {
  colleague: { id: number; name: string };
  date: string;
  description: string;
  voucherDescription: string;
  logText: string;
  /** the supplier whose recorded debt was paid, or null for an expense or equipment */
  supplier: { id: number; name: string } | null;
  lines: Array<{
    lineNo: number;
    accountId: number;
    account: { code: string; name: string };
    detail: ExpenseLineDetail;
    amount: FinancialDecimal;
    description: string;
    sellerName: string;
    invoiceNumber: string;
    projectId: number | null;
    projectTitle: string;
    /** v12: on the voucher row only */
    costCenterId?: number | null;
  }>;
}

/** The draft voucher (the lines' accounts against the colleague's running account), the record, its lines and its activity row */
export async function postColleagueExpense(
  tx: DbExecutor,
  posting: ColleagueExpensePosting,
  actor: Pick<ColleagueExpenseInput, 'attachments' | 'userId' | 'username' | 'audit'>,
): Promise<ColleagueExpense> {
  const { colleague, date, description, lines, supplier } = posting;
  const total = lines.reduce((sum, line) => sum.add(line.amount), fin(0)).round(4);
  const payable = await currentAccount(tx);
  const voucher = await TreasuryTransactionService.createDebtVoucher('colleague_expense', {
    date,
    description: posting.voucherDescription,
    currency: CURRENCY,
    attachments: actor.attachments,
    userId: actor.userId,
    username: actor.username,
    items: [
      ...lines.map(line => ({
        accountId: line.accountId,
        ...line.detail,
        costCenterId: line.costCenterId,
        debit: line.amount,
        credit: 0,
        currency: CURRENCY,
        exchangeRate: 1,
        description: colleagueExpenseLineDescription(colleague.name, line),
      })),
      {
        accountId: payable.id,
        detailedType: 'personnel',
        detailedId: colleague.id,
        detailedName: colleague.name,
        debit: 0,
        credit: total,
        currency: CURRENCY,
        exchangeRate: 1,
        description: posting.voucherDescription,
      },
    ],
  }, tx);
  const [row] = await tx.insert(colleagueExpenses).values({
    personnelId: colleague.id,
    supplierId: supplier?.id ?? null,
    date,
    description,
    total: money(total),
    voucherId: voucher.id,
    createdById: actor.userId || null,
  }).returning();
  await tx.insert(colleagueExpenseLines).values(lines.map(line => ({
    colleagueExpenseId: row.id,
    lineNo: line.lineNo,
    accountId: line.accountId,
    amount: money(line.amount),
    description: line.description,
    sellerName: line.sellerName,
    invoiceNumber: line.invoiceNumber,
    projectId: line.projectId,
  })));
  const created: ColleagueExpense = {
    id: row.id,
    personnelId: colleague.id,
    personnelName: colleague.name,
    supplierName: supplier?.name ?? null,
    date,
    description,
    total: total.toNumber(),
    status: 'active',
    voucherId: voucher.id,
    voucherNumber: Number(voucher.voucherNumber),
    voucherStatus: voucher.status ?? 'draft',
    lines: lines.map(line => ({
      lineNo: line.lineNo,
      accountId: line.accountId,
      accountCode: line.account.code,
      accountName: line.account.name,
      amount: line.amount.toNumber(),
      description: line.description,
      sellerName: line.sellerName,
      invoiceNumber: line.invoiceNumber,
      projectId: line.projectId,
      projectTitle: line.projectTitle,
    })),
  };
  await logActivity({
    tx,
    req: actor.audit?.req,
    userId: actor.userId,
    username: actor.username,
    userFullName: actor.audit?.userFullName,
    action: 'CREATE',
    entity: 'colleague_expense',
    entityId: String(row.id),
    description: `${posting.logText} به مبلغ ${total.toNumber().toLocaleString('fa-IR')} ریال`,
    details: { before: null, after: created },
  });
  return created;
}

/** Voids the expense: its draft voucher is soft-deleted, an approved one reversed today (the running account may go either side). */
export async function voidColleagueExpense(id: number, params: { reason: string; userId?: number; username?: string; audit?: TreasuryAuditActor }): Promise<{ id: number; status: 'voided'; voucherAction: 'deleted' | 'reversed' }> {
  const reason = (params.reason ?? '').trim();
  if (!reason) throw new ValidationError('دلیل ابطال را بنویسید.', undefined, 'COLLEAGUE_EXPENSE_VOID_REASON');
  return await idempotentTransactionIn(undefined, async (tx) => {
    const [peek] = await tx.select({ personnelId: colleagueExpenses.personnelId }).from(colleagueExpenses).where(eq(colleagueExpenses.id, id));
    if (!peek) throw new NotFoundError('هزینهٔ پرداختی همکار یافت نشد.');
    const colleague = await lockColleague(tx, peek.personnelId, { allowDeleted: true });
    const [row] = await tx.select().from(colleagueExpenses).where(eq(colleagueExpenses.id, id)).for('update');
    if (row.status !== 'active') throw new ConflictError('این هزینه پیش‌تر ابطال شده است.', undefined, 'COLLEAGUE_EXPENSE_ALREADY_VOIDED');
    let voucherAction: 'deleted' | 'reversed' = 'deleted';
    if (row.voucherId) {
      const voided = await TreasuryTransactionService.voidDebtVoucher({
        voucherId: row.voucherId,
        reason: `ابطال هزینهٔ پرداختی ${colleague.name}: ${reason}`,
        userId: params.userId,
        username: params.username,
        externalTx: tx,
      });
      voucherAction = voided.action;
    }
    // request 20: the supplier's receipts and credit purchases it settled owe their amounts again
    await tx.update(settlementAllocations).set({ isDeleted: 1 })
      .where(and(eq(settlementAllocations.colleagueExpenseId, id), eq(settlementAllocations.isDeleted, 0)));
    await tx.update(colleagueExpenses).set({
      status: 'voided', voidReason: reason, voidedAt: new Date().toISOString(), voidedById: params.userId || null,
    }).where(eq(colleagueExpenses.id, id));
    await logActivity({
      tx,
      req: params.audit?.req,
      userFullName: params.audit?.userFullName,
      action: 'DELETE',
      entity: 'colleague_expense',
      entityId: String(id),
      description: `ابطال هزینهٔ پرداختی ${colleague.name} به مبلغ ${Number(row.total).toLocaleString('fa-IR')} ریال: ${reason}`,
      details: { before: { status: row.status }, after: { status: 'voided', voucherAction } },
    });
    return { id, status: 'voided', voucherAction };
  });
}

/** The latest expenses paid by colleagues (one colleague's, when given), newest first, with each colleague's running account now. */
export async function listColleagueExpenses(filters: { personnelId?: number; limit?: number } = {}): Promise<ColleagueExpenseList> {
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 500);
  const rows = await orm.select({
    id: colleagueExpenses.id, personnelId: colleagueExpenses.personnelId, personnelName: personnel.fullName, supplierName: customers.name, date: colleagueExpenses.date,
    description: colleagueExpenses.description, total: colleagueExpenses.total, status: colleagueExpenses.status, voucherId: colleagueExpenses.voucherId,
    voucherNumber: journalVouchers.voucherNumber, voucherStatus: journalVouchers.status,
  }).from(colleagueExpenses)
    .innerJoin(personnel, eq(personnel.id, colleagueExpenses.personnelId))
    .leftJoin(customers, eq(customers.id, colleagueExpenses.supplierId))
    .leftJoin(journalVouchers, eq(journalVouchers.id, colleagueExpenses.voucherId))
    .where(filters.personnelId ? eq(colleagueExpenses.personnelId, filters.personnelId) : undefined)
    .orderBy(desc(colleagueExpenses.date), desc(colleagueExpenses.id))
    .limit(limit);
  const ids = rows.map(r => r.id);
  const lineRows = ids.length === 0 ? [] : await orm.select({
    colleagueExpenseId: colleagueExpenseLines.colleagueExpenseId, lineNo: colleagueExpenseLines.lineNo, accountId: colleagueExpenseLines.accountId,
    accountCode: accounts.code, accountName: accounts.name, amount: colleagueExpenseLines.amount, description: colleagueExpenseLines.description,
    sellerName: colleagueExpenseLines.sellerName, invoiceNumber: colleagueExpenseLines.invoiceNumber,
    projectId: colleagueExpenseLines.projectId, projectCode: productionProjects.projectCode, projectName: productionProjects.title,
  }).from(colleagueExpenseLines)
    .innerJoin(accounts, eq(accounts.id, colleagueExpenseLines.accountId))
    .leftJoin(productionProjects, eq(productionProjects.id, colleagueExpenseLines.projectId))
    .where(inArray(colleagueExpenseLines.colleagueExpenseId, ids)).orderBy(colleagueExpenseLines.colleagueExpenseId, colleagueExpenseLines.lineNo);
  const account = await TreasuryTransactionService.colleagueCurrentAccount();
  const people = new Map(rows.map(r => [r.personnelId, r.personnelName]));
  const owed = account ? await Promise.all([...people].map(async ([personnelId, personnelName]) => ({
    personnelId, personnelName, owed: (await colleagueAccountBalance(orm, account.id, personnelId)).toNumber(),
  }))) : [];
  return {
    rows: rows.map(r => ({
      id: r.id, personnelId: r.personnelId, personnelName: r.personnelName, supplierName: r.supplierName, date: r.date, description: r.description,
      total: Number(r.total), status: r.status === 'voided' ? 'voided' : 'active', voucherId: r.voucherId,
      voucherNumber: r.voucherNumber == null ? null : Number(r.voucherNumber), voucherStatus: r.voucherStatus ?? null,
      lines: lineRows.filter(l => l.colleagueExpenseId === r.id).map(l => ({
        lineNo: l.lineNo, accountId: l.accountId, accountCode: l.accountCode, accountName: l.accountName, amount: Number(l.amount),
        description: l.description, sellerName: l.sellerName, invoiceNumber: l.invoiceNumber,
        projectId: l.projectId, projectTitle: l.projectCode ? projectTitleOf({ code: l.projectCode, title: l.projectName ?? '' }) : '',
      })),
    })),
    owed,
  };
}
