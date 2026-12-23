import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';

/**
 * v12: where the goods a project delivered went, for one item, from its Kardex rows («سود پروژه‌ها»).
 *
 * The goods of a project and those bought or made for stock stand in one stock, so what was sold is matched to what came in:
 *
 * 1. What names its project claims the project's own goods, whatever was sold in between: an invoice of the project also
 *    those delivered after it, and an issue back to the project those that can still be there. Goods taken before any
 *    delivery, or after the stock ran out and was filled again, are a material of the project, unless the stock was empty
 *    and its own came in later on the same day. An allocation gives materials, so it takes the project's own goods only as
 *    far as the other goods in stock do not suffice. Waste is a loss of the finished goods; a remittance or an allocation
 *    sends them back for rework, so they count as delivered only when they come in again.
 * 2. The day orders everything. A claim takes the oldest of the project's goods that stand in stock on its day, and every
 *    other movement the oldest goods there (the owner's decision of 2 Dey 1405), but for those a later claim would miss. A
 *    sale that names no project is then an estimated sale of the project whose goods it took, and waste that names none an
 *    estimated loss of it; anything else that left is neither.
 *
 * Goods that left before any came in wait for the next ones. Within a day the rows are in the order of their registration.
 * The caller leaves out voided rows and transfers, and takes a return off the sale it came back from.
 */
export type StockUse =
  | { kind: 'delivery'; projectId: number }
  | { kind: 'arrival' }
  | { kind: 'project_issue'; projectId: number; by: 'allocation' | 'remittance' | 'waste' }
  | { kind: 'sale'; documentId: number; projectId: number | null }
  /** waste that names no project */
  | { kind: 'waste' }
  /** with a project: its invoice that no report turns into rials, which takes the project's goods without a sale */
  | { kind: 'outflow'; documentId: number | null; projectId: number | null };

export interface StockMovement {
  id: number;
  /** ISO day */
  day: string;
  /** above zero, whatever the direction */
  quantity: FinancialDecimal;
  use: StockUse;
}

export interface ProjectStockMatch {
  /** brought in, less what went back to the project for rework; the sum of the five parts below */
  delivered: FinancialDecimal;
  /** came in and went back to the project for rework */
  sentBack: FinancialDecimal;
  /** of the invoices that name the project, by document */
  linkedSales: Map<number, FinancialDecimal>;
  /** of invoices without a project, by document */
  estimatedSales: Map<number, FinancialDecimal>;
  wasted: FinancialDecimal;
  /** of `wasted`, what waste without a project took */
  wastedEstimated: FinancialDecimal;
  /** left the stock without a sale of the project and without being waste */
  otherOut: FinancialDecimal;
  /** the documents `otherOut` left by */
  otherDocuments: Set<number>;
  inStock: FinancialDecimal;
  /** per Kardex row of an issue to the project: how much of it was the project's own finished goods */
  ownIssues: Map<number, FinancialDecimal>;
}

interface Lot {
  projectId: number | null;
  day: string;
  left: FinancialDecimal;
}

/** goods of a project that a row naming it takes; they leave with the row, or with the later delivery an invoice waited for */
interface Claim {
  row: StockMovement;
  projectId: number;
  quantity: FinancialDecimal;
}

const emptyMatch = (): ProjectStockMatch => ({
  delivered: fin(0), sentBack: fin(0), linkedSales: new Map(), estimatedSales: new Map(), wasted: fin(0), wastedEstimated: fin(0), otherOut: fin(0), otherDocuments: new Set(),
  inStock: fin(0), ownIssues: new Map(),
});

export const lesser = (a: FinancialDecimal, b: FinancialDecimal) => (a.lessThan(b) ? a : b);
const positive = (value: FinancialDecimal) => (value.isPositive() ? value : fin(0));

const amountIn = <K>(map: Map<K, FinancialDecimal>, key: K): FinancialDecimal => map.get(key) ?? fin(0);
const addTo = <K>(map: Map<K, FinancialDecimal>, key: K, quantity: FinancialDecimal) => map.set(key, amountIn(map, key).add(quantity));

const comesIn = (use: StockUse) => use.kind === 'delivery' || use.kind === 'arrival';
const projectOf = (use: StockUse): number | null => ('projectId' in use ? use.projectId : null);
const lotOf = ({ day, quantity, use }: StockMovement): Lot => ({ projectId: projectOf(use), day, left: quantity });

