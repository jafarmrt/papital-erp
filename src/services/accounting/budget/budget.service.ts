import { eq, sql } from 'drizzle-orm';
import { orm, type DbTransaction } from '../../../db/drizzle.js';
import { budgetAmounts, budgets } from '../../../db/schema.js';
import { ConflictError, ValidationError } from '../../../errors/customErrors.js';
import {
  BUDGET_MONTHS, BUDGET_PAST_MONTHS, budgetMonthLabel, budgetRowKey, type BudgetCell, type BudgetPast, type BudgetReport, type BudgetRow,
} from '../../../lib/accounting/budget.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { businessTodayIsoDate } from '../../../lib/businessClock.js';
import { fin } from '../../../lib/financialDecimal.js';
import { money } from '../../../lib/money.js';
import { periodBuckets, periodKeyOf, unitRange, type PeriodBucket } from '../../../lib/reports/reportPeriods.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { jalaliToGregorian } from '../../../utils/dateUtils.js';
import { toPersianDigits } from '../../../utils/persianNumber.js';
import { readUncountedDrafts } from '../uncountedDrafts.js';
import { readMonthlyActuals, readMonthlyPurchases } from './budgetActuals.js';
import { readExpenseKinds } from './expenseKinds.js';

/**
 * v12: the budget of a year beside the actual figures, its saving, and the past months its first numbers can come from. A
 * budget is read by this report only; no service that pays or posts asks for it.
 */
const BUDGET_ENTITY = 'بودجه';
const SALES_NAME = 'فروش';
const PURCHASE_NAME = 'خرید کالا و مواد';

export interface BudgetActor {
  userId?: number;
  username?: string;
  userFullName?: string;
  ipAddress?: string;
}

/** the twelve months of a Jalali year */
export function monthsOfYear(year: number): PeriodBucket[] {
  const [gy, gm, gd] = jalaliToGregorian(year, 1, 1);
  const range = unitRange(`${gy}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`, 'year');
  const buckets = range ? periodBuckets(range, 'month') : null;
  if (buckets?.length !== BUDGET_MONTHS) throw new ValidationError('سال درست نیست.', { field: 'year' });
  return buckets;
}

/** 1 to 12 inside the year, 0 before it and 13 after it */
export async function currentMonthOf(year: number): Promise<number> {
  const [thisYear, month] = periodKeyOf(await businessTodayIsoDate(), 'month').split('/').map(Number);
  if (thisYear === year) return month;
  return thisYear < year ? 0 : BUDGET_MONTHS + 1;
}

const cellKey = (cell: Pick<BudgetCell, 'kind' | 'accountId' | 'month'>) => `${budgetRowKey(cell)}:${cell.month}`;

export async function budgetReport(year: number, { includeDrafts }: { includeDrafts: boolean }): Promise<BudgetReport> {
  const months = monthsOfYear(year);
  const chart = await readExpenseKinds();
  const [[saved], amounts, actuals, purchases, drafts, currentMonth] = await Promise.all([
    orm.select().from(budgets).where(eq(budgets.year, year)),
    orm.select().from(budgetAmounts).where(eq(budgetAmounts.year, year)),
    readMonthlyActuals(chart, months, includeDrafts),
    readMonthlyPurchases(months),
    readUncountedDrafts({ startDate: months[0].from, endDate: months[BUDGET_MONTHS - 1].to, includeDrafts }),
    currentMonthOf(year),
  ]);
  const planned = new Map(amounts.map(row => [cellKey(row as BudgetCell), row.amount]));
  const budgetOf = (kind: BudgetRow['kind'], accountId: number | null) =>
    months.map((_, index) => planned.get(cellKey({ kind, accountId, month: index + 1 }))?.round(4).toString() ?? null);
  const nothing = months.map(() => '0');

  const rows: BudgetRow[] = [
    { kind: 'sales', accountId: null, code: '', name: SALES_NAME, active: true, budget: budgetOf('sales', null), actual: actuals.sales },
    ...chart.kinds.map((account): BudgetRow => ({
      kind: 'expense', accountId: account.id, code: account.code, name: account.name, active: account.isActive !== 0,
      budget: budgetOf('expense', account.id), actual: actuals.expenses.get(account.id) ?? nothing,
    })),
    { kind: 'purchase', accountId: null, code: '', name: PURCHASE_NAME, active: true, budget: budgetOf('purchase', null), actual: purchases.amounts },
  ];
  return {
    year,
    version: saved?.version ?? 0,
    updatedAt: saved?.updatedAt ?? null,
    updatedByName: saved?.updatedByName ?? '',
    currentMonth,
    includeDrafts,
    drafts,
    unconvertedPurchases: purchases.unconverted,
    rows,
  };
}

/**
 * The whole months before the one today is in, those with a sale, an expense or a purchase, drafts counted: most vouchers
 * wait for an approval for weeks, and a first number that leaves them out would be far too low.
 */
