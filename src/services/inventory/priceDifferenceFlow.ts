import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { PriceShareUse } from '../../lib/accounting/priceShare.js';
import { KARDEX_WAC_TOLERANCE, costBackToSupplier, createKardexReplayer, supplierReturnUnitCost, valueLeftBehind, type KardexReplayRow } from './kardexReplay.js';
import { ReceiptGoodsHeld } from './receiptGoodsHeld.js';

/**
 * v12: where the difference of a purchase price belongs. When the price of a receipt is corrected later, a part of its goods
 * may have left the stock at the old average. The item's whole Kardex is played twice by the rules of the live engine, with
 * every receipt at the cost its corrections gave it: once with the cost of the corrected line until now, once with the new
 * one. What each row, the stock and the stock difference changed between the two is their share. So the books end where the
 * right price from the start would have left them, also where the engine's rules are not proportional (a void never leaves the
 * stock a negative value), and one more correction goes back exactly the same way.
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
  /** Goods that go back to their supplier: the rows they had come in with, whose cost they take with them */
  takesBack?: readonly number[];
  /** The goods stay for good: a released allocation is not taken back, as the void of a return does */
  forGood?: boolean;
  /** Rials: what the corrections made the cost of a receipt line, or `null` for a line without a price; absent for a row that keeps its own cost */
  cost?: FinancialDecimal | null;
}

/**
 * The share one Kardex row carries, for its whole quantity: out of the stock for an outgoing row, back into it for an incoming
 * one. The cost of the row's goods is the row's own cost and this. Goods of an outgoing row that came back stand on the row
 * they came back with, so an outgoing row keeps its whole share.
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
  /** What the right average cost of the item moved by, whatever is in stock */
  average: FinancialDecimal;
  /** The right average cost of the item is next to none */
  worthless: boolean;
  /** The rows whose goods have no cost any more, each with a share of zero */
  emptied: PriceFlowShare[];
  /**
   * Goods that were used at a cost would have been used at next to none, and may still come back (a void, a return, a
   * release). Goods a count missed are not meant: a count needs no cost, and its void brings them back at what they left at.
   */
  leftWithoutCost: boolean;
}

/** The cost of one receipt line until now and from now on, in rials; `null`: without a price, at the average cost of its day */
export interface CostChange {
  rowId: number;
  before: FinancialDecimal | null;
  after: FinancialDecimal | null;
  /** what the correction adds to the value of the goods: the total of the split */
  difference: DecimalValue;
}

/** Working precision; only the result is rounded to the rial */
const SCALE = 12;

/** `left`: the goods of an outgoing row that did not come back yet; `open`: the ones that did not come back for good */
interface OutgoingCost { use: PriceShareUse; quantity: FinancialDecimal; cost: FinancialDecimal; left: FinancialDecimal; open: FinancialDecimal }
/** `from`: the outgoing row whose goods came back; none for goods at the average cost or at a cost of their own */
interface IncomingCost { from: number | null; use: PriceShareUse; quantity: FinancialDecimal; cost: FinancialDecimal }

interface PlayedKardex {
  balance: FinancialDecimal;
  average: FinancialDecimal;
  outgoing: Map<number, OutgoingCost>;
  incoming: Map<number, IncomingCost[]>;
  held: ReceiptGoodsHeld;
}

const costOf = (parts: readonly IncomingCost[]) => parts.reduce((sum, part) => sum.add(part.cost), fin(0));

/**
 * The Kardex with each receipt at its right cost (`costs` before the row's own `cost`); corrections (`value` rows) are in those
 * costs. `followed`: receipt rows whose goods are followed beside those of the returns to a supplier.
 */
