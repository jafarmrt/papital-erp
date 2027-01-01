import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { orm, type DbTransaction } from '../../../db/drizzle.js';
import { costCenters, journalVoucherItems, journalVouchers } from '../../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import { GENERAL_COST_CENTER, type ImportedCostCenter } from '../../../lib/accounting/costCenters.js';
import { REVERSAL_REFERENCE_PREFIXES, isReversalReference } from '../../../lib/accounting/voucherSource.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { fin } from '../../../lib/financialDecimal.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { formatPersianNumber } from '../../../utils/persianNumber.js';
import { readExpenseKinds } from '../budget/expenseKinds.js';
import { voucherItemReportAmountSql } from '../voucherItemAmount.js';
import { yearEndClosingVoucherSql } from '../yearEndClosingVouchers.js';
import type { CostCenterActor } from './costCenter.service.js';

/**
 * v12: the centre of rows that are in the books already: wages and other rows that no form asks a centre for, a centre put
 * wrong, and the centres of the old Excel files. Only the centre of the row changes: no account, amount, day or status does, so an
 * approved voucher takes it too. The rows of a reversal follow the row they take back, so the two keep cancelling out.
 */
const ENTITY = 'مرکز هزینهٔ ردیف سند';
const CHUNK = 1000;

async function centerName(tx: DbTransaction, id: number | null): Promise<string> {
  if (id === null) return GENERAL_COST_CENTER;
  const [center] = await tx.select().from(costCenters).where(eq(costCenters.id, id)).for('share');
  if (!center) throw new NotFoundError('مرکز هزینه پیدا نشد؛ فهرست را تازه کنید.', undefined, 'COST_CENTER_INVALID');
  return center.name;
}

/**
 * The rows that take back these ones, and those that take back them in turn. `reverseVoucher` numbers its rows anew in the order
 * of the original, so a row is found by its place among the live rows, never by `row_order` itself.
 */
async function reversalRowIds(tx: DbTransaction, rowIds: number[]): Promise<number[]> {
  const prefixes = REVERSAL_REFERENCE_PREFIXES.map(prefix => sql`starts_with(v.reference_number, ${prefix})`);
  const place = sql`(SELECT COUNT(*) FROM journal_voucher_items o WHERE o.voucher_id = i.voucher_id AND o.is_deleted = 0 AND (o.row_order, o.id) <= (i.row_order, i.id))`;
  const given = new Set(rowIds);
  const found: number[] = [];
  for (let at = 0; at < rowIds.length; at += CHUNK) {
    const ids = sql.join(rowIds.slice(at, at + CHUNK).map(id => sql`${id}::int`), sql`, `);
    const res = await tx.execute(sql`WITH RECURSIVE chain AS (
        SELECT i.id, i.voucher_id, i.account_id, ${place} AS place FROM journal_voucher_items i WHERE i.id IN (${ids})
        UNION
        SELECT i.id, i.voucher_id, i.account_id, c.place
          FROM chain c
          JOIN journal_vouchers v ON v.reference_id = c.voucher_id AND v.is_deleted = 0 AND (${sql.join(prefixes, sql` OR `)})
          JOIN journal_voucher_items i ON i.voucher_id = v.id AND i.is_deleted = 0 AND i.account_id = c.account_id AND ${place} = c.place
      ) SELECT id FROM chain`);
    found.push(...(res.rows as Array<{ id: number }>).map(row => Number(row.id)).filter(id => !given.has(id)));
  }
  return found;
}

/** writes the centre, and raises the version of the drafts, so a form opened before does not put the old centre back */
async function writeCenter(tx: DbTransaction, rowIds: number[], centerId: number | null): Promise<void> {
  for (let i = 0; i < rowIds.length; i += CHUNK) {
    const ids = rowIds.slice(i, i + CHUNK);
    const touched = await tx.update(journalVoucherItems).set({ costCenterId: centerId }).where(inArray(journalVoucherItems.id, ids))
      .returning({ voucherId: journalVoucherItems.voucherId });
    await tx.update(journalVouchers).set({ version: sql`${journalVouchers.version} + 1` })
      .where(and(inArray(journalVouchers.id, [...new Set(touched.map(row => row.voucherId))]), eq(journalVouchers.status, 'draft')));
  }
}

/** the vouchers before their rows, in the order every voucher write takes them */
async function lockVouchersOf(tx: DbTransaction, rowIds: number[]): Promise<void> {
  const ofRows = tx.select({ id: journalVoucherItems.voucherId }).from(journalVoucherItems).where(inArray(journalVoucherItems.id, rowIds));
  await tx.select({ id: journalVouchers.id }).from(journalVouchers).where(inArray(journalVouchers.id, ofRows)).orderBy(journalVouchers.id).for('update');
}

