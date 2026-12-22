import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../../db/schema.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { voucherRowCurrency } from '../../../lib/accounting/voucherCurrencyBalance.js';
import { isForeignTreasuryCurrency } from '../../../lib/treasury/openingRate.js';

export type OpeningVoucherRow = typeof journalVoucherItems.$inferSelect;

export interface OpeningVoucher {
  id: number;
  voucherNumber: number;
  voucherType: string | null;
  status: string | null;
  date: string;
  description: string;
  rows: OpeningVoucherRow[];
}

const REVERSAL_REFERENCE = /^(REV-V|VOID-REPOST-V|RE-REV-V)/;

/**
 * v12: a `treasury_opening` voucher whose `reference_id` is a treasury account. The `reference_id` of a reversal or of a
 * correction's replacement is the voucher it answers; without this, an account whose id equals such a voucher's id was taken
 * for one that has its opening voucher, and its own was never issued.
 */
export const referencesTreasuryAccount = sql`COALESCE(${journalVouchers.referenceNumber}, '') !~ '^(REV-V|VOID-REPOST-V|RE-REV-V|CORR-V)'`;

/**
 * The vouchers that hold the opening balance of each treasury account and still count (`treasury_opening` with a row of the
 * account), oldest first: the opening voucher, its adjustments and the replacement of a corrected one (`CORR-V…`, whose
 * `reference_id` is the voucher it replaces). A reversed voucher and its reversal cancel each other and are both left out.
 *
 * v12: found by the account's rows, whatever the account's code is now. Before, the voucher's reference had to equal the
 * account's current code, so an account whose code was edited, or whose opening voucher was corrected, kept a voucher in the
 * ledger after it was deleted. `lock` takes the vouchers FOR UPDATE; the caller has locked the account row.
 */
export async function standingOpeningVouchers(db: DbExecutor, bankIds: number[], options: { lock?: boolean } = {}): Promise<Map<number, OpeningVoucher[]>> {
  const standing = new Map<number, OpeningVoucher[]>();
  if (bankIds.length === 0) return standing;
  const query = db.select({
    id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber, voucherType: journalVouchers.voucherType, status: journalVouchers.status,
    date: journalVouchers.date, description: journalVouchers.description, referenceId: journalVouchers.referenceId, referenceNumber: journalVouchers.referenceNumber,
  })
    .from(journalVouchers)
    .where(and(
      eq(journalVouchers.isDeleted, 0),
      eq(journalVouchers.referenceModule, 'treasury_opening'),
      sql`EXISTS (SELECT 1 FROM journal_voucher_items i WHERE i.voucher_id = ${journalVouchers.id} AND i.is_deleted = 0
                   AND i.detailed_type = 'bank_account' AND ${inArray(sql`i.detailed_id`, bankIds)})`,
    ))
    .orderBy(asc(journalVouchers.id));
  const vouchers = options.lock ? await query.for('update') : await query;
  if (vouchers.length === 0) return standing;

  const reversalOf = (v: { id: number; voucherNumber: number }) => vouchers.some(r =>
    Number(r.referenceId) === v.id && (r.referenceNumber === `REV-V${v.voucherNumber}` || r.referenceNumber === `VOID-REPOST-V${v.voucherNumber}`));
  const live = vouchers.filter(v => !REVERSAL_REFERENCE.test(v.referenceNumber ?? '') && !reversalOf(v));
  if (live.length === 0) return standing;

  const rows = await db.select().from(journalVoucherItems)
    .where(and(inArray(journalVoucherItems.voucherId, live.map(v => v.id)), eq(journalVoucherItems.isDeleted, 0)))
    .orderBy(asc(journalVoucherItems.voucherId), asc(journalVoucherItems.rowOrder));
  for (const { referenceId: _source, referenceNumber: _reference, ...v } of live) {
    const own = rows.filter(r => r.voucherId === v.id);
    for (const bankId of bankIds) {
      if (own.some(r => isBankRow(r, bankId))) standing.set(bankId, [...(standing.get(bankId) ?? []), { ...v, rows: own }]);
    }
  }
  return standing;
}

export const isBankRow = (row: { detailedType: string | null; detailedId: number | null }, bankId: number): boolean =>
  row.detailedType === 'bank_account' && Number(row.detailedId) === bankId;

/** The rows of an account in its own currency: after a change of currency the old vouchers stay in the old one */
export const openingRowsOf = (voucher: OpeningVoucher, bank: { id: number; currency: string | null }): OpeningVoucherRow[] =>
  voucher.rows.filter(r => isBankRow(r, bank.id) && voucherRowCurrency(r.currency) === voucherRowCurrency(bank.currency));

/** Debit less credit of a set of rows: what they add to the account */
export const netOf = (rows: Array<Pick<OpeningVoucherRow, 'debit' | 'credit'>>): FinancialDecimal =>
  rows.reduce((sum, r) => sum.add(fin(r.debit)).subtract(fin(r.credit)), fin(0));

/** The rate a rial report reads a stored row at: an empty or zero rate counts as 1 (TD-260) */
export function reportedRate(row: { exchangeRate: OpeningVoucherRow['exchangeRate'] }): FinancialDecimal {
  const stored = fin(row.exchangeRate ?? 0);
  return stored.isPositive() ? stored : fin(1);
}

export interface OpeningApproved {
  amount: FinancialDecimal;
  rial: FinancialDecimal;
  /** the rates at which it moved on some day: a zero balance that moved at another rate is corrected day by day too */
  rates: FinancialDecimal[];
}

/**
 * What the approved vouchers of each foreign account's opening balance hold: the foreign amount, and its rial value as the
 * rial reports read it. A new rate corrects exactly this part (`applyOpeningRate`); a draft takes the rate in place.
 */
export async function openingApprovedValues(
  db: DbExecutor,
  banks: Array<{ id: number; currency: string | null }>,
): Promise<Map<number, OpeningApproved>> {
  const foreign = banks.filter(b => isForeignTreasuryCurrency(b.currency));
  const standing = await standingOpeningVouchers(db, foreign.map(b => b.id));
  const values = new Map<number, OpeningApproved>();
  for (const bank of foreign) {
    const rows = (standing.get(bank.id) ?? []).filter(v => v.status !== 'draft')
      .flatMap(v => openingRowsOf(v, bank).map(row => ({ day: v.date, row, rate: reportedRate(row) })));
    if (rows.length === 0) continue;
    const moves = new Map<string, { rate: FinancialDecimal; net: FinancialDecimal }>();
    for (const { day, row, rate } of rows) {
      const key = `${day} ${rate.toString()}`;
      moves.set(key, { rate, net: (moves.get(key)?.net ?? fin(0)).add(netOf([row])) });
    }
    const rates = new Map([...moves.values()].filter(m => !m.net.isZero()).map(m => [m.rate.toString(), m.rate]));
    values.set(bank.id, {
      amount: netOf(rows.map(r => r.row)),
      rial: rows.reduce((sum, r) => sum.add(netOf([r.row]).multiply(r.rate).round(0)), fin(0)),
      rates: [...rates.values()],
    });
  }
  return values;
}
