import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';

/**
 * v12: where the goods a project delivered went, for one item, from its Kardex rows («سود پروژه‌ها»).
 *
 * The goods of a project and those bought or made for stock stand in one stock, so what was sold is matched to what came in:
 *
 * 1. What names its project comes first, whatever was sold in between: an invoice of the project takes the project's own
 *    goods, also those delivered after it, and an issue of the project's own goods back to it takes those that can still be
 *    there. Goods taken before any delivery, or after the stock ran out and was filled again, are a material of the project,
 *    unless the stock was empty and its own came in later on the same day. Waste is a loss of the finished goods; a
 *    remittance or an allocation sends them back for rework, so they count as delivered only when they come in again.
 * 2. Every other movement takes the oldest goods in stock (the owner's decision of 2 Dey 1405). A sale that names no project
 *    is then an estimated sale of the project whose goods it took, and waste that names none an estimated loss of it;
 *    anything else that left is neither.
 *
 * Goods that left before any came in wait for the next ones. The day orders the rows, and within a day their registration.
 * The caller leaves out voided rows and transfers, and takes a return off the sale it came back from.
 */
export type StockUse =
  | { kind: 'delivery'; projectId: number }
  | { kind: 'arrival' }
  | { kind: 'project_issue'; projectId: number; waste: boolean }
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

const emptyMatch = (): ProjectStockMatch => ({
  delivered: fin(0), sentBack: fin(0), linkedSales: new Map(), estimatedSales: new Map(), wasted: fin(0), wastedEstimated: fin(0), otherOut: fin(0), otherDocuments: new Set(),
  inStock: fin(0), ownIssues: new Map(),
});

export const lesser = (a: FinancialDecimal, b: FinancialDecimal) => (a.lessThan(b) ? a : b);

const addTo = (map: Map<number, FinancialDecimal>, key: number, quantity: FinancialDecimal) => map.set(key, (map.get(key) ?? fin(0)).add(quantity));

/** takes up to `wanted` from the lots in their order and returns what was not found */
function take(lots: Lot[], wanted: FinancialDecimal, onTaken: (lot: Lot, quantity: FinancialDecimal) => void): FinancialDecimal {
  let missing = wanted;
  for (const lot of lots) {
    if (!missing.isPositive()) break;
    if (!lot.left.isPositive()) continue;
    const quantity = lesser(lot.left, missing);
    lot.left = lot.left.subtract(quantity);
    missing = missing.subtract(quantity);
    onTaken(lot, quantity);
  }
  return missing;
}

