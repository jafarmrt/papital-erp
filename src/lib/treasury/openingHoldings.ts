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

  // a draft reversal (v12) has not taken its voucher out of the books yet
  const reversalOf = (v: { id: number; voucherNumber: number }) => vouchers.some(r => r.status !== 'draft' &&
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

/** Amounts by correction day and by rate (rate as text) */
export type AmountsByDay = Map<string, Map<string, FinancialDecimal>>;

export interface OpeningHoldings {
  /** the standing vouchers with the account's rows in its own currency */
  vouchers: Array<{ voucher: OpeningVoucher; own: OpeningVoucherRow[] }>;
  /** the currencies of standing vouchers the account no longer has: a new rate leaves those vouchers alone */
  formerCurrencies: string[];
  /** the day a voucher's day is corrected on */
  dayOf: (date: string) => string;
  /** what the approved vouchers hold */
  held: AmountsByDay;
  /** what the approved and the waiting vouchers hold together */
  heldWithDrafts: AmountsByDay;
}

function amountsByDay(vouchers: OpeningHoldings['vouchers'], dayOf: OpeningHoldings['dayOf']): AmountsByDay {
  const days: AmountsByDay = new Map();
  for (const { voucher, own } of vouchers) {
    const day = dayOf(voucher.date);
    const rates = days.get(day) ?? new Map<string, FinancialDecimal>();
    days.set(day, rates);
    for (const row of own) {
      const rate = reportedRate(row).toString();
      rates.set(rate, (rates.get(rate) ?? fin(0)).add(netOf([row])));
    }
  }
  return days;
}

/** What each day holds at another rate than this one, oldest day first; nothing when every day is right */
export function misratedDays(held: AmountsByDay, rate: FinancialDecimal): Array<{ day: string; misrated: Array<{ rate: FinancialDecimal; amount: FinancialDecimal }> }> {
  return [...held]
    .map(([day, rates]) => ({
      day,
      misrated: [...rates].map(([key, amount]) => ({ rate: fin(key), amount })).filter(r => !r.amount.isZero() && !r.rate.equals(rate)),
    }))
    .filter(d => d.misrated.length > 0)
    .sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * Whether the approved and the waiting vouchers together hold every day at this rate, and each waiting one is at it by
 * itself (two that cancel each other may be approved one by one). Applying the rate again then writes nothing.
 */
export const isAtRate = ({ vouchers, heldWithDrafts }: OpeningHoldings, rate: FinancialDecimal): boolean =>
  misratedDays(heldWithDrafts, rate).length === 0
  && vouchers.every(({ voucher, own }) => voucher.status !== 'draft' || isRateCorrection(voucher, own) || own.every(r => reportedRate(r).equals(rate)));

/**
 * What the opening balance of each account is made of, for applying a rate, for the preview of one and for the health list.
 * A day is corrected on itself. A day of a closed fiscal year, or one up to the lock date of the accounts, is corrected on the
 * next open day the opening balance moved: a change that still waits counts (the correction must not land after it), and so
 * does an approved correction (what it moved is read where it moved it); without one, today. A waiting correction is no such day for the next rate, which replaces it;
 * for what the vouchers hold together it stands on the day it was written, also when that day has passed. `lock` holds the
 * vouchers and their fiscal years until the transaction ends.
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
  const isClosed = async (date: string): Promise<boolean> => await FiscalPeriodService.isLocked(date, db, { hold: options.lock === true }) || await isClosedYear(date);
  const isClosedYear = async (date: string): Promise<boolean> => {
    const year = FiscalPeriodService.yearOf(date);
    const known = closedYears.get(year);
    if (known !== undefined) return known;
    const closed = await (options.lock ? FiscalPeriodService.isClosedShared(date, db) : FiscalPeriodService.isClosed(date, db));
    closedYears.set(year, closed);
    return closed;
  };
  for (const bank of banks) {
    const all = standing.get(bank.id) ?? [];
    if (all.length === 0) continue;
    const vouchers = all.map(voucher => ({ voucher, own: openingRowsOf(voucher, bank) })).filter(v => v.own.length > 0);
    const currencies = new Set(all.flatMap(v => v.rows.filter(r => isBankRow(r, bank.id)).map(r => voucherRowCurrency(r.currency))));
    currencies.delete(voucherRowCurrency(bank.currency));
    const issued = vouchers.filter(v => v.voucher.status !== 'draft');
    const closedDays = new Set<string>();
    const openDays: string[] = [];
    const waitingDays: string[] = [];
    for (const { voucher, own } of vouchers) {
      if (await isClosed(voucher.date)) closedDays.add(voucher.date);
      else (voucher.status === 'draft' && isRateCorrection(voucher, own) ? waitingDays : openDays).push(voucher.date);
    }
    const correctedOn = (days: string[]) => {
      const sorted = [...days].sort();
      return (date: string) => (closedDays.has(date) ? sorted.find(day => day > date) ?? today : date);
    };
    const dayOf = correctedOn(openDays);
    holdings.set(bank.id, {
      vouchers, formerCurrencies: [...currencies], dayOf,
      held: amountsByDay(issued, dayOf), heldWithDrafts: amountsByDay(vouchers, correctedOn([...openDays, ...waitingDays])),
    });
  }
  return holdings;
}

export interface OpeningApproved {
  amount: FinancialDecimal;
  rial: FinancialDecimal;
  /** the rates it is held at on some correction day: a zero balance that moved at another rate is corrected day by day too */
  rates: FinancialDecimal[];
  /** the approved and the waiting vouchers together hold every day at the stored rate, so saving that rate again writes nothing */
  atStoredRate: boolean;
}

/**
 * What the approved vouchers of each foreign account's opening balance hold: the foreign amount, and its rial value as the
 * rial reports read it. A new rate corrects exactly this part (`applyOpeningRate`); a draft takes the rate in place.
 */
export async function openingApprovedValues(
  db: DbExecutor,
  banks: Array<{ id: number; currency: string | null; openingExchangeRate: FinancialDecimal | string | number | null }>,
): Promise<Map<number, OpeningApproved>> {
  const values = new Map<number, OpeningApproved>();
  const foreign = banks.filter(b => isForeignTreasuryCurrency(b.currency));
  const holdings = await openingHoldings(db, foreign);
  for (const bank of foreign) {
    const opening = holdings.get(bank.id);
    const rows = (opening?.vouchers ?? []).filter(v => v.voucher.status !== 'draft').flatMap(v => v.own);
    if (!opening || rows.length === 0) continue;
    const rates = new Set([...opening.held.values()].flatMap(day => [...day].filter(([, amount]) => !amount.isZero()).map(([rate]) => rate)));
    values.set(bank.id, {
      amount: netOf(rows),
      rial: rows.reduce((sum, row) => sum.add(netOf([row]).multiply(reportedRate(row)).round(0)), fin(0)),
      rates: [...rates].map(rate => fin(rate)),
      atStoredRate: bank.openingExchangeRate === null || isAtRate(opening, fin(bank.openingExchangeRate)),
    });
  }
  return values;
}
