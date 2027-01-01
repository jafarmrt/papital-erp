import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { costCenters, journalVoucherItems } from '../../../db/schema.js';
import { ValidationError } from '../../../errors/customErrors.js';
import { toPersianDigits } from '../../../utils/persianNumber.js';
import { readExpenseKinds } from '../budget/expenseKinds.js';

/**
 * v12: the centre of a voucher row, checked where every voucher is written (`VoucherService`), so no form or import can put
 * one where the report would not count it: an existing centre, and only on an account that is a kind of expense.
 */
interface CenteredRow {
  accountId: number;
  costCenterId?: number | null;
}

export async function assertCostCenterRows(tx: DbExecutor, rows: readonly CenteredRow[]): Promise<void> {
  const named = rows.map((row, index) => ({ ...row, rowNo: index + 1 })).filter(row => row.costCenterId);
  if (named.length === 0) return;
  const ids = [...new Set(named.map(row => Number(row.costCenterId)))];
  const known = new Set((await tx.select({ id: costCenters.id }).from(costCenters).where(inArray(costCenters.id, ids))).map(row => row.id));
  const { kindOf } = await readExpenseKinds(tx);
  for (const row of named) {
    const at = `ردیف ${toPersianDigits(String(row.rowNo))}`;
    if (!known.has(Number(row.costCenterId))) {
      throw new ValidationError(`${at}: مرکز هزینهٔ انتخاب‌شده پیدا نشد؛ فهرست را تازه کنید.`, { rowNo: row.rowNo }, 'COST_CENTER_INVALID');
    }
    if (!kindOf(row.accountId)) {
      throw new ValidationError(`${at}: مرکز هزینه فقط روی حساب هزینه می‌نشیند؛ آن را از این ردیف بردارید.`, { rowNo: row.rowNo }, 'COST_CENTER_NOT_ON_EXPENSE');
    }
  }
}

/**
 * An automatic draft written again from its source (a payslip, a document) replaces its rows, and the source knows no
 * centre: a new row takes the centre the old rows of its account had, when they all had the same one.
 */
export async function carryCostCenters<T extends CenteredRow>(tx: DbExecutor, voucherId: number, rows: readonly T[]): Promise<T[]> {
  const ofVoucher = and(eq(journalVoucherItems.voucherId, voucherId), eq(journalVoucherItems.isDeleted, 0));
  const [centered] = await tx.select({ id: journalVoucherItems.id }).from(journalVoucherItems).where(and(ofVoucher, isNotNull(journalVoucherItems.costCenterId))).limit(1);
  if (!centered) return [...rows];
  const held = new Map<number, Set<number | null>>();
  for (const row of await tx.select({ accountId: journalVoucherItems.accountId, costCenterId: journalVoucherItems.costCenterId }).from(journalVoucherItems).where(ofVoucher)) {
    held.set(row.accountId, (held.get(row.accountId) ?? new Set()).add(row.costCenterId));
  }
  return rows.map(row => {
    const centers = held.get(row.accountId);
    return row.costCenterId || centers?.size !== 1 ? row : { ...row, costCenterId: [...centers][0] };
  });
}
