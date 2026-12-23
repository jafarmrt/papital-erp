import { fin, FinancialMath, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { ALLOCATION_CLOSED_PROJECT_STATUSES } from '../../lib/projects/projectStatus.js';
import type { ProjectProfitGap, ProjectProfitProduct, ProjectProfitRow, WagePair } from '../../lib/reports/projectProfitReport.js';
import { consumesProjectReservation } from '../../lib/transactions/projectIssueTypes.js';
import { PURCHASE_RETURN_TYPE } from '../../lib/transactions/correctedRowTypes.js';
import { takesProjectLink } from '../../lib/transactions/documentProject.js';
import { plannedProjectProducts } from '../projects/projectDeliveryCap.js';
import type { ItemMovement, ProfitProject, ProjectIssue, ProjectProfitFacts, ProjectVoucherRow, SalesLine } from './projectProfitFacts.js';
import { addTo, lesser, matchProjectStock, type ProjectStockMatch, type StockMovement, type StockUse } from './projectStockMatching.js';

/**
 * v12: the figures of «سود پروژه‌ها» from what the books hold (`projectProfitFacts.ts`), without a query of its own.
 *
 * - Where the goods of a project went is worked out per item over its whole Kardex (`matchProjectStock`).
 * - The project's own finished goods that go back to it are no material of it again: for rework they stop counting as
 *   delivered, and as waste they are a loss at what the project's unit cost.
 * - Products share the project's cost by the value their receipts brought into stock, else by quantity, and each unit
 *   delivered of a product carries the same cost. A purchase price corrected after some of them leaves these values at two
 *   prices, and nothing tells which of the two a receipt was typed at, so that is named (`correctedUnevenly`).
 * - An invoice of the project counts whole. What it sold beyond the project's own goods costs its Kardex cost.
 */

/** decimals of a share, so a sum of parts comes back to the whole */
const SHARE_SCALE = 12;

const str = (value: FinancialDecimal): string => value.round(4).toString();
const sum = (values: FinancialDecimal[]): FinancialDecimal => FinancialMath.sum(values);
const part = (whole: FinancialDecimal, share: FinancialDecimal, of: FinancialDecimal): FinancialDecimal =>
  (of.isZero() ? fin(0) : whole.multiply(share).divide(of, SHARE_SCALE));

interface Pair {
  without: FinancialDecimal;
  with: FinancialDecimal;
}

const pairOf = (make: (wages: 'without' | 'with') => FinancialDecimal): Pair => ({ without: make('without'), with: make('with') });
const pairText = (pair: Pair): WagePair => ({ withoutWages: str(pair.without), withWages: str(pair.with) });

/** the type of the Kardex row that brings a released allocation back; the row it left by is skipped too */
const RELEASE_ROW = 'آزادسازی تخصیص BOM';

const isTransfer = (row: ItemMovement) => row.documentType === 'transfer' || row.type.startsWith('transfer_');

/** one sale of one item, less what came back of it */
interface NetSale {
  documentId: number;
  itemId: number;
  projectId: number | null;
  quantity: FinancialDecimal;
  net: FinancialDecimal;
  cost: FinancialDecimal;
}

const saleKey = (documentId: number, itemId: number) => `${documentId}|${itemId}`;

/** the sales with their returns taken off; a return whose invoice is in no report is a sale below zero of its own project */
export function netSales(lines: readonly SalesLine[]): Map<string, NetSale> {
  const sales = new Map<string, NetSale>();
  for (const line of lines) {
    if (line.kind === 'sale') sales.set(saleKey(line.documentId, line.itemId), { ...line });
  }
  for (const line of lines) {
    if (line.kind !== 'return') continue;
    const original = line.returnOfDocumentId === null ? undefined : sales.get(saleKey(line.returnOfDocumentId, line.itemId));
    const key = original ? saleKey(original.documentId, line.itemId) : saleKey(line.documentId, line.itemId);
    const sale = original ?? { documentId: line.documentId, itemId: line.itemId, projectId: line.projectId, quantity: fin(0), net: fin(0), cost: fin(0) };
    sales.set(key, { ...sale, quantity: sale.quantity.subtract(line.quantity), net: sale.net.subtract(line.net), cost: sale.cost.subtract(line.cost) });
  }
  return sales;
}

function kindOfUse(row: ItemMovement, sales: Map<string, NetSale>): StockUse {
  const kind = row.documentKind ?? '';
  if (row.type === 'in') {
    return kind === 'production_receipt' && row.documentProjectId !== null ? { kind: 'delivery', projectId: row.documentProjectId } : { kind: 'arrival' };
  }
  if (row.allocationProjectId !== null) return { kind: 'project_issue', projectId: row.allocationProjectId, by: 'allocation' };
  if (consumesProjectReservation(kind) && row.documentProjectId !== null) {
    return { kind: 'project_issue', projectId: row.documentProjectId, by: kind === 'waste' ? 'waste' : 'remittance' };
  }
  if (kind === 'waste') return { kind: 'waste' };
  if (kind === PURCHASE_RETURN_TYPE) return { kind: 'supplier_return', documentId: row.documentId };
  // a sale no report turns into rials (foreign, without a rate) leaves the stock without an amount
  const sale = takesProjectLink(kind) && row.documentId !== null ? sales.get(saleKey(row.documentId, row.itemId)) : undefined;
  return sale ? { kind: 'sale', documentId: sale.documentId, projectId: sale.projectId }
    : { kind: 'outflow', documentId: row.documentId, projectId: takesProjectLink(kind) ? row.documentProjectId : null };
}

/** the Kardex rows of one item as the matching reads them: transfers and released allocations aside, the rows of one sale as one */
export function stockMovementsOf(rows: readonly ItemMovement[], sales: Map<string, NetSale>): StockMovement[] {
  const moved = rows.filter(row => row.quantity.isPositive() && !isTransfer(row) && !row.allocationReleased && row.documentType !== RELEASE_ROW
    && (row.type === 'in' || row.type === 'out'));
  /** by document, with what did not come back of it yet */
  const sold = new Map<number, { movement: StockMovement; open: FinancialDecimal }>();
  const movements: StockMovement[] = [];
  const isReturn = (row: ItemMovement) => row.type === 'in' && row.documentKind === 'return' && row.returnOfDocumentId !== null;
  for (const row of moved.filter(one => !isReturn(one))) {
    const documentId = row.type === 'out' && takesProjectLink(row.documentKind ?? '') ? row.documentId : null;
    const sale = documentId === null ? undefined : sold.get(documentId);
    if (sale) {
      sale.movement.quantity = sale.movement.quantity.add(row.quantity);
      sale.open = sale.open.add(row.quantity);
      continue;
    }
    const movement: StockMovement = { id: row.id, day: row.day, quantity: row.quantity, use: kindOfUse(row, sales) };
    movements.push(movement);
    if (documentId !== null) sold.set(documentId, { movement, open: row.quantity });
  }
  for (const row of moved.filter(isReturn)) {
    const sale = sold.get(row.returnOfDocumentId ?? 0);
    const back = sale ? lesser(sale.open, row.quantity) : fin(0);
    if (sale && back.isPositive()) {
      sale.open = sale.open.subtract(back);
      movements.push({ id: row.id, day: row.day > sale.movement.day ? row.day : sale.movement.day, quantity: back, use: { kind: 'return', of: sale.movement.id } });
    }
    if (row.quantity.greaterThan(back)) movements.push({ id: row.id, day: row.day, quantity: row.quantity.subtract(back), use: { kind: 'arrival' } });
  }
  return movements;
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => number | null): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key === null) continue;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

