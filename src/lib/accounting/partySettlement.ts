import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';
import { rateForRial } from './rateForRial.js';

/**
 * v12: the exchange difference of a customer's or supplier's foreign balance, on the pattern of the partner's euro account
 * (`partnerAccountMove.ts`). Every row of a foreign balance is worth its amount at its own rate in rials (TD-260), so an
 * invoice and its receipt at two rates left the party with rials nobody owed. Now
 *
 * - what a move settles leaves the balance at the balance's **average rate** (its rials over its foreign amount), and the
 *   whole balance leaves with exactly its rials: a balance of zero in its currency is zero in rials too;
 * - what goes beyond the balance is a new balance at the move's own rate, in its own row;
 * - the rial difference is the exchange gain or loss, never a part of the party's balance.
 */

/** A party's balance in one currency and what it is worth in the ledger; what the party owes is above zero */
export interface PartyForeignBalance {
  foreign: FinancialDecimal;
  rial: FinancialDecimal;
  /** false when a row of the balance was stored without a rate (null, 0 or 1), so its rials say nothing */
  rated: boolean;
}

/** One live ledger row of the party in that currency */
export interface PartyForeignRow {
  voucherId: number;
  voucherNumber: string | number;
  /** the voucher a reversal takes back, with the reference the reversal carries */
  referenceId: number | null;
  referenceNumber: string | null;
  debit: DecimalValue;
  credit: DecimalValue;
  exchangeRate: DecimalValue | null;
}

/** A foreign balance this small is settled: the smallest coin of a currency */
export const SETTLED_FOREIGN_BALANCE = 0.01;

const isSettled = (foreign: FinancialDecimal) => !foreign.abs().greaterThan(SETTLED_FOREIGN_BALANCE);
const hasRate = (rate: DecimalValue | null) => rate !== null && fin(rate).isPositive() && !fin(rate).equals(1);

/** The rows without the vouchers that were taken back and their reversals: a pair of them is worth nothing */
function withoutReversedPairs(rows: readonly PartyForeignRow[]): PartyForeignRow[] {
  const numbers = new Map(rows.map(r => [r.voucherId, String(r.voucherNumber)]));
  const paired = new Set<number>();
  for (const r of rows) {
    const number = r.referenceId === null ? undefined : numbers.get(r.referenceId);
    if (number === undefined || r.referenceId === null) continue;
    if (r.referenceNumber === `REV-V${number}` || r.referenceNumber === `VOID-REPOST-V${number}`) {
      paired.add(r.voucherId);
      paired.add(r.referenceId);
    }
  }
  return rows.filter(r => !paired.has(r.voucherId));
}

/** What the settled balances of a party left in rials, and what the voucher that takes them off is made of */
export interface SettledBalances {
  /** above zero: a debit nobody owes (a loss that was not posted); below zero: a credit (a gain) */
  rial: FinancialDecimal;
  /** the units of the settlements that left them, and what their cheaper side is worth in rials */
  units: FinancialDecimal;
  low: FinancialDecimal;
  /** the voucher of the last of those settlements */
  voucherId: number | null;
  /** a balance with a row without a rate was settled: its rials say nothing and are not counted */
  unrated: boolean;
}

/**
 * The party's balance from its rows in the order they were entered. Rials left behind when the balance came to zero (a
 * settlement before v12, or a receipt voided after a later one had gone on account) belong to that settled balance, so they
 * stay out of the next one's average rate and are kept apart in `settled`. A voucher whose rows of this currency come to
 * zero moves rials only: it takes the rials of settled balances off first, and the rest is the open balance's.
 */
