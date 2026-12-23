import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { PriceShareUse } from '../../lib/accounting/priceShare.js';
import { KARDEX_WAC_TOLERANCE, createKardexReplayer, type KardexReplayRow } from './kardexReplay.js';

/**
 * v12: where the difference of a purchase price belongs. When the price of a receipt is corrected later, a part of its goods
 * may have left the stock at the old average. This walk follows the difference through the item's Kardex in the order the
 * rows were recorded, the way the average cost itself moves: goods that leave take their share of it, goods that come back
 * bring theirs, goods that came in at the average cost take a share too, and what is left at the end belongs to the goods
 * still in stock.
 *
 * Example: 10 units received for 1,000,000 each instead of 10,000,000, then 2 sold. The difference is 90,000,000: 72,000,000
 * stays with the 8 units in stock and 18,000,000 goes to the cost of the 2 that were sold.
 */

export interface PriceFlowRow extends KardexReplayRow {
  /** Where an outgoing row's cost went, or whose cost an incoming row lowers that came in at the average of its day */
  use: PriceShareUse;
  /**
   * An incoming row whose cost follows other goods: the outgoing rows it undoes in part (the invoice of a sales return, the
   * row of a released allocation), or `average` when it came in at the average cost of its day (a return without an invoice,
   * goods found at a count, donated goods).
   */
  bringsBack?: readonly number[] | 'average';
}

/**
 * The share one Kardex row carried, for its whole quantity and in whole rials: out of the stock for an outgoing row, back
 * into it for an incoming one. The cost of the row's goods is the row's own cost and this. Goods of an outgoing row that
 * came back stand on the row they came back with, so an outgoing row keeps its whole share.
 */
export interface PriceFlowShare { rowId: number; incoming: boolean; use: PriceShareUse; quantity: FinancialDecimal; share: FinancialDecimal }

export interface PriceDifferenceSplit {
  /** Goods in stock after the last row */
  balance: FinancialDecimal;
  /** Share of the goods still in stock */
  stock: FinancialDecimal;
  /** What each use takes: its outgoing rows less its incoming ones; the parts and `stock` add up to the difference exactly */
  used: Map<PriceShareUse, FinancialDecimal>;
  rows: PriceFlowShare[];
  /** What one unit of the last goods in stock carried: how far the average cost of an empty stock is from the right one */
  perUnit: FinancialDecimal;
}

/** Working precision of the shares; only the result is rounded to the rial */
const SHARE_SCALE = 12;

/** `left`: the goods of an outgoing row that did not come back yet */
interface OutgoingShare { use: PriceShareUse; quantity: FinancialDecimal; share: FinancialDecimal; left: FinancialDecimal }
interface IncomingShare { from: number | null; use: PriceShareUse; quantity: FinancialDecimal; share: FinancialDecimal }