/** what the vouchers add to the cost of a project */
export interface VoucherCost {
  expenses: FinancialDecimal;
  /** by manual vouchers; below zero when they moved more of the project's cost to other projects than they put on it */
  workInProgress: FinancialDecimal;
  /** taken off the work in progress by manual vouchers without another side among the projects: named, and no saving */
  withdrawn: FinancialDecimal;
  /** what manual vouchers cleared of the difference the project's receipts left («اختلاف بهای تولید»): named, and no cost */
  cleared: FinancialDecimal;
}

const NO_VOUCHERS: VoucherCost = { expenses: fin(0), workInProgress: fin(0), withdrawn: fin(0), cleared: fin(0) };
const positive = (value: FinancialDecimal): FinancialDecimal => (value.isPositive() ? value : fin(0));

/**
 * A production receipt at a cost other than the real one leaves the difference on an account of the project. That is no cost
 * of it, and neither is the manual voucher that clears the difference again, from the day of the receipt on:
 *
 * - against another account of the same project it only moves the difference (a debit there is cleared in turn),
 * - against another project it moves a cost between the two, and counts for both,
 * - the rest is named, and only what goes beyond the difference counts.
 *
 * The voucher of a corrected purchase price leaves such a difference too. Once there is one, an account that comes to zero has
 * nothing left to clear for whoever records a voucher after that: a price that was put right again would else leave two
 * differences where the books hold none. A manual voucher recorded for one of them before the other was there still clears it.
 */