function walkPartyBalance(rows: readonly PartyForeignRow[]): { open: PartyForeignBalance; settled: SettledBalances } {
  let open: PartyForeignBalance = { foreign: fin(0), rial: fin(0), rated: true };
  let settled: SettledBalances = { rial: fin(0), units: fin(0), low: fin(0), voucherId: null, unrated: false };
  let since = { units: fin(0), debit: fin(0), credit: fin(0) };
  const vouchers = new Map<number, PartyForeignRow[]>();
  for (const r of withoutReversedPairs(rows)) vouchers.set(r.voucherId, [...(vouchers.get(r.voucherId) ?? []), r]);

  const leave = (rial: FinancialDecimal, of: { units: FinancialDecimal; debit: FinancialDecimal; credit: FinancialDecimal }, voucherId: number) => {
    const sum = settled.rial.add(rial);
    if (!sum.abs().greaterThan(ROUNDING_RIALS)) settled = { ...settled, rial: sum, units: fin(0), low: fin(0), voucherId: null };
    else if (settled.units.isPositive() && (!rial.abs().greaterThan(ROUNDING_RIALS) || !sum.abs().greaterThan(settled.rial.abs()))) settled = { ...settled, rial: sum };
    else settled = { ...settled, rial: sum, units: settled.units.add(of.units), low: settled.low.add(of.debit.lessThan(of.credit) ? of.debit : of.credit), voucherId };
  };

  for (const [voucherId, own] of vouchers) {
    const worth = own.map(r => {
      const net = fin(r.debit).subtract(fin(r.credit));
      return { net, rial: net.multiply(fin(r.exchangeRate ?? 1)).round(0), rated: hasRate(r.exchangeRate) };
    });
    if (own.length > 1 && worth.reduce((sum, w) => sum.add(w.net), fin(0)).isZero()) {
      const rial = worth.reduce((sum, w) => sum.add(w.rial), fin(0));
      const rated = worth.every(w => w.rated);
      const isOpen = !open.foreign.isZero();
      const takesOff = !settled.rial.isZero() && rial.isPositive() !== settled.rial.isPositive();
      const part = !isOpen ? rial : !takesOff || !rated ? fin(0) : rial.abs().greaterThan(settled.rial.abs()) ? settled.rial.negate() : rial;
      if (!rated && !isOpen) settled = { ...settled, unrated: true };
      else if (!part.isZero()) {
        const debits = worth.filter(w => w.net.isPositive());
        leave(part, {
          units: debits.reduce((sum, w) => sum.add(w.net), fin(0)),
          debit: debits.reduce((sum, w) => sum.add(w.rial), fin(0)),
          credit: worth.filter(w => !w.net.isPositive()).reduce((sum, w) => sum.subtract(w.rial), fin(0)),
        }, voucherId);
      }
      if (isOpen) open = { ...open, rial: open.rial.add(rial.subtract(part)), rated: open.rated && rated };
      continue;
    }
    for (const { net, rial, rated } of worth) {
      const debit = net.isPositive();
      since = { units: debit ? since.units.add(net) : since.units, debit: debit ? since.debit.add(rial) : since.debit, credit: debit ? since.credit : since.credit.subtract(rial) };
      open = { foreign: open.foreign.add(net), rial: open.rial.add(rial), rated: open.rated && rated };
      if (!isSettled(open.foreign)) continue;
      if (open.rated) leave(open.rial, since, voucherId);
      else settled = { ...settled, unrated: true };
      open = { foreign: fin(0), rial: fin(0), rated: true };
      since = { units: fin(0), debit: fin(0), credit: fin(0) };
    }
  }
  return { open, settled };
}

/** The party's open balance from its rows in the order they were entered */
export const openPartyBalance = (rows: readonly PartyForeignRow[]): PartyForeignBalance => walkPartyBalance(rows).open;

/** The rials that settled balances left on the party; no later move takes them off */
export const settledPartyBalances = (rows: readonly PartyForeignRow[]): SettledBalances => walkPartyBalance(rows).settled;

/**
 * The manual voucher that takes them off: the settled units once on each side of the party, at two rates, and the
 * difference on the exchange gain or loss account. The party's foreign amount does not move, and neither does its rial
 * account. Null when nothing is left, or when only a cent stood on one side, which gives no second rate.
 */
export function settledBalanceCorrection(settled: SettledBalances): { units: FinancialDecimal; highRate: FinancialDecimal; lowRate: FinancialDecimal; rial: FinancialDecimal } | null {
  const { units, low } = settled;
  if (!units.isPositive()) return null;
  const rateAt = (rial: FinancialDecimal) => rateForRial(units, rial, rial.divide(units));
  const highRate = rateAt(low.add(settled.rial.abs()));
  const lowRate = rateAt(low);
  if (!lowRate.greaterThan(1)) return null;
  return { units, highRate, lowRate, rial: units.multiply(highRate).round(0).subtract(units.multiply(lowRate).round(0)) };
}

export interface PartyMove {
  /** a debit raises what the party owes (an invoice, a payment to them); a credit lowers it */
  side: 'debit' | 'credit';
  /** in the currency of the balance */
  amount: DecimalValue;
  /** rials per unit, of the move itself */
  rate: DecimalValue;
  /**
   * the rials of the voucher's opposite rows, each at its own rate, credit side for a debit and debit side for a credit; the
   * amount at the move's own rate when left out. A document has several (sales, VAT, discount), each rounded by itself.
   */
  oppositeRial?: DecimalValue;
  /** a sales return takes back a sale at the sale's own rate, unless it closes the balance or would leave rials of the wrong sign */
  keepsRate?: boolean;
}

