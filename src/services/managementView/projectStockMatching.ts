import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';

/**
 * v12: where the goods a project delivered went, for one item, from its Kardex rows («سود پروژه‌ها»).
 *
 * The goods of a project and those bought or made for stock stand in one stock, so what was sold is matched to what came in:
 *
 * 1. What names its project comes first. An invoice of the project, its waste and a remittance to it claim the project's own
 *    goods, also when others were sold in between, as far as those can still be there: at no moment since their delivery may
 *    the claims need more than the stock held. What an invoice misses it claims of the next deliveries of the project. An
 *    allocation gives materials, so where the project has goods of its own it claims the bought ones.
 * 2. The day orders everything. A claim takes the oldest of its goods that stand in stock on its day, and every other
 *    movement the oldest goods there (the owner's decision of 2 Dey 1405), but for those a later claim would miss. A sale
 *    that names no project is then an estimated sale of the project whose goods it took, and waste that names none an
 *    estimated loss of it; anything else that left is neither. Goods a customer returns stand in stock again from their day on.
 *
 * What a row takes beyond its claim is of the project's own goods first, for an allocation last. Waste is a loss of the
 * finished goods; a remittance or an allocation sends them back for rework, so they count as delivered only when they come
 * in again. Goods that left before any came in wait for the next ones; what the project delivers on a later day is then no
 * goods of its own that an issue took. Within a day the rows are in the order of their registration.
 * The caller leaves out voided rows, transfers and released allocations.
 */
export type StockUse =
  | { kind: 'delivery'; projectId: number }
  | { kind: 'arrival' }
  | { kind: 'project_issue'; projectId: number; by: 'allocation' | 'remittance' | 'waste' }
  | { kind: 'sale'; documentId: number; projectId: number | null }
  /** waste that names no project */
  | { kind: 'waste' }
  /** with a project: its invoice that no report turns into rials, which takes the project's goods without a sale */
  | { kind: 'outflow'; documentId: number | null; projectId: number | null }
  /** goods that went back to the supplier they were bought from, so no project's as long as the stock has others */
  | { kind: 'supplier_return'; documentId: number | null }
  /** goods of an earlier sale or outflow (the id of its row) that a customer brought back, never more than it took */
  | { kind: 'return'; of: number };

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
  /** of the invoices that name the project, by document, less what came back */
  linkedSales: Map<number, FinancialDecimal>;
  /** of invoices without a project, by document, less what came back */
  estimatedSales: Map<number, FinancialDecimal>;
  wasted: FinancialDecimal;
  /** of `wasted`, what waste without a project took */
  wastedEstimated: FinancialDecimal;
  /** left the stock without a sale of the project and without being waste */
  otherOut: FinancialDecimal;
  /** of `otherOut`, what each document without a sale took */
  otherDocuments: Map<number, FinancialDecimal>;
  inStock: FinancialDecimal;
  /** per Kardex row of an issue to the project: how much of it was the project's own finished goods */
  ownIssues: Map<number, FinancialDecimal>;
}

/** the project that delivered the goods; none: bought, or made for no project */
type Owner = number | null;

interface Lot {
  owner: Owner;
  /** its place among the rows, so the oldest lot comes first */
  at: number;
  day: string;
  left: FinancialDecimal;
}

/** goods of one owner that a row takes before any other row does */
interface Claim {
  row: StockMovement;
  owner: Owner;
  quantity: FinancialDecimal;
}

/** by the place of each row */
interface Claims {
  /** the claims that leave with the row: its own, or with a delivery those of the invoices that waited for it */
  leaving: Claim[][];
  /** what comes in with the row for each owner */
  incoming: Array<Map<Owner, FinancialDecimal>>;
}

/** by the place of each return: whose goods came back, but for those the invoice had claimed */
type BroughtBack = ReadonlyMap<number, ReadonlyMap<Owner, FinancialDecimal>>;

const emptyMatch = (): ProjectStockMatch => ({
  delivered: fin(0), sentBack: fin(0), linkedSales: new Map(), estimatedSales: new Map(), wasted: fin(0), wastedEstimated: fin(0), otherOut: fin(0), otherDocuments: new Map(),
  inStock: fin(0), ownIssues: new Map(),
});

export const lesser = (a: FinancialDecimal, b: FinancialDecimal) => (a.lessThan(b) ? a : b);
const positive = (value: FinancialDecimal) => (value.isPositive() ? value : fin(0));

