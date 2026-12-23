import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { PriceShareUse } from '../../lib/accounting/priceShare.js';
import { createKardexReplayer, type KardexReplayRow } from './kardexReplay.js';

/**
 * v12: where the difference of a purchase price belongs. When the price of a receipt is corrected later, a part of its goods
 * may have left the stock at the old average. This walk follows the difference through the item's Kardex in the order the
 * rows were recorded, the way the average cost itself moves: goods that leave take their share of it, goods that come back
 * bring theirs, and what is left at the end belongs to the goods still in stock.
 *
 * Example: 10 units received for 1,000,000 each instead of 10,000,000, then 2 sold. The difference is 90,000,000: 72,000,000
 * stays with the 8 units in stock and 18,000,000 goes to the cost of the 2 that were sold.
 */

export interface PriceFlowRow extends KardexReplayRow {
  /** Where an outgoing row's cost went, or whose cost an incoming row lowers that came back at the average of its day */
  use: PriceShareUse;
  /**
   * An incoming row that brings goods back: the outgoing rows it undoes in part (the invoice of a sales return, the rows of
   * a released allocation), or `average` when it names none and came back at the average cost of its day.
   */
  bringsBack?: readonly number[] | 'average';
}

/** The share one Kardex row carried out of the stock (or back into it), for the goods of it that are still there */
export interface PriceFlowShare { rowId: number; use: PriceShareUse; quantity: FinancialDecimal; share: FinancialDecimal }

export interface PriceDifferenceSplit {
  /** Goods in stock after the last row */
  balance: FinancialDecimal;
  /** Share of the goods still in stock */
  stock: FinancialDecimal;
  /** Share of the goods that left; whole rials, and the parts and `stock` add up to the difference exactly */
  used: Map<PriceShareUse, FinancialDecimal>;
  /** The same by row: an outgoing row that is undone later, or goods of it that come back, bring this share with them */
  rows: PriceFlowShare[];
}

/** Working precision of the shares; only the result is rounded to the rial */
const SHARE_SCALE = 12;

interface OutgoingShare { use: PriceShareUse; quantity: FinancialDecimal; share: FinancialDecimal }

export function splitPriceDifference(allRows: readonly PriceFlowRow[], receiptRowId: number, difference: DecimalValue): PriceDifferenceSplit {
  const rows = [...allRows].sort((a, b) => a.id - b.id);
  const replayer = createKardexReplayer(rows, 0);
  const outgoing = new Map<number, OutgoingShare>();
  /** What each incoming row brought back, and from which outgoing row (none for one at the average of its day) */
  const brought = new Map<number, (OutgoingShare & { from: number | null })[]>();
  const used = new Map<PriceShareUse, FinancialDecimal>();
  let balance = fin(0);
  /** The part of the difference that is in the stock now */
  let inStock = fin(0);

  const use = (where: PriceShareUse, share: FinancialDecimal) => {
    if (share.isZero()) return;
    used.set(where, (used.get(where) ?? fin(0)).add(share));
  };
  const leave = (where: PriceShareUse, share: FinancialDecimal) => {
    inStock = inStock.subtract(share);
    use(where, share);
  };
  const comeBack = (where: PriceShareUse, share: FinancialDecimal) => leave(where, share.multiply(-1));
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
    if (!balance.isPositive() && (move === 'in' || move === 'voidedOut')) leave('count', inStock);

    if (move === 'out') {
      const share = shareOf(quantity, balance, inStock);
      outgoing.set(row.id, { use: row.use, quantity, share });
      leave(row.use, share);
    } else if (move === 'voidedOut') {
      const undone = row.reversalOfId === null ? undefined : outgoing.get(row.reversalOfId);
      if (undone) {
        comeBack(undone.use, undone.share);
        outgoing.set(row.reversalOfId as number, { ...undone, share: fin(0), quantity: fin(0) });
      }
    } else if (move === 'voidedIn') {
      const back = row.reversalOfId === null ? undefined : brought.get(row.reversalOfId);
      // The undo of a return: its goods leave again with the share they had brought
      for (const part of back ?? []) {
        leave(part.use, part.share);
        const source = part.from === null ? undefined : outgoing.get(part.from);
        if (source) outgoing.set(part.from as number, { ...source, quantity: source.quantity.add(part.quantity), share: source.share.add(part.share) });
      }
      if (back) brought.delete(row.reversalOfId as number);
      if (!step.balance.isPositive()) leave('count', inStock);
      else if (step.averageKept) leave('count', shareOf(quantity, balance, inStock));
    } else if (move === 'in' && row.id === receiptRowId) {
      // Goods sold before they arrived (negative stock) are not in the stock after the receipt
      const short = balance.isNegative() ? balance.multiply(-1) : fin(0);
      inStock = inStock.add(difference);
      leave('count', shareOf(short, quantity, fin(difference)));
    } else if (move === 'in' && row.bringsBack === 'average') {
      if (balance.isPositive()) {
        const share = inStock.multiply(quantity).divide(balance, SHARE_SCALE);
        comeBack(row.use, share);
        brought.set(row.id, [{ from: null, use: row.use, quantity, share }]);
      }
    } else if (move === 'in' && row.bringsBack && row.bringsBack !== 'average') {
      let left = quantity;
      const parts: (OutgoingShare & { from: number | null })[] = [];
      for (const id of row.bringsBack) {
        const source = outgoing.get(id);
        if (!source || !left.isPositive() || !source.quantity.isPositive()) continue;
        const taken = left.lessThan(source.quantity) ? left : source.quantity;
        const share = shareOf(taken, source.quantity, source.share);
        comeBack(source.use, share);
        parts.push({ from: id, use: source.use, quantity: taken, share });
        outgoing.set(id, { ...source, quantity: source.quantity.subtract(taken), share: source.share.subtract(share) });
        left = left.subtract(taken);
      }
      brought.set(row.id, parts);
    }
    balance = step.balance;
  }
  if (!balance.isPositive()) leave('count', inStock);
  const rowShares = [
    ...[...outgoing].map(([rowId, { use: where, quantity, share }]) => ({ rowId, use: where, quantity, share: share.round(4) })),
    ...[...brought].flatMap(([rowId, parts]) => parts.map(({ use: where, quantity, share }) => ({ rowId, use: where, quantity, share: share.round(4) }))),
  ].filter(row => row.quantity.isPositive() && !row.share.isZero());
  return { balance, ...wholeRials(fin(difference), inStock, used), rows: rowShares };
}

/** Every part in whole rials; the largest one takes what the rounding left, so nothing is lost and nothing is added */
function wholeRials(difference: FinancialDecimal, inStock: FinancialDecimal, used: Map<PriceShareUse, FinancialDecimal>) {
  const stock = inStock.round(0);
  const parts = [...used].map(([use, share]) => ({ use, share: share.round(0) }));
  let rest = difference.subtract(stock);
  for (const part of parts) rest = rest.subtract(part.share);
  if (rest.isZero() || parts.length === 0) return { stock: stock.add(rest), used: wholeParts(parts) };
  const largest = parts.reduce((a, b) => (b.share.abs().greaterThan(a.share.abs()) ? b : a));
  largest.share = largest.share.add(rest);
  return { stock, used: wholeParts(parts) };
}

const wholeParts = (parts: ReadonlyArray<{ use: PriceShareUse; share: FinancialDecimal }>) =>
  new Map(parts.filter(part => !part.share.isZero()).map(part => [part.use, part.share]));