function playKardex(rows: readonly PriceFlowRow[], costs: ReadonlyMap<number, FinancialDecimal | null>, followed: readonly number[] = []): PlayedKardex {
  const books = createKardexReplayer([...rows], 0);
  const outgoing = new Map<number, OutgoingCost>();
  const incoming = new Map<number, IncomingCost[]>();
  const held = new ReceiptGoodsHeld(new Set([...followed, ...rows.flatMap(row => row.takesBack ?? [])]));
  let [balance, average, bookAverage] = [fin(0), fin(0), fin(0)];

  const enter = (row: PriceFlowRow, quantity: FinancialDecimal, cost: FinancialDecimal) => {
    // goods without a cost leave the average as it is (`FinancialMath.calculateWAC`), but not the ones that a correction took it
    // from, nor the ones that come back from a voided row (`averageWithGoodsBack`)
    if (!cost.isPositive() && !fin(row.unitPrice ?? 0).isPositive() && row.reversalOfId === null) return;
    average = balance.isPositive() ? balance.multiply(average).add(cost).divide(balance.add(quantity), SCALE) : cost.divide(quantity, SCALE);
  };
  const incomingOf = (row: PriceFlowRow, quantity: FinancialDecimal): IncomingCost[] => {
    const cost = costs.has(row.id) ? costs.get(row.id) : row.cost;
    if (cost) return [{ from: null, use: row.use, quantity, cost }];
    // a receipt line whose price is taken away is a donated one; found goods stay the count's
    const use = cost === null && row.bringsBack !== 'average' ? 'donated' : row.use;
    const own = (amount: FinancialDecimal): IncomingCost => ({ from: null, use, quantity: amount, cost: amount.multiply(row.unitPrice ?? 0) });
    if (cost === null || row.bringsBack === 'average') {
      // a count or an import may also bring a cost of its own; goods that came in at an average nothing stands behind any more have none
      const atAverage = (average.isPositive() || bookAverage.isPositive()) && fin(row.unitPrice ?? 0).subtract(bookAverage).abs().lessThanOrEqual(KARDEX_WAC_TOLERANCE);
      return [atAverage ? { ...own(quantity), cost: quantity.multiply(average) } : own(quantity)];
    }
    let left = quantity;
    const parts: IncomingCost[] = [];
    for (const id of row.bringsBack ?? []) {
      const source = outgoing.get(id);
      if (!source || !left.isPositive() || !source.left.isPositive()) continue;
      const taken = left.lessThan(source.left) ? left : source.left;
      parts.push({ from: id, use: source.use, quantity: taken, cost: source.cost.multiply(taken).divide(source.quantity, SCALE) });
      source.left = source.left.subtract(taken);
      if (row.forGood) source.open = source.open.subtract(taken);
      left = left.subtract(taken);
    }
    return left.isPositive() ? [...parts, own(left)] : parts;
  };

  for (const row of rows) {
    const move = books.moveOf(row);
    const step = books.apply(row);
    if (move === null || step === null) continue;
    const quantity = fin(row.quantity);
    if (move === 'out') {
      outgoing.set(row.id, { use: row.use, quantity, cost: quantity.multiply(average), left: quantity, open: quantity });
      held.leave(row.id, quantity, balance);
    } else if (move === 'supplierReturn') {
      // at the right cost of the receipt they go back from, by the rule of the engine
      const own = row.takesBack ?? [];
      const parts = own.flatMap(id => incoming.get(id) ?? []);
      const received = parts.reduce((sum, part) => sum.add(part.quantity), fin(0));
      const unitCost = received.isPositive()
        ? supplierReturnUnitCost(balance, average, quantity, { unitCost: costOf(parts).divide(received, SCALE), held: held.of(own, balance) })
        : row.unitPrice ?? 0;
      const back = costBackToSupplier(balance, average, quantity, unitCost);
      held.leave(row.id, quantity, balance, own);
      outgoing.set(row.id, { use: row.use, quantity, cost: quantity.multiply(back.unitCost), left: quantity, open: quantity });
      average = back.average;
    } else if (move === 'in') {
      const parts = incomingOf(row, quantity);
      incoming.set(row.id, parts);
      held.enter(row.id, quantity, parts.flatMap(({ from, quantity: part }) => (from === null ? [] : [{ from, quantity: part, taken: outgoing.get(from)!.quantity }])));
      enter(row, quantity, costOf(parts));
    } else if (move === 'voidedOut') {
      const undone = outgoing.get(row.reversalOfId ?? 0);
      enter(row, quantity, undone?.cost ?? quantity.multiply(row.unitPrice ?? 0));
      outgoing.delete(row.reversalOfId ?? 0);
      held.undoLeave(row.reversalOfId ?? 0);
    } else if (move === 'voidedIn') {
      const parts = incoming.get(row.reversalOfId ?? 0);
      const value = valueLeftBehind(balance, average, quantity, parts ? costOf(parts).divide(quantity, SCALE) : row.unitPrice ?? 0);
      // as `createKardexReplayer`: goods left behind keep their average rather than a negative value
      if (step.balance.isPositive() && !value.isNegative()) average = value.divide(step.balance, SCALE);
      for (const part of parts ?? []) {
        const source = part.from === null ? undefined : outgoing.get(part.from);
        if (source) source.left = source.left.add(part.quantity);
      }
      incoming.delete(row.reversalOfId ?? 0);
      held.undoEnter(row.reversalOfId ?? 0, step.balance);
    }
    [balance, bookAverage] = [step.balance, step.wac];
  }
  return { balance, average, outgoing, incoming, held };
}