export function matchProjectStock(movements: readonly StockMovement[]): Map<number, ProjectStockMatch> {
  const rows = [...movements].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.id - b.id));
  const matches = new Map<number, ProjectStockMatch>();
  const matchOf = (projectId: number): ProjectStockMatch => {
    const match = matches.get(projectId) ?? emptyMatch();
    matches.set(projectId, match);
    return match;
  };

  /** the project's own finished goods that an issue brought back to it */
  const takeBack = (projectId: number, row: number, waste: boolean, quantity: FinancialDecimal) => {
    const match = matchOf(projectId);
    addTo(match.ownIssues, row, quantity);
    if (waste) {
      match.wasted = match.wasted.add(quantity);
    } else {
      match.delivered = match.delivered.subtract(quantity);
      match.sentBack = match.sentBack.add(quantity);
    }
  };
  const leaveOtherwise = (projectId: number, use: StockUse, quantity: FinancialDecimal) => {
    const match = matchOf(projectId);
    match.otherOut = match.otherOut.add(quantity);
    if (use.kind === 'outflow' && use.documentId !== null) match.otherDocuments.add(use.documentId);
  };
  /** an invoice of the project takes its goods: a sale, or no sale when it has no amount in rials */
  const takeByInvoice = (projectId: number, use: StockUse, lotsOfProject: Lot[], wanted: FinancialDecimal) => take(lotsOfProject, wanted, (_, taken) => {
    if (use.kind === 'sale') addTo(matchOf(projectId).linkedSales, use.documentId, taken);
    else leaveOtherwise(projectId, use, taken);
  });

  // 1. what names its project
  const lotOf = new Map<number, Lot>();
  const ownLots = new Map<number, Lot[]>();
  const waitingInvoices = new Map<number, Array<{ row: number; use: StockUse; missing: FinancialDecimal }>>();
  const rest = new Map<number, FinancialDecimal>();
  let onHand = fin(0);
  /** at most this much of each project's goods can still stand in stock: never more than the stock was at any time since */
  const present = new Map<number, FinancialDecimal>();
  /** the same for the goods of all projects together */
  let presentOfAll = fin(0);
  for (const { id, day, quantity, use } of rows) {
    const comesIn = use.kind === 'delivery' || use.kind === 'arrival';
    onHand = comesIn ? onHand.add(quantity) : onHand.subtract(quantity);
    if (use.kind === 'delivery') {
      const match = matchOf(use.projectId);
      match.delivered = match.delivered.add(quantity);
      const lot: Lot = { projectId: use.projectId, day, left: quantity };
      lotOf.set(id, lot);
      const own = ownLots.get(use.projectId) ?? [];
      own.push(lot);
      ownLots.set(use.projectId, own);
      for (const invoice of waitingInvoices.get(use.projectId) ?? []) {
        invoice.missing = takeByInvoice(use.projectId, invoice.use, [lot], invoice.missing);
        rest.set(invoice.row, invoice.missing);
      }
    } else if (use.kind === 'arrival') {
      lotOf.set(id, { projectId: null, day, left: quantity });
    } else if (use.kind === 'project_issue') {
      const own = lesser(quantity, lesser(present.get(use.projectId) ?? fin(0), presentOfAll));
      const missing = take(ownLots.get(use.projectId) ?? [], own, (_, taken) => takeBack(use.projectId, id, use.waste, taken));
      rest.set(id, quantity.subtract(own).add(missing));
      const taken = own.subtract(missing);
      present.set(use.projectId, (present.get(use.projectId) ?? fin(0)).subtract(taken));
      presentOfAll = presentOfAll.subtract(taken);
    } else if ((use.kind === 'sale' || use.kind === 'outflow') && use.projectId !== null) {
      const { projectId } = use;
      const missing = takeByInvoice(projectId, use, ownLots.get(projectId) ?? [], quantity);
      rest.set(id, missing);
      if (missing.isPositive()) {
        const invoices = waitingInvoices.get(projectId) ?? [];
        invoices.push({ row: id, use, missing });
        waitingInvoices.set(projectId, invoices);
      }
    } else {
      rest.set(id, quantity);
    }
    if (use.kind === 'delivery') {
      present.set(use.projectId, (present.get(use.projectId) ?? fin(0)).add(quantity));
      presentOfAll = presentOfAll.add(quantity);
    }
    const stock = onHand.isPositive() ? onHand : fin(0);
    presentOfAll = lesser(presentOfAll, stock);
    for (const [projectId, most] of present) present.set(projectId, lesser(most, stock));
  }

  // 2. everything else, the oldest goods first
  const lots: Lot[] = [];
  const waiting: Array<{ row: StockMovement; missing: FinancialDecimal }> = [];
  const leave = ({ id, day, use }: StockMovement, wanted: FinancialDecimal): FinancialDecimal => take(lots, wanted, (lot, taken) => {
    if (lot.projectId === null) return;
    const match = matchOf(lot.projectId);
    if (use.kind === 'sale' && use.projectId === null) {
      addTo(match.estimatedSales, use.documentId, taken);
    } else if (use.kind === 'waste') {
      match.wasted = match.wasted.add(taken);
      match.wastedEstimated = match.wastedEstimated.add(taken);
    } else if (use.kind === 'project_issue' && use.projectId === lot.projectId && lot.day === day) {
      takeBack(lot.projectId, id, use.waste, taken);
    } else {
      leaveOtherwise(lot.projectId, use, taken);
    }
  });
  for (const row of rows) {
    const lot = lotOf.get(row.id);
    if (lot) {
      lots.push(lot);
      for (const out of waiting) out.missing = leave(out.row, out.missing);
      while (waiting.length > 0 && !waiting[0].missing.isPositive()) waiting.shift();
      while (lots.length > 0 && !lots[0].left.isPositive()) lots.shift();
      continue;
    }
    const missing = leave(row, rest.get(row.id) ?? fin(0));
    if (missing.isPositive()) waiting.push({ row, missing });
  }
  for (const lot of lotOf.values()) {
    if (lot.projectId === null) continue;
    const match = matchOf(lot.projectId);
    match.inStock = match.inStock.add(lot.left);
  }
  return matches;
}