function withoutReceiptDifference(rows: readonly ProjectVoucherRow[]): { rows: ProjectVoucherRow[]; cleared: Map<number, FinancialDecimal> } {
  const keyOf = (row: ProjectVoucherRow, above: boolean) => `${row.projectId}|${row.accountId}|${above ? 'above' : 'below'}`;
  /** what receipts left above and below zero, each apart, as each is cleared by a voucher of its own */
  const left = new Map<string, FinancialDecimal>();
  const addLeft = (key: string, amount: FinancialDecimal) => addTo(left, key, amount);
  const amountLeft = (key: string) => left.get(key) ?? fin(0);
  const accountOf = (row: ProjectVoucherRow) => `${row.projectId}|${row.accountId}`;
  /** the accounts of a project that a corrected price has touched */
  const corrected = new Set<string>();
  /** the voucher recorded last of those that left something on this side */
  const newest = new Map<string, number>();
  /** by the side they would clear, the manual vouchers that are still to come in the order of the days */
  const toCome = new Map<string, Set<number>>();
  /** one amount above and the same below zero: the account holds nothing of either, unless a voucher to come was recorded for one of them before the other was there */
  const clearBoth = (row: ProjectVoucherRow) => {
    const [above, below] = [keyOf(row, true), keyOf(row, false)];
    if (!amountLeft(above).equals(amountLeft(below))) return;
    const clearedAlone = (side: string, other: string) => [...(toCome.get(side) ?? [])].some(voucherId => voucherId < (newest.get(other) ?? 0));
    if (amountLeft(above).isPositive() && (clearedAlone(above, below) || clearedAlone(below, above))) return;
    for (const side of [above, below]) {
      left.set(side, fin(0));
      newest.delete(side);
    }
  };
  const cleared = new Map<number, FinancialDecimal>();

  const vouchers = [...groupBy(rows.map(row => ({ ...row })), row => row.voucherId).values()];
  const isOf = (source: ProjectVoucherRow['source']) => (voucher: ProjectVoucherRow[]) => voucher[0].source === source;
  const isDifference = (voucher: ProjectVoucherRow[]) => isOf('receipt')(voucher) || isOf('correction')(voucher);
  // on one day the receipts come first, as one may be recorded again after its difference was cleared; the others as they were recorded
  const inOrder = [...vouchers.filter(isOf('receipt')), ...vouchers.filter(voucher => isOf('correction')(voucher) || isOf('manual')(voucher))]
    .sort((a, b) => (a[0].day < b[0].day ? -1 : a[0].day > b[0].day ? 1 : 0));
  for (const row of inOrder.flat()) {
    const side = keyOf(row, !row.amount.isPositive());
    // a voucher that was reversed is worth zero
    if (row.source === 'manual' && !row.amount.isZero()) toCome.set(side, (toCome.get(side) ?? new Set()).add(row.voucherId));
  }
  for (const voucher of inOrder) {
    if (isDifference(voucher)) {
      for (const row of voucher.filter(one => !one.amount.isZero())) {
        const side = keyOf(row, row.amount.isPositive());
        addLeft(side, row.amount.abs());
        newest.set(side, Math.max(newest.get(side) ?? 0, row.voucherId));
        if (row.source === 'correction') corrected.add(accountOf(row));
        if (corrected.has(accountOf(row))) clearBoth(row);
      }
      continue;
    }
    for (const row of voucher) toCome.get(keyOf(row, !row.amount.isPositive()))?.delete(row.voucherId);
    /** what each row can still stand against on the other side of the voucher, and what is to be taken off it */
    const open = new Map(voucher.map(row => [row, row.amount.abs()]));
    const off = new Map(voucher.map(row => [row, fin(0)]));
    const clearing = voucher.filter(row => !row.onWorkInProgress).map(row => {
      const key = keyOf(row, !row.amount.isPositive());
      const clears = lesser(row.amount.abs(), amountLeft(key));
      addLeft(key, clears.negate());
      // one amount for two differences, one above and one below zero, clears both: the same rest of each stands against the other
      if (clears.isPositive()) clearBoth(row);
      addTo(open, row, clears.negate());
      return { row, clears };
    }).filter(({ clears }) => clears.isPositive());
    const against = (row: ProjectVoucherRow, wanted: FinancialDecimal, sameProject: boolean, onMatch?: (other: ProjectVoucherRow, amount: FinancialDecimal) => void) => {
      let rest = wanted;
      for (const other of voucher) {
        if ((other.projectId === row.projectId) !== sameProject || other.amount.isPositive() === row.amount.isPositive()) continue;
        const matched = lesser(open.get(other) ?? fin(0), rest);
        addTo(open, other, matched.negate());
        rest = rest.subtract(matched);
        onMatch?.(other, matched);
      }
      return rest;
    };
    const beyond = clearing.map(({ row, clears }) => {
      const rest = against(row, clears, true, (other, amount) => {
        addTo(off, other, amount);
        if (other.amount.isPositive() && !other.onWorkInProgress) addLeft(keyOf(other, true), amount);
      });
      addTo(off, row, clears.subtract(rest));
      return { row, rest };
    });
    for (const { row, rest } of beyond) {
      const named = against(row, rest, false);
      addTo(off, row, named);
      addTo(cleared, row.projectId, named);
    }
    for (const row of voucher) row.amount = row.amount.isPositive() ? row.amount.subtract(off.get(row) ?? fin(0)) : row.amount.add(off.get(row) ?? fin(0));
  }
  return { rows: vouchers.filter(voucher => !isDifference(voucher)).flat(), cleared };
}

