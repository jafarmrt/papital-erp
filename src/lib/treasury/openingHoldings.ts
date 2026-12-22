import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { businessTodayIsoDate } from '../businessClock.js';
import { fin, type FinancialDecimal } from '../financialDecimal.js';
import { voucherRowCurrency } from '../accounting/voucherCurrencyBalance.js';
import { isForeignTreasuryCurrency } from './openingRate.js';
import { FiscalPeriodService } from '../../services/accounting/fiscalPeriod.service.js';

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

/**
 * A rate correction is the adjustment `applyOpeningRate` writes: it moves the account at two rates or more. An opening voucher
 * or a change of the balance has one rate, also when it was split into several rows of the account.
 */
export const isRateCorrection = (voucher: OpeningVoucher, own: OpeningVoucherRow[]): boolean =>
  voucher.voucherType === 'adjustment' && new Set(own.map(r => reportedRate(r).toString())).size > 1;

export interface OpeningHoldings {
  /** the standing vouchers with the account's rows in its own currency */
  vouchers: Array<{ voucher: OpeningVoucher; own: OpeningVoucherRow[] }>;
  /** the day a voucher's day is corrected on */
  dayOf: (date: string) => string;
  /** what the approved vouchers hold, by correction day and by rate (rate as text) */
  held: Map<string, Map<string, FinancialDecimal>>;
}

/**
 * What the opening balance of each account is made of, for applying a rate, for the preview of one and for the health list.
 * A day is corrected on itself, or, once it is in a closed fiscal year, on the next open day the opening balance moved (an
 * earlier correction sits there), else today. `lock` holds the vouchers and their fiscal years until the transaction ends.
 */
export async function openingHoldings(
  db: DbExecutor,
  banks: Array<{ id: number; currency: string | null }>,
  options: { lock?: boolean } = {},
): Promise<Map<number, OpeningHoldings>> {
  const standing = await standingOpeningVouchers(db, banks.map(b => b.id), options);
  const holdings = new Map<number, OpeningHoldings>();
  if (standing.size === 0) return holdings;
  const today = await businessTodayIsoDate();
  const closedYears = new Map<number, boolean>();
  const isClosed = async (date: string): Promise<boolean> => {
    const year = FiscalPeriodService.yearOf(date);
    const known = closedYears.get(year);
    if (known !== undefined) return known;
    const closed = await (options.lock ? FiscalPeriodService.isClosedShared(date, db) : FiscalPeriodService.isClosed(date, db));
    closedYears.set(year, closed);
    return closed;
  };
  for (const bank of banks) {
    const vouchers = (standing.get(bank.id) ?? []).map(voucher => ({ voucher, own: openingRowsOf(voucher, bank) })).filter(v => v.own.length > 0);
    if (vouchers.length === 0) continue;
    const issued = vouchers.filter(v => v.voucher.status !== 'draft');
    const openDays: string[] = [];
    const closedDays = new Set<string>();
    for (const date of new Set(issued.map(v => v.voucher.date))) {
      if (await isClosed(date)) closedDays.add(date);
      else openDays.push(date);
    }
    openDays.sort();
    const dayOf = (date: string) => (closedDays.has(date) ? openDays.find(day => day > date) ?? today : date);
    const held: OpeningHoldings['held'] = new Map();
    for (const { voucher, own } of issued) {
      const day = dayOf(voucher.date);
      const rates = held.get(day) ?? new Map<string, FinancialDecimal>();
      held.set(day, rates);
      for (const row of own) {
        const rate = reportedRate(row).toString();
        rates.set(rate, (rates.get(rate) ?? fin(0)).add(netOf([row])));
      }
    }
    holdings.set(bank.id, { vouchers, dayOf, held });
  }
  return holdings;
}

export interface OpeningApproved {
  amount: FinancialDecimal;
  rial: FinancialDecimal;
  /** the rates it is held at on some correction day: a zero balance that moved at another rate is corrected day by day too */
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
  const values = new Map<number, OpeningApproved>();
  for (const [bankId, { vouchers, held }] of await openingHoldings(db, banks.filter(b => isForeignTreasuryCurrency(b.currency)))) {
    const rows = vouchers.filter(v => v.voucher.status !== 'draft').flatMap(v => v.own);
    if (rows.length === 0) continue;
    const rates = new Set([...held.values()].flatMap(day => [...day].filter(([, amount]) => !amount.isZero()).map(([rate]) => rate)));
    values.set(bankId, {
      amount: netOf(rows),
      rial: rows.reduce((sum, row) => sum.add(netOf([row]).multiply(reportedRate(row)).round(0)), fin(0)),
      rates: [...rates].map(rate => fin(rate)),
    });
  }
  return values;
}
