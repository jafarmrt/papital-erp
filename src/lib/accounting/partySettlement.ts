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

/**
 * The party's open balance from its rows in the order they were entered. Rials left behind when the balance came to zero
 * (a settlement before v12) belong to that settled balance, so they stay out of the next one's average rate.
 */
export function openPartyBalance(rows: readonly PartyForeignRow[]): PartyForeignBalance {
  let open: PartyForeignBalance = { foreign: fin(0), rial: fin(0), rated: true };
  for (const r of withoutReversedPairs(rows)) {
    const net = fin(r.debit).subtract(fin(r.credit));
    const foreign = open.foreign.add(net);
    open = isSettled(foreign)
      ? { foreign: fin(0), rial: fin(0), rated: true }
      : { foreign, rial: open.rial.add(net.multiply(fin(r.exchangeRate ?? 1)).round(0)), rated: open.rated && hasRate(r.exchangeRate) };
  }
  return open;
}

export interface PartyMove {
  /** a debit raises what the party owes (an invoice, a payment to them); a credit lowers it */
  side: 'debit' | 'credit';
  /** in the currency of the balance */
  amount: DecimalValue;
  /** rials per unit, of the move itself */
  rate: DecimalValue;
  /** the rials of the voucher's opposite rows; the amount at the move's own rate when left out */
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
}

const part = (amount: FinancialDecimal, exchangeRate: FinancialDecimal): PartyMovePart =>
  ({ amount, exchangeRate, rial: amount.multiply(exchangeRate).round(0) });

function moveParts(open: PartyForeignBalance, move: PartyMove): PartyMovePart[] {
  const amount = fin(move.amount).round(4);
  const rate = fin(move.rate).round(4);
  const own = [part(amount, rate)];
  // the balance as this move sees it: above zero when the move settles it
  const foreign = move.side === 'credit' ? open.foreign : open.foreign.negate();
  const rial = move.side === 'credit' ? open.rial : open.rial.negate();
  // rials that do not follow the foreign amount give no average to settle at (rows entered before v12, or without a rate)
  if (isSettled(foreign) || !foreign.isPositive() || !rial.isPositive() || !open.rated) return own;
  const average = rial.divide(foreign);
  const rest = amount.subtract(foreign);
  if (isSettled(rest)) return [part(amount, rateForRial(amount, rial, average))];
  if (rest.isPositive()) return [part(foreign, rateForRial(foreign, rial, average)), part(rest, rate)];
  if (move.keepsRate && rial.subtract(own[0].rial).isPositive()) return own;
  return [part(amount, rateForRial(amount, amount.multiply(average).round(0), average))];
}

/** The party's rows of a move in a foreign currency and the exchange difference they leave */
export function planPartyMove(open: PartyForeignBalance, move: PartyMove): PartyMovePlan {
  const parts = moveParts(open, move);
  const partyRial = parts.reduce((sum, p) => sum.add(p.rial), fin(0));
  const oppositeRial = (move.oppositeRial === undefined ? fin(move.amount).multiply(move.rate) : fin(move.oppositeRial)).round(0);
  return { parts, exchange: move.side === 'credit' ? oppositeRial.subtract(partyRial) : partyRial.subtract(oppositeRial) };
}