/**
 * The cost by voucher, per project. A manual voucher that moves an amount from a project's work in progress to an expense of
 * the same project moves what the issues already count, so it adds nothing; one that moves it to another project makes the
 * first cheaper by what the other is charged. Beyond that, what manual vouchers put on the work in progress is a cost, and
 * what they take off it is no saving: it is only named.
 */
export function voucherCosts(vouchers: readonly ProjectVoucherRow[]): Map<number, VoucherCost> {
  const { rows: counted, cleared } = withoutReceiptDifference(vouchers);
  const totals = new Map<number, { expenses: FinancialDecimal; byHand: FinancialDecimal; moved: FinancialDecimal }>();
  for (const rows of groupBy(counted, voucher => voucher.voucherId).values()) {
    const sides = [...groupBy(rows, row => row.projectId)].map(([projectId, own]) => {
      const expenses = sum(own.filter(row => !row.onWorkInProgress).map(row => row.amount));
      const byHand = sum(own.filter(row => row.onWorkInProgress).map(row => row.amount));
      const within = lesser(positive(byHand.negate()), positive(expenses));
      return { projectId, expenses: expenses.subtract(within), byHand: byHand.add(within) };
    });
    // a cost taken off the expenses of one project has already made it cheaper, so only the rest of the charge comes from the work in progress
    const charged = sum(sides.flatMap(side => [side.expenses, positive(side.byHand)]));
    const takenOff = sum(sides.map(side => positive(side.byHand.negate())));
    const moved = lesser(positive(charged), takenOff);
    for (const { projectId, expenses, byHand } of sides) {
      const off = part(moved, positive(byHand.negate()), takenOff);
      const total = totals.get(projectId) ?? { expenses: fin(0), byHand: fin(0), moved: fin(0) };
      totals.set(projectId, { expenses: total.expenses.add(expenses), byHand: total.byHand.add(byHand).add(off), moved: total.moved.add(off) });
    }
  }
  return new Map([...totals].map(([projectId, { expenses, byHand, moved }]) => [projectId, {
    expenses, workInProgress: positive(byHand).subtract(moved), withdrawn: positive(byHand.negate()), cleared: cleared.get(projectId) ?? fin(0),
  }]));
}