export async function budgetPast(): Promise<BudgetPast> {
  const today = await businessTodayIsoDate();
  const first = unitRange(today, 'month', -BUDGET_PAST_MONTHS);
  const last = unitRange(today, 'month', -1);
  const buckets = first && last ? periodBuckets({ from: first.from, to: last.to }, 'month') : null;
  if (!buckets) return { months: [], rows: [] };
  const chart = await readExpenseKinds();
  const [actuals, purchases] = await Promise.all([readMonthlyActuals(chart, buckets, true), readMonthlyPurchases(buckets)]);
  const rows: BudgetPast['rows'] = [
    { kind: 'sales', accountId: null, actual: actuals.sales },
    ...[...actuals.expenses].map(([accountId, actual]) => ({ kind: 'expense' as const, accountId, actual })),
    { kind: 'purchase', accountId: null, actual: purchases.amounts },
  ];
  const filled = buckets.map((_, index) => index).filter(index => rows.some(row => !fin(row.actual[index]).isZero()));
  return { months: filled.map(index => buckets[index].key), rows: rows.map(row => ({ ...row, actual: filled.map(index => row.actual[index]) })) };
}

/** the row of the year, locked to the end of the transaction; a year without a budget gets its row here */
async function lockBudget(tx: DbTransaction, year: number, expectedVersion: number): Promise<number> {
  const [made] = await tx.insert(budgets).values({ year }).onConflictDoNothing().returning({ year: budgets.year });
  const [row] = await tx.select().from(budgets).where(eq(budgets.year, year)).for('update');
  const version = made ? 0 : row.version;
  if (version !== expectedVersion) {
    throw new ConflictError(
      `بودجهٔ ${toPersianDigits(String(year))} را در این فاصله کس دیگری ذخیره کرده است. صفحه را تازه کنید و تغییرهای خود را دوباره بنویسید.`,
      { currentVersion: version }, 'OCC_CONFLICT',
    );
  }
  return version;
}

export async function saveBudget(year: number, change: { version: number; cells: BudgetCell[] }, by: BudgetActor): Promise<{ version: number }> {
  monthsOfYear(year);
  const cells = new Map(change.cells.map(cell => [cellKey(cell), cell]));
  if (cells.size !== change.cells.length) throw new ValidationError('یک ماه از یک ردیف دو بار آمده است.', { field: 'cells' }, 'BUDGET_CELL_TWICE');

  return idempotentTransaction(async (tx) => {
    const version = await lockBudget(tx, year, change.version);
    const held = new Map((await tx.select().from(budgetAmounts).where(eq(budgetAmounts.year, year))).map(row => [cellKey(row as BudgetCell), row]));
    const { kinds } = await readExpenseKinds(tx);
    const names = new Map(kinds.map(account => [account.id, `${account.name} (${account.code})`]));
    const before: Record<string, string | null> = {};
    const after: Record<string, string | null> = {};

    for (const [key, cell] of cells) {
      const row = held.get(key);
      // a row whose account has left the expenses keeps its past budget, and its amounts can still be taken off
      if (cell.kind === 'expense' && !names.has(cell.accountId ?? 0) && !(row && cell.amount === null)) {
        throw new ValidationError('حساب این ردیف از حساب‌های هزینه نیست؛ صفحه را تازه کنید.', { accountId: cell.accountId }, 'BUDGET_ACCOUNT_INVALID');
      }
      const amount = cell.amount === null ? null : money(cell.amount);
      const same = row?.amount ? amount !== null && row.amount.equals(amount) : amount === null;
      if (same) continue;
      if (row) await tx.update(budgetAmounts).set({ amount }).where(eq(budgetAmounts.id, row.id));
      else await tx.insert(budgetAmounts).values({ year, month: cell.month, kind: cell.kind, accountId: cell.accountId, amount });
      const rowName = cell.kind === 'sales' ? SALES_NAME : cell.kind === 'purchase' ? PURCHASE_NAME : names.get(cell.accountId ?? 0) ?? `حساب ${cell.accountId}`;
      const label = `${rowName}، ${budgetMonthLabel(year, cell.month)}`;
      before[label] = row?.amount?.toString() ?? null;
      after[label] = amount?.toString() ?? null;
    }
    const changed = Object.keys(after).length;
    if (changed === 0) throw new ValidationError('هیچ مبلغی عوض نشده است.', undefined, 'BUDGET_UNCHANGED');

    await tx.update(budgets).set({
      version: version + 1, updatedById: by.userId ?? null, updatedByName: by.userFullName || by.username || '', updatedAt: sql`now()`,
    }).where(eq(budgets.year, year));
    await logActivity({
      tx, userId: by.userId, username: by.username, userFullName: by.userFullName, ipAddress: by.ipAddress,
      action: 'UPDATE',
      entity: BUDGET_ENTITY,
      entityId: String(year),
      description: `ذخیرهٔ بودجهٔ سال ${toPersianDigits(String(year))} (${toPersianDigits(String(changed))} مبلغ)`,
      details: { before, after },
    });
    return { version: version + 1 };
  });
}
