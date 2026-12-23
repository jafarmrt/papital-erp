import { fin, FinancialMath, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { ALLOCATION_CLOSED_PROJECT_STATUSES } from '../../lib/projects/projectStatus.js';
import type { ProjectProfitGap, ProjectProfitProduct, ProjectProfitRow, WagePair } from '../../lib/reports/projectProfitReport.js';
import { consumesProjectReservation } from '../../lib/transactions/projectIssueTypes.js';
import { takesProjectLink } from '../../lib/transactions/documentProject.js';
import { plannedProjectProducts } from '../projects/projectDeliveryCap.js';
import type { ItemMovement, ProfitProject, ProjectIssue, ProjectProfitFacts, ProjectVoucherRow, SalesLine } from './projectProfitFacts.js';
import { lesser, matchProjectStock, type ProjectStockMatch, type StockMovement, type StockUse } from './projectStockMatching.js';

/**
 * v12: the figures of «سود پروژه‌ها» from what the books hold (`projectProfitFacts.ts`), without a query of its own.
 *
 * - Where the goods of a project went is worked out per item over its whole Kardex (`matchProjectStock`).
 * - The project's own finished goods that go back to it are no material of it again: for rework they stop counting as
 *   delivered, and as waste they are a loss at what the project's unit cost.
 * - Products share the project's cost by the value their receipts brought into stock, else by quantity, and each unit
 *   delivered of a product carries the same cost.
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
  // a sale no report turns into rials (foreign, without a rate) leaves the stock without an amount
  const sale = takesProjectLink(kind) && row.documentId !== null ? sales.get(saleKey(row.documentId, row.itemId)) : undefined;
  return sale ? { kind: 'sale', documentId: sale.documentId, projectId: sale.projectId }
    : { kind: 'outflow', documentId: row.documentId, projectId: takesProjectLink(kind) ? row.documentProjectId : null };
}

/** the Kardex rows of one item as the matching reads them: transfers and released allocations aside, a return off its sale */
export function stockMovementsOf(rows: readonly ItemMovement[], sales: Map<string, NetSale>): StockMovement[] {
  const moved = rows.filter(row => row.quantity.isPositive() && !isTransfer(row) && !row.allocationReleased && row.documentType !== RELEASE_ROW
    && (row.type === 'in' || row.type === 'out'));
  const soldRows = new Map<number, StockMovement[]>();
  const movements: StockMovement[] = [];
  const returns: ItemMovement[] = [];
  for (const row of moved) {
    if (row.type === 'in' && row.documentKind === 'return' && row.returnOfDocumentId !== null) {
      returns.push(row);
      continue;
    }
    const movement: StockMovement = { id: row.id, day: row.day, quantity: row.quantity, use: kindOfUse(row, sales) };
    movements.push(movement);
    if (row.type === 'out' && row.documentId !== null && takesProjectLink(row.documentKind)) {
      soldRows.set(row.documentId, [...(soldRows.get(row.documentId) ?? []), movement]);
    }
  }
  for (const row of returns) {
    let back = row.quantity;
    for (const movement of soldRows.get(row.returnOfDocumentId ?? 0) ?? []) {
      const taken = lesser(movement.quantity, back);
      movement.quantity = movement.quantity.subtract(taken);
      back = back.subtract(taken);
    }
    if (back.isPositive()) movements.push({ id: row.id, day: row.day, quantity: back, use: { kind: 'arrival' } });
  }
  return movements.filter(movement => movement.quantity.isPositive());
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
 * of it, and neither is the manual voucher that clears the difference again: what the same voucher takes from another account
 * of the project, or puts on one, only moves the difference, the rest is named, and only what goes beyond the difference
 * counts. A voucher from before the day of the receipt clears nothing.
 */
function withoutReceiptDifference(rows: readonly ProjectVoucherRow[]): { rows: ProjectVoucherRow[]; cleared: Map<number, FinancialDecimal> } {
  const keyOf = (row: ProjectVoucherRow, above: boolean) => `${row.projectId}|${row.accountId}|${above ? 'above' : 'below'}`;
  /** what receipts left above and below zero, each apart, as each is cleared by a voucher of its own */
  const left = new Map<string, FinancialDecimal>();
  const cleared = new Map<number, FinancialDecimal>();
  const counted = rows.filter(row => row.source !== 'receipt').map(row => ({ ...row }));
  const manual = counted.filter(row => row.source === 'manual');
  const besideIt = groupBy(manual, row => row.voucherId);
  /** brings the amount nearer to zero */
  const lessen = (row: ProjectVoucherRow, by: FinancialDecimal) => { row.amount = row.amount.isPositive() ? row.amount.subtract(by) : row.amount.add(by); };
  const inOrder = [...rows.filter(row => row.source === 'receipt'), ...manual.filter(row => !row.onWorkInProgress)];
  for (const row of inOrder.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) {
    const above = row.amount.isPositive();
    if (row.source === 'receipt') {
      left.set(keyOf(row, above), (left.get(keyOf(row, above)) ?? fin(0)).add(row.amount.abs()));
      continue;
    }
    const difference = left.get(keyOf(row, !above)) ?? fin(0);
    let off = lesser(row.amount.abs(), difference);
    if (!off.isPositive()) continue;
    left.set(keyOf(row, !above), difference.subtract(off));
    lessen(row, off);
    for (const other of besideIt.get(row.voucherId) ?? []) {
      if (other.projectId !== row.projectId || other.amount.isZero() || other.amount.isPositive() === above) continue;
      const moved = lesser(other.amount.abs(), off);
      lessen(other, moved);
      off = off.subtract(moved);
    }
    cleared.set(row.projectId, (cleared.get(row.projectId) ?? fin(0)).add(off));
  }
  return { rows: counted, cleared };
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
    return { waste: issue.waste, quantity, ofMaterial: !own || quantity.isPositive(), cost: own ? issue.cost.subtract(part(issue.cost, own, issue.quantity)) : issue.cost };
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
        || (invoice.projectId === null && [...matches.values()].some(match => match.otherDocuments.has(documentId)))).map(([, invoice]) => invoice.refNumber),
      withdrawnByHand: str(costs.withdrawn),
      clearedDifference: str(costs.cleared),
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