export interface PartyMovePart {
  amount: FinancialDecimal;
  exchangeRate: FinancialDecimal;
  /** what the ledger reads from the row */
  rial: FinancialDecimal;
}

export interface PartyMovePlan {
  /** the party's rows: what is settled at the average rate, then what goes beyond the balance at the move's own rate */
  parts: PartyMovePart[];
  /** rials of exchange gain (above zero) or loss (below zero) */
  exchange: FinancialDecimal;
  /** whether the move takes anything off an open balance; else it opens or raises one */
  settles: boolean;
}

/**
 * A difference of a few rials is rounding, not an exchange difference: every row of a voucher is rounded to the rial by
 * itself, so a document of six rows can be three rials off its party's row at the very same rate.
 */
export const ROUNDING_RIALS = 3;

const part = (amount: FinancialDecimal, exchangeRate: FinancialDecimal): PartyMovePart =>
  ({ amount, exchangeRate, rial: amount.multiply(exchangeRate).round(0) });

/** The party's rows of a move that settles the balance, and whether it closes it; null when it settles nothing */
function settlingParts(open: PartyForeignBalance, move: PartyMove): { parts: PartyMovePart[]; closes: boolean } | null {
  const amount = fin(move.amount).round(4);
  const rate = fin(move.rate).round(4);
  // the balance as this move sees it: above zero when the move settles it
  const foreign = move.side === 'credit' ? open.foreign : open.foreign.negate();
  const rial = move.side === 'credit' ? open.rial : open.rial.negate();
  // rials that do not follow the foreign amount give no average to settle at (rows entered before v12, or without a rate)
  if (isSettled(foreign) || !foreign.isPositive() || !rial.isPositive() || !open.rated) return null;
  const average = rial.divide(foreign);
  const rest = amount.subtract(foreign);
  if (isSettled(rest)) return { parts: [part(amount, rateForRial(amount, rial, average))], closes: true };
  if (rest.isPositive()) return { parts: [part(foreign, rateForRial(foreign, rial, average)), part(rest, rate)], closes: false };
  if (move.keepsRate && rial.subtract(part(amount, rate).rial).isPositive()) return null;
  return { parts: [part(amount, rateForRial(amount, amount.multiply(average).round(0), average))], closes: false };
}

const rialOf = (parts: readonly PartyMovePart[]) => parts.reduce((sum, p) => sum.add(p.rial), fin(0));

/**
 * The party's rows of a move in a foreign currency and the exchange difference they leave; a move that settles nothing is
 * one row at its own rate, and what it leaves is no more than rounding or a disagreement of the voucher's own rows
 * (`settles` tells them apart). A difference of rounding alone stays in the party's open balance (its last row
 * takes it in its rate), so a move at the balance's own rate has no exchange row. What has no such place is on the exchange
 * row: the odd rial of a move that closes the balance, or of an amount above 10,000 units.
 */
export function planPartyMove(open: PartyForeignBalance, move: PartyMove): PartyMovePlan {
  const settling = settlingParts(open, move);
  const parts = settling?.parts ?? [part(fin(move.amount).round(4), fin(move.rate).round(4))];
  const oppositeRial = (move.oppositeRial === undefined ? fin(move.amount).multiply(move.rate) : fin(move.oppositeRial)).round(0);
  const beyond = rialOf(parts).subtract(oppositeRial);
  const rounding = !beyond.abs().greaterThan(ROUNDING_RIALS);
  if (rounding && !beyond.isZero() && !settling?.closes) {
    const last = parts[parts.length - 1];
    const target = last.rial.subtract(beyond);
    const rounded = target.isPositive() ? part(last.amount, rateForRial(last.amount, target, last.exchangeRate)) : last;
    if (rounded.rial.equals(target)) return { parts: [...parts.slice(0, -1), rounded], exchange: fin(0), settles: settling !== null };
  }
  return { parts, exchange: move.side === 'credit' ? oppositeRial.subtract(rialOf(parts)) : beyond, settles: settling !== null };
}

/** A move that meets no balance: a document on a running account, or of a buyer or supplier the app does not know */
export const planOwnMove = (move: PartyMove): PartyMovePlan => planPartyMove({ foreign: fin(0), rial: fin(0), rated: true }, move);