export const plannedProductIds = (project: ProfitProject): number[] => [...plannedProjectProducts(project).keys()];

/** everything the books hold, grouped so each project finds its own */
interface ProfitBooks {
  facts: ProjectProfitFacts;
  sales: Map<string, NetSale>;
  salesOf: Map<number, NetSale[]>;
  issuesOf: Map<number, ProjectIssue[]>;
  voucherCostOf: Map<number, VoucherCost>;
  /** per item, where the goods of each project went */
  matchesOf: Map<number, Map<number, ProjectStockMatch>>;
  /** the rows of the production receipts of each project */
  receiptsOf: Map<number, ItemMovement[]>;
}

type Matches = Map<number, ProjectStockMatch>;
type Costs = ReturnType<typeof projectCosts>;

function projectCosts(books: ProfitBooks, projectId: number, matches: Matches) {
  const issues = books.issuesOf.get(projectId) ?? [];
  const costs = issues.map(issue => {
    const own = issue.movementId === null ? undefined : matches.get(issue.itemId)?.ownIssues.get(issue.movementId);
    const quantity = own ? issue.quantity.subtract(own) : issue.quantity;
    const ofMaterial = (amount: FinancialDecimal) => (own ? amount.subtract(part(amount, own, issue.quantity)) : amount);
    return {
      movementId: issue.movementId ?? 0, waste: issue.waste, quantity, ofMaterial: !own || quantity.isPositive(), cost: ofMaterial(issue.cost),
      corrections: issue.corrections.map(({ at, amount }) => ({ at, amount: ofMaterial(amount) })),
    };
  });
  const materials = sum(costs.filter(issue => !issue.waste).map(issue => issue.cost));
  const waste = sum(costs.filter(issue => issue.waste).map(issue => issue.cost));
  const vouchers = books.voucherCostOf.get(projectId) ?? NO_VOUCHERS;
  const wages = books.facts.wages.get(projectId)?.total ?? fin(0);
  const without = materials.add(waste).add(vouchers.expenses).add(vouchers.workInProgress);
  return { materials, waste, ...vouchers, wages, total: { without, with: without.add(wages) } satisfies Pair, issues: costs.filter(issue => issue.ofMaterial) };
}

/** the products of a project: what was planned, came into stock and went where, and the cost of one unit when it is known */
function projectGoods(books: ProfitBooks, project: ProfitProject, matches: Matches, costs: Costs) {
  const planned = plannedProjectProducts(project);
  const receipts = groupBy(books.receiptsOf.get(project.id) ?? [], row => row.itemId);
  const goods = [...new Set([...planned.keys(), ...matches.keys()])].map(itemId => {
    const received = receipts.get(itemId) ?? [];
    const delivered = matches.get(itemId)?.delivered ?? fin(0);
    return {
      itemId, delivered, plan: planned.get(itemId), match: matches.get(itemId),
      // what went back for rework takes its share of the value with it
      value: part(sum(received.map(row => row.value)), delivered, sum(received.map(row => row.quantity))),
    };
  });
  const finished = ALLOCATION_CLOSED_PROJECT_STATUSES.includes(project.status)
    || (planned.size > 0 && goods.every(({ plan, delivered }) => !plan || plan.quantity.lessThanOrEqual(delivered)));
  const totalValue = sum(goods.map(good => good.value));
  const totalDelivered = sum(goods.map(good => good.delivered));
  const products = goods.map(good => {
    const { itemId, match, delivered } = good;
    const amountOf = (sold: Map<number, FinancialDecimal> | undefined) => sum([...(sold ?? [])].map(([documentId, quantity]) => {
      const sale = books.sales.get(saleKey(documentId, itemId));
      return sale ? part(sale.net, quantity, sale.quantity) : fin(0);
    }));
    const [share, whole] = totalValue.isPositive() ? [good.value, totalValue] : [delivered, totalDelivered];
    const unitCost = finished && delivered.isPositive() ? pairOf(kind => part(costs.total[kind], share, whole).divide(delivered, SHARE_SCALE)) : null;
    const costOf = (quantity: FinancialDecimal) => pairOf(kind => (unitCost ? unitCost[kind].multiply(quantity) : fin(0)));
    const soldLinked = sum([...(match?.linkedSales.values() ?? [])]);
    const soldEstimated = sum([...(match?.estimatedSales.values() ?? [])]);
    return {
      ...good, unitCost, soldLinked, soldEstimated,
      linkedAmount: amountOf(match?.linkedSales), estimatedAmount: amountOf(match?.estimatedSales),
      soldCost: costOf(soldLinked.add(soldEstimated)), wastedCost: costOf(match?.wasted ?? fin(0)),
      otherOutCost: costOf(match?.otherOut ?? fin(0)), inStockCost: costOf(match?.inStock ?? fin(0)),
    };
  });
  return { products, finished, delivered: totalDelivered };
}