/** takes up to `wanted` from the lots in their order, at most `most` of each, and returns what was not found */
function take(
  lots: readonly Lot[], wanted: FinancialDecimal, onTaken: (lot: Lot, quantity: FinancialDecimal) => void, most: (lot: Lot) => FinancialDecimal = lot => lot.left,
): FinancialDecimal {
  let missing = wanted;
  for (const lot of lots) {
    if (!missing.isPositive()) break;
    const quantity = lesser(most(lot), missing);
    if (!quantity.isPositive()) continue;
    lot.left = lot.left.subtract(quantity);
    missing = missing.subtract(quantity);
    onTaken(lot, quantity);
  }
  return missing;
}

/** the goods of the project behind the others or before them, each part from the oldest on */
function sorted(lots: readonly Lot[], projectId: number, own: 'first' | 'last'): Lot[] {
  const [ownLots, others] = [lots.filter(lot => lot.projectId === projectId), lots.filter(lot => lot.projectId !== projectId)];
  return own === 'first' ? [...ownLots, ...others] : [...others, ...ownLots];
}

/** the stock as every row would leave it on its own day, without a look at what comes later; tells what of a project's own goods a row takes */
function shelf(): (row: StockMovement) => FinancialDecimal {
  let lots: Lot[] = [];
  let owed = fin(0);
  return row => {
    const { use, quantity } = row;
    let own = fin(0);
    if (comesIn(use)) {
      const covered = lesser(owed, quantity);
      owed = owed.subtract(covered);
      lots = [...lots.filter(lot => lot.left.isPositive()), { ...lotOf(row), left: quantity.subtract(covered) }];
      return own;
    }
    const projectId = projectOf(use);
    const order = projectId === null ? lots : sorted(lots, projectId, use.kind === 'project_issue' && use.by === 'allocation' ? 'last' : 'first');
    owed = owed.add(take(order, quantity, (lot, taken) => { if (projectId !== null && lot.projectId === projectId) own = own.add(taken); }));
    return own;
  };
}

/** the claims of the rows that name a project, by the row they leave with */
function claimsOf(rows: readonly StockMovement[]): Map<number, Claim[]> {
  const claims = new Map<number, Claim[]>();
  /** what a project delivered and none of its rows claimed yet, sold in between or not */
  const unclaimed = new Map<number, FinancialDecimal>();
  const waitingInvoices = new Map<number, Array<{ row: StockMovement; missing: FinancialDecimal }>>();
  /** at most this much of each project's goods can still stand in stock: never more than the stock was at any time since */
  const present = new Map<number, FinancialDecimal>();
  /** the same for the goods of all projects together */
  let presentOfAll = fin(0);
  let onHand = fin(0);
  const ownOnShelf = shelf();
  const claim = (leavesWith: number, row: StockMovement, projectId: number, most: FinancialDecimal): FinancialDecimal => {
    const quantity = lesser(most, amountIn(unclaimed, projectId));
    if (quantity.isPositive()) {
      claims.set(leavesWith, [...(claims.get(leavesWith) ?? []), { row, projectId, quantity }]);
      addTo(unclaimed, projectId, quantity.negate());
    }
    return quantity;
  };
  for (const row of rows) {
    const { id, quantity, use } = row;
    const own = ownOnShelf(row);
    onHand = comesIn(use) ? onHand.add(quantity) : onHand.subtract(quantity);
    if (use.kind === 'delivery') {
      addTo(unclaimed, use.projectId, quantity);
      for (const invoice of waitingInvoices.get(use.projectId) ?? []) invoice.missing = invoice.missing.subtract(claim(id, invoice.row, use.projectId, invoice.missing));
      addTo(present, use.projectId, quantity);
      presentOfAll = presentOfAll.add(quantity);
    } else if (use.kind === 'project_issue') {
      const most = lesser(use.by === 'allocation' ? own : quantity, lesser(amountIn(present, use.projectId), presentOfAll));
      const taken = claim(id, row, use.projectId, most);
      addTo(present, use.projectId, taken.negate());
      presentOfAll = presentOfAll.subtract(taken);
    } else if ((use.kind === 'sale' || use.kind === 'outflow') && use.projectId !== null) {
      const missing = quantity.subtract(claim(id, row, use.projectId, quantity));
      if (missing.isPositive()) waitingInvoices.set(use.projectId, [...(waitingInvoices.get(use.projectId) ?? []), { row, missing }]);
    }
    const stock = positive(onHand);
    presentOfAll = lesser(presentOfAll, stock);
    for (const [projectId, most] of present) present.set(projectId, lesser(most, stock));
  }
  return claims;
}