const amountIn = <K>(map: ReadonlyMap<K, FinancialDecimal> | undefined, key: K): FinancialDecimal => map?.get(key) ?? fin(0);
export const addTo = <K>(map: Map<K, FinancialDecimal>, key: K, quantity: FinancialDecimal) => map.set(key, amountIn(map, key).add(quantity));

const projectOf = (use: StockUse): number | null => ('projectId' in use ? use.projectId : null);

/** step 1: what each row that names a project claims */
function claimsOf(rows: readonly StockMovement[], broughtBack: BroughtBack): Claims {
  const leaving: Claim[][] = rows.map(() => []);
  const incoming: Claims['incoming'] = rows.map(() => new Map());
  /** in stock after each row and needed by no claim of a later one */
  const spare: FinancialDecimal[] = [];
  /** of what came in with each row, what no claim took yet */
  const unclaimed: Array<Map<Owner, FinancialDecimal>> = rows.map(() => new Map());
  const unclaimedOf = new Map<Owner, FinancialDecimal>();
  const comeIn = (at: number, owner: Owner, quantity: FinancialDecimal) => {
    addTo(incoming[at], owner, quantity);
    addTo(unclaimed[at], owner, quantity);
    addTo(unclaimedOf, owner, quantity);
  };
  const leave = (at: number, row: StockMovement, owner: Owner, quantity: FinancialDecimal) => {
    if (!quantity.isPositive()) return;
    leaving[at].push({ row, owner, quantity });
    addTo(unclaimedOf, owner, quantity.negate());
  };
  /** claims for the row at `at` from the latest goods of the owner back, and never more than was spare at any time since they came in */
  const claim = (at: number, owner: Owner): FinancialDecimal => {
    const row = rows[at];
    let most = lesser(row.quantity, amountIn(unclaimedOf, owner));
    let found = fin(0);
    for (let i = at - 1; i >= 0 && found.lessThan(most); i -= 1) {
      most = lesser(most, found.add(spare[i]));
      const here = unclaimed[i].get(owner);
      if (here) found = found.add(here);
    }
    let open = most;
    for (let i = at - 1; i >= 0 && open.isPositive(); i -= 1) {
      spare[i] = spare[i].subtract(open);
      const here = unclaimed[i].get(owner);
      if (!here) continue;
      const taken = lesser(open, here);
      unclaimed[i].set(owner, here.subtract(taken));
      open = open.subtract(taken);
    }
    leave(at, row, owner, most);
    return most;
  };

  interface Invoice { row: StockMovement; claimed: FinancialDecimal; missing: FinancialDecimal }
  const invoices = new Map<number, Invoice>();
  const invoicesOf = new Map<number, Invoice[]>();
  let onHand = fin(0);
  rows.forEach((row, at) => {
    const { id, quantity, use } = row;
    const projectId = projectOf(use);
    if (use.kind === 'delivery' || use.kind === 'arrival') {
      comeIn(at, projectId, quantity);
      for (const invoice of (projectId === null ? undefined : invoicesOf.get(projectId)) ?? []) {
        const taken = lesser(invoice.missing, amountIn(unclaimed[at], projectId));
        addTo(unclaimed[at], projectId, taken.negate());
        invoice.missing = invoice.missing.subtract(taken);
        invoice.claimed = invoice.claimed.add(taken);
        leave(at, invoice.row, projectId, taken);
      }
    } else if (use.kind === 'return') {
      const invoice = invoices.get(use.of);
      if (invoice) {
        // what the invoice took beyond its claim comes back first
        const other = lesser(invoice.missing, quantity);
        const own = quantity.subtract(other);
        invoice.missing = invoice.missing.subtract(other);
        invoice.claimed = invoice.claimed.subtract(own);
        comeIn(at, projectOf(invoice.row.use), own);
      }
      for (const [owner, back] of broughtBack.get(at) ?? []) comeIn(at, owner, back);
    } else if (use.kind === 'project_issue') {
      if (use.by !== 'allocation') claim(at, use.projectId);
      else if (amountIn(unclaimedOf, use.projectId).isPositive()) claim(at, null);
    } else if (use.kind === 'supplier_return') {
      claim(at, null);
    } else if (projectId !== null) {
      const claimed = claim(at, projectId);
      const invoice = { row, claimed, missing: quantity.subtract(claimed) };
      invoices.set(id, invoice);
      invoicesOf.set(projectId, [...(invoicesOf.get(projectId) ?? []), invoice]);
    }
    const inward = use.kind === 'delivery' || use.kind === 'arrival' || use.kind === 'return';
    onHand = inward ? onHand.add(quantity) : onHand.subtract(quantity);
    spare[at] = positive(onHand);
  });
  return { leaving, incoming };
}