export function splitPriceDifference(allRows: readonly PriceFlowRow[], receiptRowId: number, difference: DecimalValue): PriceDifferenceSplit {
  const rows = [...allRows].sort((a, b) => a.id - b.id);
  const replayer = createKardexReplayer(rows, 0);
  const outgoing = new Map<number, OutgoingShare>();
  /** What each incoming row brought back, and from which outgoing row (none for one at the average of its day) */
  const brought = new Map<number, IncomingShare[]>();
  let [balance, average] = [fin(0), fin(0)];
  /** The part of the difference that is in the stock now, what one unit of it carries, and what no row took with it */
  let [inStock, perUnit, lost] = [fin(0), fin(0), fin(0)];

  const lose = (share: FinancialDecimal) => {
    inStock = inStock.subtract(share);
    lost = lost.add(share);
  };
  const shareOf = (quantity: FinancialDecimal, total: FinancialDecimal, amount: FinancialDecimal) => {
    if (!total.isPositive()) return fin(0);
    return quantity.lessThan(total) ? amount.multiply(quantity).divide(total, SHARE_SCALE) : amount;
  };

  for (const row of rows) {
    const move = replayer.moveOf(row);
    const step = replayer.apply(row);
    if (move === null || step === null) continue;
    const quantity = fin(row.quantity);
    // No goods are left to carry the value: it went the way of a stock difference. A transfer empties the stock only for the
    // moment between its two rows, so this waits for goods to arrive.
    if (!balance.isPositive() && (move === 'in' || move === 'voidedOut')) lose(inStock);

    if (move === 'out') {
      const share = shareOf(quantity, balance, inStock);
      outgoing.set(row.id, { use: row.use, quantity, share, left: quantity });
      inStock = inStock.subtract(share);
    } else if (move === 'voidedOut') {
      const undone = row.reversalOfId === null ? undefined : outgoing.get(row.reversalOfId);
      if (undone) {
        inStock = inStock.add(undone.share);
        outgoing.delete(row.reversalOfId as number);
      }
    } else if (move === 'voidedIn') {
      const back = row.reversalOfId === null ? undefined : brought.get(row.reversalOfId);
      // The undo of a return: its goods leave again with the share they had brought
      for (const part of back ?? []) {
        inStock = inStock.subtract(part.share);
        const source = part.from === null ? undefined : outgoing.get(part.from);
        if (source) source.left = source.left.add(part.quantity);
      }
      if (back) brought.delete(row.reversalOfId as number);
      if (!step.balance.isPositive()) lose(inStock);
      else if (step.averageKept) lose(shareOf(quantity, balance, inStock));
    } else if (move === 'in' && row.id === receiptRowId) {
      // Goods sold before they arrived (negative stock) are not in the stock after the receipt
      const short = balance.isNegative() ? balance.multiply(-1) : fin(0);
      inStock = inStock.add(difference);
      lose(shareOf(short, quantity, fin(difference)));
    } else if (move === 'in' && row.bringsBack === 'average') {
      // a count or an import may also bring a cost of its own
      if (fin(row.unitPrice ?? 0).subtract(average).abs().lessThanOrEqual(KARDEX_WAC_TOLERANCE) && !perUnit.isZero()) {
        const share = balance.isPositive() ? inStock.multiply(quantity).divide(balance, SHARE_SCALE) : perUnit.multiply(quantity);
        inStock = inStock.add(share);
        brought.set(row.id, [{ from: null, use: row.use, quantity, share }]);
      }
    } else if (move === 'in' && row.bringsBack && row.bringsBack !== 'average') {
      let left = quantity;
      const parts: IncomingShare[] = [];
      for (const id of row.bringsBack) {
        const source = outgoing.get(id);
        if (!source || !left.isPositive() || !source.left.isPositive()) continue;
        const taken = left.lessThan(source.left) ? left : source.left;
        const share = shareOf(taken, source.quantity, source.share);
        inStock = inStock.add(share);
        parts.push({ from: id, use: source.use, quantity: taken, share });
        source.left = source.left.subtract(taken);
        left = left.subtract(taken);
      }
      brought.set(row.id, parts);
    }
    [balance, average] = [step.balance, step.wac];
    if (balance.isPositive()) perUnit = inStock.divide(balance, SHARE_SCALE);
  }
  if (!balance.isPositive()) lose(inStock);
  const shares: PriceFlowShare[] = [
    ...[...outgoing].map(([rowId, { use, quantity, share }]) => ({ rowId, incoming: false, use, quantity, share })),
    ...[...brought].flatMap(([rowId, parts]) => parts.map(({ use, quantity, share }) => ({ rowId, incoming: true, use, quantity, share }))),
  ].filter(row => row.quantity.isPositive() && !row.share.isZero());
  return { balance, perUnit, ...wholeRials(fin(difference), inStock, lost, shares) };
}

/**
 * Every row in whole rials, so that goods that come back bring exactly what was posted for them. What the rounding leaves
 * stays with the goods in stock, or goes to the largest row when the stock has no part of the difference.
 */
function wholeRials(difference: FinancialDecimal, inStock: FinancialDecimal, lost: FinancialDecimal, shares: readonly PriceFlowShare[]) {
  const rows = shares.map(row => ({ ...row, share: row.share.round(0) }));
  const lostRial = lost.round(0);
  let rest = difference.subtract(lostRial);
  for (const row of rows) rest = row.incoming ? rest.add(row.share) : rest.subtract(row.share);
  const stock = inStock.round(0).isZero() && rows.length > 0 ? fin(0) : rest;
  rest = rest.subtract(stock);
  if (!rest.isZero()) {
    const largest = rows.reduce((a, b) => (b.share.abs().greaterThan(a.share.abs()) ? b : a));
    largest.share = largest.incoming ? largest.share.subtract(rest) : largest.share.add(rest);
  }
  const used = new Map<PriceShareUse, FinancialDecimal>(lostRial.isZero() ? [] : [['count', lostRial]]);
  for (const row of rows) used.set(row.use, (used.get(row.use) ?? fin(0)).add(row.incoming ? row.share.negate() : row.share));
  return { stock, used: new Map([...used].filter(([, amount]) => !amount.isZero())), rows: rows.filter(row => !row.share.isZero()) };
}