/** what the cost of a product may differ by from the others, as a part of one, before it is named */
const EVEN_CORRECTION = 0.01;

/**
 * Whether later corrections of purchase prices moved the receipts of one product further than those of another: by the part
 * of today's cost of the materials issued before each receipt that was known when it was recorded.
 */
function correctedUnevenly(issues: Costs['issues'], receipts: readonly ItemMovement[]): boolean {
  const materials = issues.filter(issue => !issue.waste).sort((a, b) => a.movementId - b.movementId);
  if (materials.every(issue => issue.corrections.length === 0) || new Set(receipts.map(row => row.itemId)).size < 2) return false;
  /** of the materials issued before a receipt: their cost today, and what each correction added to it */
  let today = fin(0);
  const added = new Map<number, FinancialDecimal>();
  let next = 0;
  const known = [...receipts].sort((a, b) => a.id - b.id).map(receipt => {
    for (; next < materials.length && materials[next].movementId < receipt.id; next += 1) {
      today = today.add(materials[next].cost);
      for (const { at, amount } of materials[next].corrections) addTo(added, at, amount);
    }
    // a receipt from before its pricing was recorded is from before the first correction too
    const since = sum([...added].filter(([at]) => at > (receipt.pricedAt ?? 0)).map(([, amount]) => amount));
    return { itemId: receipt.itemId, quantity: receipt.quantity, part: today.isPositive() ? today.subtract(since).divide(today, SHARE_SCALE) : fin(1) };
  });
  const byProduct = [...groupBy(known, row => row.itemId).values()].map(rows => {
    const quantity = sum(rows.map(row => row.quantity));
    return sum(rows.map(row => part(row.part, row.quantity, quantity)));
  });
  return byProduct.some(one => byProduct.some(other => one.subtract(other).greaterThan(EVEN_CORRECTION)));
}

type Product = ReturnType<typeof projectGoods>['products'][number];

function productRow(product: Product, facts: ProjectProfitFacts, withProfit: boolean): ProjectProfitProduct {
  const { plan, match, soldCost, wastedCost } = product;
  const item = facts.items.get(product.itemId);
  const amount = product.linkedAmount.add(product.estimatedAmount);
  return {
    itemId: product.itemId,
    code: item?.code ?? '',
    name: item?.name || plan?.itemName || '',
    unit: item?.unit ?? (plan?.unit || null),
    planned: str(plan?.quantity ?? fin(0)),
    delivered: str(product.delivered),
    sentBack: str(match?.sentBack ?? fin(0)),
    soldLinked: str(product.soldLinked),
    soldEstimated: str(product.soldEstimated),
    wasted: str(match?.wasted ?? fin(0)),
    wastedEstimated: str(match?.wastedEstimated ?? fin(0)),
    otherOut: str(match?.otherOut ?? fin(0)),
    inStock: str(match?.inStock ?? fin(0)),
    sales: str(amount),
    unitCost: product.unitCost && pairText(product.unitCost),
    profit: withProfit && product.unitCost ? pairText(pairOf(kind => amount.subtract(soldCost[kind]).subtract(wastedCost[kind]))) : null,
  };
}