/** by the place of each row and by the owners it touches: how much of their goods in stock the claims after it need, beyond what is still to come in */
function keptAfter({ leaving, incoming }: Claims): Array<Map<Owner, FinancialDecimal>> {
  const needed = new Map<Owner, FinancialDecimal>();
  return leaving.map((_, i) => {
    const at = leaving.length - 1 - i;
    const owners = [...leaving[at].map(claim => claim.owner), ...incoming[at].keys()];
    const after = new Map(owners.map(owner => [owner, amountIn(needed, owner)]));
    for (const claim of leaving[at]) addTo(needed, claim.owner, claim.quantity);
    for (const [owner, quantity] of incoming[at]) needed.set(owner, positive(amountIn(needed, owner).subtract(quantity)));
    return after;
  }).reverse();
}

/** takes up to `wanted` from the lots in their order, at most `most` of each, and returns what was not found */
function take(lots: readonly Lot[], wanted: FinancialDecimal, most: (lot: Lot) => FinancialDecimal, onTaken: (lot: Lot, quantity: FinancialDecimal) => void): FinancialDecimal {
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

/** the lots in the order a row takes them: from the oldest on, with those of its own project before the others, or behind them for an allocation */
function inOrderOf(lots: readonly Lot[], { use }: StockMovement): readonly Lot[] {
  if (use.kind === 'supplier_return') return [...lots.filter(lot => lot.owner === null), ...lots.filter(lot => lot.owner !== null)];
  const projectId = projectOf(use);
  if (projectId === null) return lots;
  const [own, others] = [lots.filter(lot => lot.owner === projectId), lots.filter(lot => lot.owner !== projectId)];
  return use.kind === 'project_issue' && use.by === 'allocation' ? [...others, ...own] : [...own, ...others];
}

interface Matching {
  matches: Map<number, ProjectStockMatch>;
  broughtBack: BroughtBack;
  /** every claim found its goods */
  claimsMet: boolean;
}

/** step 2 */
function matchInOrder(rows: readonly StockMovement[], claims: Claims): Matching {
  const kept = keptAfter(claims);
  const claimedBy = new Map<StockMovement, FinancialDecimal>();
  for (const claim of claims.leaving.flat()) addTo(claimedBy, claim.row, claim.quantity);

  const matches = new Map<number, ProjectStockMatch>();
  const matchOf = (projectId: number): ProjectStockMatch => {
    const match = matches.get(projectId) ?? emptyMatch();
    matches.set(projectId, match);
    return match;
  };
  /** goods of the lot left with the row, or came back when `quantity` is below zero */
  const left = ({ id, day, use }: StockMovement, lot: Lot, quantity: FinancialDecimal) => {
    if (lot.owner === null) return;
    const match = matchOf(lot.owner);
    const own = projectOf(use) === lot.owner;
    if (use.kind === 'sale' && (own || use.projectId === null)) {
      addTo(own ? match.linkedSales : match.estimatedSales, use.documentId, quantity);
    } else if (use.kind === 'waste') {
      match.wasted = match.wasted.add(quantity);
      match.wastedEstimated = match.wastedEstimated.add(quantity);
    } else if (use.kind === 'project_issue' && own && lot.day <= day) {
      addTo(match.ownIssues, id, quantity);
      if (use.by === 'waste') {
        match.wasted = match.wasted.add(quantity);
      } else {
        match.delivered = match.delivered.subtract(quantity);
        match.sentBack = match.sentBack.add(quantity);
      }
    } else {
      match.otherOut = match.otherOut.add(quantity);
      if ((use.kind === 'outflow' || use.kind === 'supplier_return') && use.documentId !== null) addTo(match.otherDocuments, use.documentId, quantity);
    }
  };

  let lots: Lot[] = [];
  let waiting: Array<{ row: StockMovement; missing: FinancialDecimal }> = [];
  const standing = new Map<Owner, FinancialDecimal>();
  const keep = new Map<Owner, FinancialDecimal>();
  /** what each sale took, so a return puts it back */
  const takenBy = new Map<number, Array<{ row: StockMovement; lot: Lot; quantity: FinancialDecimal; claimed: boolean }>>();
  const takeFrom = (from: readonly Lot[], row: StockMovement, wanted: FinancialDecimal, claimed: boolean): FinancialDecimal => {
    const free = ({ owner, left: inLot }: Lot) => (claimed ? inLot : lesser(inLot, amountIn(standing, owner).subtract(amountIn(keep, owner))));
    return take(from, wanted, free, (lot, quantity) => {
      addTo(standing, lot.owner, quantity.negate());
      left(row, lot, quantity);
      if (row.use.kind !== 'sale' && row.use.kind !== 'outflow') return;
      const parts = takenBy.get(row.id) ?? [];
      parts.push({ row, lot, quantity, claimed });
      takenBy.set(row.id, parts);
    });
  };
  const broughtBack = new Map<number, Map<Owner, FinancialDecimal>>();
  const putBack = (at: number, of: number, quantity: FinancialDecimal) => {
    let back = quantity;
    for (const out of waiting.filter(({ row }) => row.id === of)) {
      const never = lesser(out.missing, back);
      out.missing = out.missing.subtract(never);
      back = back.subtract(never);
    }
    const parts = [...(takenBy.get(of) ?? [])].reverse();
    for (const part of [...parts.filter(({ claimed }) => !claimed), ...parts.filter(({ claimed }) => claimed)]) {
      const returned = lesser(part.quantity, back);
      if (!returned.isPositive()) continue;
      part.quantity = part.quantity.subtract(returned);
      back = back.subtract(returned);
      part.lot.left = part.lot.left.add(returned);
      addTo(standing, part.lot.owner, returned);
      left(part.row, part.lot, returned.negate());
      if (!part.claimed) broughtBack.set(at, addTo(broughtBack.get(at) ?? new Map<Owner, FinancialDecimal>(), part.lot.owner, returned));
      if (!lots.includes(part.lot)) lots = [...lots, part.lot].sort((a, b) => a.at - b.at);
    }
  };
  let claimsMet = true;
  rows.forEach((row, at) => {
    const { day, quantity, use } = row;
    const comesIn = use.kind === 'delivery' || use.kind === 'arrival';
    if (comesIn) {
      const owner = projectOf(use);
      lots = [...lots.filter(lot => lot.left.isPositive()), { owner, at, day, left: quantity }];
      addTo(standing, owner, quantity);
      if (owner !== null) matchOf(owner).delivered = matchOf(owner).delivered.add(quantity);
    } else if (use.kind === 'return') {
      putBack(at, use.of, quantity);
    }
    for (const claim of claims.leaving[at]) {
      if (takeFrom(lots.filter(lot => lot.owner === claim.owner), claim.row, claim.quantity, true).isPositive()) claimsMet = false;
    }
    for (const [owner, quantityKept] of kept[at]) keep.set(owner, quantityKept);
    if (comesIn || use.kind === 'return') {
      for (const out of waiting) out.missing = takeFrom(inOrderOf(lots, out.row), out.row, out.missing, false);
      waiting = waiting.filter(out => out.missing.isPositive());
    } else {
      const missing = takeFrom(inOrderOf(lots, row), row, quantity.subtract(amountIn(claimedBy, row)), false);
      if (missing.isPositive()) waiting.push({ row, missing });
    }
  });
  for (const [owner, inStock] of standing) if (owner !== null) matchOf(owner).inStock = inStock;
  return { matches, broughtBack, claimsMet };
}

const sameGoods = (one: BroughtBack, other: BroughtBack): boolean => one.size === other.size && [...one].every(([at, owners]) => {
  const others = other.get(at);
  return others?.size === owners.size && [...owners].every(([owner, quantity]) => amountIn(others, owner).equals(quantity));
});

const MOST_ROUNDS = 16;

/**
 * Whose goods a customer brought back is known only after the rows were matched, so they are matched again with those to be
 * claimed as well. The sale may take other goods then, and others come back: the rows are matched until what came back is
 * what the claims were told. Among many returns it can go on changing; the last matching that met every claim stands then,
 * and the first one, in which nothing that came back is claimed, should there be none.
 */
export function matchProjectStock(movements: readonly StockMovement[]): Map<number, ProjectStockMatch> {
  const rows = [...movements].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.id - b.id));
  let told: BroughtBack = new Map();
  let last = matchInOrder(rows, claimsOf(rows, told));
  let answer = last;
  for (let round = 0; round < MOST_ROUNDS && !sameGoods(told, last.broughtBack); round += 1) {
    told = last.broughtBack;
    last = matchInOrder(rows, claimsOf(rows, told));
    if (last.claimsMet) answer = last;
  }
  return answer.matches;
}