/** for each row that names a project: how much of its goods in stock the claims after the row need, beyond what is still to be delivered */
function keptAfter(rows: readonly StockMovement[], claims: Map<number, Claim[]>): Map<number, FinancialDecimal> {
  const kept = new Map<number, FinancialDecimal>();
  const needed = new Map<number, FinancialDecimal>();
  for (const { id, quantity, use } of [...rows].reverse()) {
    const projectId = projectOf(use);
    if (projectId === null) continue;
    kept.set(id, amountIn(needed, projectId));
    for (const claim of claims.get(id) ?? []) addTo(needed, projectId, claim.quantity);
    if (use.kind === 'delivery') needed.set(projectId, positive(amountIn(needed, projectId).subtract(quantity)));
  }
  return kept;
}

export function matchProjectStock(movements: readonly StockMovement[]): Map<number, ProjectStockMatch> {
  const rows = [...movements].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.id - b.id));
  const claims = claimsOf(rows);
  const kept = keptAfter(rows, claims);
  const claimedBy = new Map<number, FinancialDecimal>();
  for (const claim of [...claims.values()].flat()) addTo(claimedBy, claim.row.id, claim.quantity);

  const matches = new Map<number, ProjectStockMatch>();
  const matchOf = (projectId: number): ProjectStockMatch => {
    const match = matches.get(projectId) ?? emptyMatch();
    matches.set(projectId, match);
    return match;
  };
  /** goods of the project left with a row; `named`: with one that names it, so it is no estimate */
  const leaves = (projectId: number, { id, use }: StockMovement, quantity: FinancialDecimal, named: boolean) => {
    const match = matchOf(projectId);
    if (use.kind === 'sale' && (named || use.projectId === null)) {
      addTo(named ? match.linkedSales : match.estimatedSales, use.documentId, quantity);
    } else if (use.kind === 'waste') {
      match.wasted = match.wasted.add(quantity);
      match.wastedEstimated = match.wastedEstimated.add(quantity);
    } else if (use.kind === 'project_issue' && named) {
      addTo(match.ownIssues, id, quantity);
      if (use.by === 'waste') {
        match.wasted = match.wasted.add(quantity);
      } else {
        match.delivered = match.delivered.subtract(quantity);
        match.sentBack = match.sentBack.add(quantity);
      }
    } else {
      match.otherOut = match.otherOut.add(quantity);
      if (use.kind === 'outflow' && use.documentId !== null) match.otherDocuments.add(use.documentId);
    }
  };

  let lots: Lot[] = [];
  const standing = new Map<number, FinancialDecimal>();
  const keep = new Map<number, FinancialDecimal>();
  const waiting: Array<{ row: StockMovement; missing: FinancialDecimal }> = [];
  const free = ({ projectId, left }: Lot) => (projectId === null ? left : lesser(left, amountIn(standing, projectId).subtract(amountIn(keep, projectId))));
  /** the oldest goods no later claim needs; an issue to a project comes to the project's own only after the others, as it has claimed what is its own */
  const takeOldest = (row: StockMovement, wanted: FinancialDecimal): FinancialDecimal => {
    const issuedTo = row.use.kind === 'project_issue' ? row.use.projectId : null;
    return take(issuedTo === null ? lots : sorted(lots, issuedTo, 'last'), wanted, ({ projectId, day }, quantity) => {
      if (projectId === null) return;
      addTo(standing, projectId, quantity.negate());
      // what the project delivered on a later day can't be what the issue took
      leaves(projectId, row, quantity, projectId === issuedTo && day <= row.day);
    }, free);
  };
  for (const row of rows) {
    const { id, quantity, use } = row;
    const projectId = projectOf(use);
    if (comesIn(use)) {
      lots = [...lots.filter(lot => lot.left.isPositive()), lotOf(row)];
      if (projectId !== null) {
        addTo(standing, projectId, quantity);
        matchOf(projectId).delivered = matchOf(projectId).delivered.add(quantity);
      }
    }
    for (const claim of claims.get(id) ?? []) {
      take(lots.filter(lot => lot.projectId === claim.projectId), claim.quantity, (_, taken) => {
        addTo(standing, claim.projectId, taken.negate());
        leaves(claim.projectId, claim.row, taken, true);
      });
    }
    if (projectId !== null) keep.set(projectId, amountIn(kept, id));
    if (comesIn(use)) {
      for (const out of waiting) out.missing = takeOldest(out.row, out.missing);
      while (waiting.length > 0 && !waiting[0].missing.isPositive()) waiting.shift();
    } else {
      const missing = takeOldest(row, quantity.subtract(amountIn(claimedBy, id)));
      if (missing.isPositive()) waiting.push({ row, missing });
    }
  }
  for (const [projectId, left] of standing) matchOf(projectId).inStock = left;
  return matches;
}