function projectRow(books: ProfitBooks, project: ProfitProject): ProjectProfitRow {
  const { facts } = books;
  const matches: Matches = new Map();
  for (const [itemId, byProject] of books.matchesOf) {
    const match = byProject.get(project.id);
    if (match) matches.set(itemId, match);
  }
  const costs = projectCosts(books, project.id, matches);
  const { products, finished, delivered } = projectGoods(books, project, matches, costs);

  // the invoices of the project: what they sold beyond its own goods costs its Kardex cost
  const linked = books.salesOf.get(project.id) ?? [];
  const other = linked.map(sale => {
    const own = matches.get(sale.itemId)?.linkedSales.get(sale.documentId) ?? fin(0);
    return { net: sale.net.subtract(part(sale.net, own, sale.quantity)), cost: sale.cost.subtract(part(sale.cost, own, sale.quantity)) };
  });
  const linkedTotal = sum(linked.map(sale => sale.net));
  const estimatedTotal = sum(products.map(product => product.estimatedAmount));
  const salesTotal = linkedTotal.add(estimatedTotal);
  const sold = linked.some(sale => !sale.net.isZero() || !sale.quantity.isZero()) || products.some(product => product.soldEstimated.isPositive());

  const gap: ProjectProfitGap | null = !finished ? 'unfinished' : !delivered.isPositive() ? 'nothing_delivered' : sold ? null : 'nothing_sold';
  const otherCost = sum(other.map(sale => sale.cost));
  const soldCost = pairOf(kind => sum(products.map(product => product.soldCost[kind])).add(otherCost));
  const wastedCost = pairOf(kind => sum(products.map(product => product.wastedCost[kind])));
  const otherOutCost = pairOf(kind => sum(products.map(product => product.otherOutCost[kind])));
  const inStockCost = pairOf(kind => sum(products.map(product => product.inStockCost[kind])));
  const withProfit = gap === null;
  const withCosts = finished && delivered.isPositive();
  // a product that went back to the project whole carries nothing of its cost
  const sharing = new Set(products.filter(product => product.delivered.isPositive()).map(product => product.itemId));
  return {
    projectId: project.id,
    projectCode: project.projectCode,
    title: project.title,
    customerName: project.customerName,
    status: project.status,
    finished,
    cost: {
      materials: str(costs.materials), waste: str(costs.waste), expenses: str(costs.expenses), workInProgress: str(costs.workInProgress), wages: str(costs.wages),
      ...pairText(costs.total),
    },
    sales: { linked: str(linkedTotal), otherGoods: str(sum(other.map(sale => sale.net))), estimated: str(estimatedTotal), total: str(salesTotal) },
    soldCost: withCosts ? pairText(soldCost) : null,
    wastedCost: withCosts ? pairText(wastedCost) : null,
    otherOutCost: withCosts ? pairText(otherOutCost) : null,
    inStockCost: withCosts ? pairText(inStockCost) : null,
    profit: withProfit ? pairText(pairOf(kind => salesTotal.subtract(soldCost[kind]).subtract(wastedCost[kind]))) : null,
    gap,
    products: products.map(product => productRow(product, facts, withProfit)),
    notes: {
      issues: costs.issues.length,
      issuesWithoutCost: costs.issues.filter(issue => issue.quantity.isPositive() && !issue.cost.isPositive()).length,
      wageLogs: facts.wages.get(project.id)?.count ?? 0,
      unratedInvoices: [...facts.unratedInvoices].filter(([documentId, invoice]) => invoice.projectId === project.id
        || (invoice.projectId === null && [...matches.values()].some(match => match.otherDocuments.get(documentId)?.isPositive()))).map(([, invoice]) => invoice.refNumber),
      withdrawnByHand: str(costs.withdrawn),
      clearedDifference: str(costs.cleared),
      correctedUnevenly: withCosts && correctedUnevenly(costs.issues, (books.receiptsOf.get(project.id) ?? []).filter(row => sharing.has(row.itemId))),
    },
  };
}

export function projectProfitRows(facts: ProjectProfitFacts): ProjectProfitRow[] {
  const sales = netSales(facts.sales);
  const books: ProfitBooks = {
    facts,
    sales,
    salesOf: groupBy([...sales.values()], sale => sale.projectId),
    issuesOf: groupBy(facts.issues, issue => issue.projectId),
    voucherCostOf: voucherCosts(facts.vouchers),
    matchesOf: new Map([...groupBy(facts.movements, row => row.itemId)].map(([itemId, rows]) => [itemId, matchProjectStock(stockMovementsOf(rows, sales))])),
    receiptsOf: groupBy(facts.movements.filter(row => row.type === 'in' && row.documentKind === 'production_receipt'), row => row.documentProjectId),
  };
  return facts.projects.map(project => projectRow(books, project));
}