/** How much of the goods of these receipt rows is in stock now */
export function receiptGoodsHeldNow(allRows: readonly PriceFlowRow[], receiptRows: readonly number[]): FinancialDecimal {
  const { held, balance } = playKardex([...allRows].sort((a, b) => a.id - b.id), new Map(), receiptRows);
  return held.of(receiptRows, balance);
}

export function splitPriceDifference(allRows: readonly PriceFlowRow[], change: CostChange, corrected: ReadonlyMap<number, FinancialDecimal | null> = new Map()): PriceDifferenceSplit {
  const rows = [...allRows].sort((a, b) => a.id - b.id);
  const before = playKardex(rows, new Map(corrected).set(change.rowId, change.before));
  const after = playKardex(rows, new Map(corrected).set(change.rowId, change.after));
  const difference = fin(change.difference);
  const shares: SplitShare[] = [];
  // the two plays move the same goods, so their rows and parts are the same
  for (const [rowId, row] of after.outgoing) {
    shares.push({ rowId, incoming: false, use: row.use, quantity: row.quantity, share: row.cost.subtract(before.outgoing.get(rowId)?.cost ?? 0), from: null, isOut: row.left.isPositive() });
  }
  let entered = fin(0);
  for (const [rowId, parts] of after.incoming) {
    const own = parts.map(({ from, use, quantity, cost }, place) => ({ rowId, incoming: true, use, quantity, share: cost.subtract(before.incoming.get(rowId)?.[place]?.cost ?? 0), from, isOut: false }));
    for (const share of own) entered = entered.add(share.share);
    if (rowId !== change.rowId) shares.push(...own);
  }
  // a line that has no price any more: its row stands at what the donated goods' income was credited with, less or plus this
  if (change.after === null && change.before !== null) {
    const parts = after.incoming.get(change.rowId) ?? [];
    shares.push(...parts.map(({ use, quantity, cost }) => ({ rowId: change.rowId, incoming: true, use, quantity, share: cost.subtract(difference).subtract(change.before ?? 0), from: null, isOut: false })));
  }
  const { balance } = after;
  const inStock = balance.isPositive() ? balance.multiply(after.average.subtract(before.average)) : fin(0);
  // what entered and is neither on a row nor in the stock went the way of a stock difference
  let lost = entered.subtract(inStock);
  for (const { incoming, share } of shares) if (!incoming) lost = lost.subtract(share);
  const leftWithoutCost = [...after.outgoing].some(([rowId, row]) => {
    const earlier = before.outgoing.get(rowId);
    return row.use !== 'count' && row.open.isPositive() && nextToNothing(row) && earlier !== undefined && !nextToNothing(earlier);
  });
  const worthless = after.average.lessThan(NEXT_TO_NOTHING);
  const emptied = [
    ...[...after.outgoing].map(([rowId, { use, quantity, cost }]) => ({ rowId, incoming: false, use, quantity, cost })),
    ...[...after.incoming].filter(([, parts]) => parts.length > 0).map(([rowId, parts]) => (
      { rowId, incoming: true, use: parts[0].use, quantity: parts.reduce((sum, part) => sum.add(part.quantity), fin(0)), cost: costOf(parts) })),
  ].filter(row => row.cost.round(4).isZero()).map(({ rowId, incoming, use, quantity }) => ({ rowId, incoming, use, quantity, share: fin(0) }));
  return { balance, average: after.average.subtract(before.average), worthless, emptied, leftWithoutCost, ...wholeRials(difference, balance, inStock, lost, shares.filter(row => row.quantity.isPositive() && !row.share.isZero())) };
}