export async function assignCostCenter(input: { rowIds: number[]; from: number | null; to: number | null }, by: CostCenterActor): Promise<{ changed: number }> {
  const rowIds = [...new Set(input.rowIds)];
  if (input.from === input.to) throw new ValidationError('مرکز تازه همان مرکز فعلی است.', undefined, 'COST_CENTER_UNCHANGED');
  return idempotentTransaction(async (tx) => {
    const toName = await centerName(tx, input.to);
    const fromName = await centerName(tx, input.from);
    await lockVouchersOf(tx, rowIds);
    const rows = await tx.select({
      id: journalVoucherItems.id, accountId: journalVoucherItems.accountId, costCenterId: journalVoucherItems.costCenterId,
      voucherNumber: journalVouchers.voucherNumber, referenceNumber: journalVouchers.referenceNumber,
    })
      .from(journalVoucherItems)
      .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
      .where(and(inArray(journalVoucherItems.id, rowIds), eq(journalVoucherItems.isDeleted, 0), eq(journalVouchers.isDeleted, 0)));
    if (rows.length !== rowIds.length || rows.some(row => row.costCenterId !== input.from)) {
      throw new ConflictError('بعضی از این ردیف‌ها در این فاصله عوض شده‌اند. فهرست را تازه کنید و دوباره انتخاب کنید.', undefined, 'OCC_CONFLICT');
    }
    const { kindOf } = await readExpenseKinds(tx);
    if (rows.some(row => !kindOf(row.accountId))) throw new ValidationError('مرکز هزینه فقط روی ردیف هزینه می‌نشیند.', undefined, 'COST_CENTER_NOT_ON_EXPENSE');
    if (rows.some(row => isReversalReference(row.referenceNumber))) {
      throw new ValidationError('مرکز ردیف سند برگشتی با مرکز ردیف سند اصلی عوض می‌شود؛ سند اصلی را انتخاب کنید.', undefined, 'COST_CENTER_ROW_FOLLOWS');
    }
    const following = await reversalRowIds(tx, rowIds);
    await writeCenter(tx, [...rowIds, ...following], input.to);
    await logActivity({
      tx, ...by, action: 'UPDATE', entity: ENTITY, entityId: String(rowIds[0]),
      description: `مرکز هزینهٔ ${formatPersianNumber(rowIds.length)} ردیف سند از «${fromName}» به «${toName}» عوض شد`,
      details: {
        before: { costCenter: fromName }, after: { costCenter: toName },
        rows: rows.map(row => ({ id: row.id, voucherNumber: row.voucherNumber })), reversalRows: following,
      },
    });
    return { changed: rowIds.length };
  });
}

/**
 * The centre the import of the old Excel files wrote into the description of its rows (`treasuryImportDescription`:
 * «(مرکز هزینه: …)»): of the row itself, else of its voucher, since a petty cash line keeps a description of its own.
 */
const importedText = (column: SQL | typeof journalVouchers.description | typeof journalVoucherItems.description) =>
  sql<string | null>`substring(${column} from '[(]مرکز هزینه: ((?:[^()]|[(][^()]*[)])+)[)]')`;
const importedCenterSql = sql<string>`btrim(COALESCE(${importedText(journalVoucherItems.description)}, ${importedText(journalVouchers.description)}))`;

const importedCondition = (accountIds: number[]) => and(
  isNull(journalVoucherItems.costCenterId), inArray(journalVoucherItems.accountId, accountIds),
  eq(journalVoucherItems.isDeleted, 0), eq(journalVouchers.isDeleted, 0), sql`NOT ${yearEndClosingVoucherSql}`, sql`${importedCenterSql} IS NOT NULL`,
  // a reversal follows the row it takes back
  sql`NOT (${sql.join(REVERSAL_REFERENCE_PREFIXES.map(prefix => sql`starts_with(COALESCE(${journalVouchers.referenceNumber}, ''), ${prefix})`), sql` OR `)})`,
);

export async function importedCostCenters(): Promise<ImportedCostCenter[]> {
  const { expenseAccountIds } = await readExpenseKinds();
  if (expenseAccountIds.length === 0) return [];
  const rows = await orm.select({
    text: importedCenterSql, rows: sql<number>`COUNT(*)::int`,
    amount: sql<string>`COALESCE(SUM(${voucherItemReportAmountSql(journalVoucherItems.debit)} - ${voucherItemReportAmountSql(journalVoucherItems.credit)}), 0)::text`,
  })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(importedCondition(expenseAccountIds))
    .groupBy(sql`1`)
    .orderBy(sql`2 DESC, 1`);
  return rows.map(row => ({ ...row, amount: fin(row.amount).round(4).toString() }));
}

/** puts the chosen centre on every row of each old name that has none yet; a name left out stays as it is */
export async function applyImportedCostCenters(choices: Array<{ text: string; centerId: number }>, by: CostCenterActor): Promise<{ changed: number }> {
  return idempotentTransaction(async (tx) => {
    const { expenseAccountIds } = await readExpenseKinds(tx);
    const done: Array<{ text: string; costCenter: string; rows: number; rowIds: number[] }> = [];
    for (const { text, centerId } of choices) {
      const name = await centerName(tx, centerId);
      const pick = () => tx.select({ id: journalVoucherItems.id }).from(journalVoucherItems)
        .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
        .where(and(importedCondition(expenseAccountIds), sql`${importedCenterSql} = ${text}`));
      const found = expenseAccountIds.length > 0 ? (await pick()).map(row => row.id) : [];
      if (found.length === 0) continue;
      await lockVouchersOf(tx, found);
      // read again under the locks: a draft edited meanwhile has new rows
      const ids = (await pick()).map(row => row.id);
      await writeCenter(tx, [...ids, ...await reversalRowIds(tx, ids)], centerId);
      done.push({ text, costCenter: name, rows: ids.length, rowIds: ids });
    }
    const changed = done.reduce((sum, part) => sum + part.rows, 0);
    if (changed === 0) throw new ConflictError('ردیف بی مرکزی با این نام‌ها نمانده است؛ فهرست را تازه کنید.', undefined, 'OCC_CONFLICT');
    await logActivity({
      tx, ...by, action: 'UPDATE', entity: ENTITY, entityId: 'excel',
      description: `مرکز هزینهٔ ${formatPersianNumber(changed)} ردیف از نام مرکزهای اکسل قدیمی پر شد`,
      details: { before: { costCenter: GENERAL_COST_CENTER }, after: done.map(({ text, costCenter, rows }) => `${text}: ${costCenter} (${rows})`), filled: done },
    });
    return { changed };
  });
}