/**
 * The live engine brings goods without a cost back at the average of the goods in stock. A row is stored in whole rials and its
 * unit cost to 4 decimals, so a cost of a rial or two, or of less than a hundredth of a rial for a unit, may read as none.
 */
const NEXT_TO_NOTHING = fin('0.01');
const nextToNothing = ({ cost, quantity }: OutgoingCost) => cost.lessThan(2) || cost.lessThan(quantity.multiply(NEXT_TO_NOTHING));

/** A share before the rounding: the outgoing row an incoming one brings back, and whether goods of an outgoing row are still out */
interface SplitShare extends PriceFlowShare { from: number | null; isOut: boolean }

/** The parts of a row are divided to `SCALE`, so half a rial can come back as a hair less than half */
const wholeRial = (amount: FinancialDecimal) => amount.round(6).round(0);

/**
 * Each row in whole rials. The rows that bring back the goods of an outgoing row are rounded together, so an outgoing row whose
 * goods all came back and those rows are worth the same: a project they were released from is left with nothing.
 */
function roundedShares(shares: readonly SplitShare[]): SplitShare[] {
  const back = new Map<number, { exact: FinancialDecimal; rounded: FinancialDecimal }>();
  return shares.map(row => {
    if (row.from === null) return { ...row, share: wholeRial(row.share) };
    const sum = back.get(row.from) ?? { exact: fin(0), rounded: fin(0) };
    const exact = sum.exact.add(row.share);
    const rounded = wholeRial(exact);
    back.set(row.from, { exact, rounded });
    return { ...row, share: rounded.subtract(sum.rounded) };
  });
}

/**
 * Every row in whole rials, so that goods that come back bring exactly what was posted for them. What the rounding leaves stays
 * with the goods in stock while it is no more than a rial for each unit of them. Else (hardly any goods, very many rows, or a
 * stock without a part of the difference) the rows take it, a rial each from the largest on: the ones whose goods are still
 * out, so that a row and the ones that brought its goods back stay equal. With all of them back it stays with the stock.
 */
function wholeRials(difference: FinancialDecimal, balance: FinancialDecimal, inStock: FinancialDecimal, lost: FinancialDecimal, shares: readonly SplitShare[]) {
  const rows = roundedShares(shares);
  let lostRial = lost.round(0);
  let stock = inStock.round(0).isZero() ? fin(0) : inStock.round(0);
  let rest = difference.subtract(lostRial).subtract(stock);
  for (const row of rows) rest = row.incoming ? rest.add(row.share) : rest.subtract(row.share);

  if (balance.isPositive() && (rows.length === 0 || (!stock.isZero() && !balance.lessThan(1) && !rest.abs().greaterThan(balance)))) stock = stock.add(rest);
  else if (rows.length === 0) lostRial = lostRial.add(rest);
  else if (balance.isPositive() && !rows.some(row => row.isOut)) stock = stock.add(rest);
  else {
    const add = (row: PriceFlowShare, amount: FinancialDecimal) => { row.share = row.incoming ? row.share.subtract(amount) : row.share.add(amount); };
    const open = rows.filter(row => row.isOut);
    const largest = (open.length > 0 ? open : [...rows]).sort((a, b) => (a.share.abs().greaterThan(b.share.abs()) ? -1 : Number(b.share.abs().greaterThan(a.share.abs()))));
    const rial = fin(rest.isNegative() ? -1 : 1);
    for (let place = 0; !rest.abs().lessThan(1); place = (place + 1) % largest.length) {
      add(largest[place], rial);
      rest = rest.subtract(rial);
    }
    add(largest[0], rest);
  }

  const used = new Map<PriceShareUse, FinancialDecimal>(lostRial.isZero() ? [] : [['count', lostRial]]);
  for (const row of rows) used.set(row.use, (used.get(row.use) ?? fin(0)).add(row.incoming ? row.share.negate() : row.share));
  return {
    stock, used: new Map([...used].filter(([, amount]) => !amount.isZero())),
    rows: rows.filter(row => !row.share.isZero()).map(({ rowId, incoming, use, quantity, share }) => ({ rowId, incoming, use, quantity, share })),
  };
}
