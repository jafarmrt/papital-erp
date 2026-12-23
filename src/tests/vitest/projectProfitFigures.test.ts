import { describe, expect, it } from 'vitest';
import { fin } from '../../lib/financialDecimal';
import { projectProfitExplanations, projectProfitWarnings, type ProjectProfitRow } from '../../lib/reports/projectProfitReport';
import type { ItemMovement, ProfitProject, ProjectProfitFacts, ProjectVoucherRow, SalesLine } from '../../services/managementView/projectProfitFacts';
import { projectProfitRows, voucherCosts } from '../../services/managementView/projectProfitFigures';

// v12: the cost, sales and profit of a project (`GET /reports/project-profit`); every figure by hand
const P = 1;
const Q = 2;
const RING = 10;
const STONE = 20;

let nextId = 0;
const project = (more: Partial<ProfitProject> = {}): ProfitProject => ({
  id: P, projectCode: 'PRJ-1', title: 'انگشتر', customerName: '', status: 'in_progress', products: [{ item_id: RING, quantity: 10 }], itemId: null, itemName: '', quantity: 1, unit: '', ...more,
});
const kardex = (type: 'in' | 'out', day: number, quantity: number, more: Partial<ItemMovement> = {}): ItemMovement => ({
  id: ++nextId, itemId: RING, day: `2026-05-${String(day).padStart(2, '0')}`, type, quantity: fin(quantity), value: fin(0), documentType: '', documentId: null, documentKind: null,
  documentProjectId: null, returnOfDocumentId: null, pricedAt: null, allocationProjectId: null, allocationReleased: false, ...more,
});
const receipt = (day: number, quantity: number, value: number, more: Partial<ItemMovement> = {}) =>
  kardex('in', day, quantity, { documentKind: 'production_receipt', documentProjectId: P, value: fin(value), ...more });
const invoiced = (day: number, quantity: number, documentId: number, more: Partial<ItemMovement> = {}) => kardex('out', day, quantity, { documentKind: 'invoice', documentId, ...more });
const sale = (documentId: number, quantity: number, net: number, more: Partial<SalesLine> = {}): SalesLine => ({
  documentId, itemId: RING, kind: 'sale', returnOfDocumentId: null, projectId: null, quantity: fin(quantity), net: fin(net), cost: fin(0), ...more,
});
function row(facts: Partial<ProjectProfitFacts>): ProjectProfitRow {
  return projectProfitRows({
    projects: [project()], issues: [], movements: [], sales: [], vouchers: [], wages: new Map(), items: new Map([[RING, { code: 'R', name: 'انگشتر', unit: 'عدد' }]]), unratedInvoices: new Map(), ...facts,
  })[0];
}
const pair = (value: { withoutWages: string; withWages: string } | null) => value && [Number(value.withoutWages), Number(value.withWages)];
const issue = (cost: number, more: { waste?: boolean; itemId?: number; movementId?: number; quantity?: number } = {}) => ({
  projectId: P, movementId: ++nextId, itemId: STONE, waste: false, quantity: fin(1), cost: fin(cost), corrections: [], ...more, ...(more.quantity ? { quantity: fin(more.quantity) } : {}),
} as ProjectProfitFacts['issues'][number]);
const EXPENSE = 7001;
const VARIANCE = 6005;
let nextVoucher = 1_000;
/** one row of a voucher of its own that names a project on an expense account, or on its work in progress */
const entry = (projectId: number, amount: number, more: Partial<ProjectVoucherRow> = {}): ProjectVoucherRow => ({
  projectId, voucherId: ++nextVoucher, day: '2026-05-10', accountId: more.onWorkInProgress ? 1402 : EXPENSE, source: 'manual', onWorkInProgress: false, amount: fin(amount), ...more,
});
const costs = { issues: [issue(4_000), issue(200, { waste: true })], vouchers: [entry(P, 800, { source: 'automatic' })], wages: new Map([[P, { total: fin(5_000), count: 3 }]]) };

describe('cost, sales and profit of a project', () => {
  it('works out the example of the plan: 10 made, 6 sold, 4 in stock', () => {
    const made10 = receipt(1, 10, 4_000);
    const result = row({ ...costs, movements: [made10, invoiced(2, 4, 101), invoiced(3, 2, 102)], sales: [sale(101, 4, 7_200), sale(102, 2, 3_600, { projectId: P })] });
    expect(result).toMatchObject({ finished: true, gap: null, cost: { materials: '4000', waste: '200', expenses: '800', wages: '5000', withoutWages: '5000', withWages: '10000' } });
    expect(result.sales).toEqual({ linked: '3600', otherGoods: '0', estimated: '7200', total: '10800' });
    // 500 and 1,000 a unit; 6 of them sold for 1,800 each
    expect([pair(result.soldCost), pair(result.profit), pair(result.inStockCost)]).toEqual([[3_000, 6_000], [7_800, 4_800], [2_000, 4_000]]);
    expect(result.products[0]).toMatchObject({ delivered: '10', soldLinked: '2', soldEstimated: '4', inStock: '4', sales: '10800', unitCost: { withoutWages: '500', withWages: '1000' } });
    expect(projectProfitWarnings(result)).toEqual([]);
  });

  it('gives no profit before the project is finished, has delivered and has sold', () => {
    const half = { ...costs, movements: [receipt(1, 5, 4_000), invoiced(2, 1, 101)], sales: [sale(101, 1, 1_800)] };
    const open = row(half);
    expect([open.gap, open.profit, open.products[0].unitCost, open.sales.total, open.cost.withWages]).toEqual(['unfinished', null, null, '1800', '10000']);
    // finished by its status: the cost is shared by the five units that came in, and the five missing are named
    const closed = row({ ...half, projects: [project({ status: 'completed' })] });
    expect([closed.gap, pair(closed.profit)]).toEqual([null, [800, -200]]);
    expect(projectProfitWarnings(closed)[0]).toContain('۵ عدد «انگشتر»');
    expect(row({ ...costs, projects: [project({ status: 'cancelled' })] })).toMatchObject({ gap: 'nothing_delivered', profit: null });
    const unsold = row({ ...costs, movements: [receipt(1, 10, 4_000)] });
    expect([unsold.gap, pair(unsold.products[0].unitCost)]).toEqual(['nothing_sold', [500, 1_000]]);
  });

  it('counts goods that went back to their supplier as no sale of the project', () => {
    const bought = kardex('in', 2, 4, { documentKind: 'receipt', documentId: 90 });
    const movements = [receipt(1, 10, 4_000), bought, kardex('out', 3, 4, { documentKind: 'purchase_return', documentId: 91, returnOfDocumentId: 90 }), invoiced(4, 6, 101)];
    const result = row({ ...costs, movements, sales: [sale(101, 6, 10_800)] });
    // without the bought goods and their return
    const plain = row({ ...costs, movements: [movements[0], movements[3]], sales: [sale(101, 6, 10_800)] });
    expect([result.sales, result.soldCost, result.profit, result.products[0]]).toEqual([plain.sales, plain.soldCost, plain.profit, plain.products[0]]);
  });

  it('takes a return off its invoice, and what an invoice of the project sold beyond its own goods at its own cost', () => {
    const result = row({
      ...costs,
      movements: [receipt(1, 10, 4_000), invoiced(2, 5, 101), kardex('in', 3, 3, { documentKind: 'return', documentId: 103, returnOfDocumentId: 101 })],
      sales: [
        sale(101, 5, 10_000), sale(103, 3, 6_000, { kind: 'return', returnOfDocumentId: 101 }),
        sale(102, 2, 900, { itemId: STONE, projectId: P, cost: fin(600) }),
        sale(104, 1, 300, { itemId: STONE, projectId: P, kind: 'return', cost: fin(200) }),
      ],
    });
    expect(result.sales).toEqual({ linked: '600', otherGoods: '600', estimated: '4000', total: '4600' });
    // two rings at 500 (1,000 with wages), and stones for 600 less the 200 that came back
    expect([pair(result.soldCost), pair(result.profit), result.products[0].inStock]).toEqual([[1_400, 2_400], [3_200, 2_200], '8']);
  });

  it('puts a return in stock on its own day and not on that of the sale', () => {
    // the five bought and handed to the project on day 3 were the only rings then, so they are no goods of its own
    const result = row({
      ...costs,
      movements: [receipt(1, 10, 4_000), invoiced(2, 10, 101), kardex('in', 3, 5, { documentKind: 'receipt' }), kardex('out', 3, 5, { documentKind: 'remittance', documentId: 105, documentProjectId: P }),
        kardex('in', 5, 4, { documentKind: 'return', documentId: 103, returnOfDocumentId: 101 })],
      sales: [sale(101, 10, 20_000), sale(103, 4, 8_000, { kind: 'return', returnOfDocumentId: 101 })],
    });
    expect(result.products[0]).toMatchObject({ delivered: '10', sentBack: '0', soldEstimated: '6', inStock: '4', sales: '12000' });
  });

  it('does not count its own goods again as a material, and shares the cost of several products by their value', () => {
    const own = kardex('out', 2, 2, { documentKind: 'waste', documentId: 105, documentProjectId: P });
    const pearl = { itemId: 11 };
    const result = row({
      projects: [project({ products: [{ item_id: RING, quantity: 10 }, { item_id: 11, quantity: 5 }] })],
      issues: [issue(6_000), issue(999, { waste: true, itemId: RING, movementId: own.id, quantity: 2 })],
      movements: [receipt(1, 10, 3_000), own, receipt(1, 5, 1_000, pearl), invoiced(3, 5, 101, pearl), invoiced(3, 1, 101)],
      sales: [sale(101, 5, 4_000, pearl), sale(101, 1, 700)],
    });
    expect([result.cost.waste, result.cost.withoutWages]).toEqual(['0', '6000']);
    // rings carry three quarters: 450 each; pearls a quarter: 300 each; two rings are a loss of 900
    expect(result.products.map(p => [p.code, pair(p.unitCost)?.[0], pair(p.profit)?.[0]])).toEqual([['R', 450, -650], ['', 300, 2_500]]);
    expect([pair(result.wastedCost)?.[0], pair(result.profit)?.[0]]).toEqual([900, 1_850]);
  });

  it('leaves transfers, released allocations and a sale without a rial amount out of the sales', () => {
    const result = row({
      ...costs,
      movements: [
        receipt(1, 10, 4_000), kardex('out', 2, 3, { documentType: 'transfer' }), kardex('in', 2, 3, { documentType: 'transfer' }),
        kardex('out', 2, 2, { allocationProjectId: Q, allocationReleased: true }), kardex('in', 3, 2, { documentType: 'آزادسازی تخصیص BOM' }),
        invoiced(4, 1, 106), invoiced(5, 1, 101),
      ],
      sales: [sale(101, 1, 1_800)], unratedInvoices: new Map([[106, { projectId: null, refNumber: 'INV-9' }], [107, { projectId: Q, refNumber: 'INV-10' }], [108, { projectId: null, refNumber: 'INV-11' }]]),
    });
    expect(result.products[0]).toMatchObject({ soldEstimated: '1', otherOut: '1', inStock: '8' });
    expect(projectProfitWarnings(result)).toEqual(['فاکتور ارزی بی نرخ تبدیل در فروش این پروژه نیست: INV-۹.']);
  });

  it('takes waste without a project off the profit, and names the cost of what left in another way beside it', () => {
    const result = row({
      issues: [issue(10_000)], movements: [receipt(1, 10, 10_000), invoiced(2, 5, 101), kardex('out', 3, 3, { documentKind: 'waste', documentId: 109 }), kardex('out', 4, 1, { documentKind: 'remittance', documentId: 110 })],
      sales: [sale(101, 5, 10_000)],
    });
    expect([result.soldCost, result.wastedCost, result.otherOutCost, result.inStockCost, result.profit].map(value => pair(value)?.[0])).toEqual([5_000, 3_000, 1_000, 1_000, 2_000]);
    expect(result.products[0]).toMatchObject({ wasted: '3', wastedEstimated: '3', otherOut: '1', inStock: '1' });
    const notes = projectProfitExplanations(result).join(' ');
    expect([notes.includes('ضایعاتی که سند آن نام پروژه ندارد'), notes.includes('«خروج دیگر»')]).toEqual([true, true]);
  });

  it('names the cost of what was wasted and is in stock before the first sale, and says nothing of a profit then', () => {
    const lost = row({ issues: [issue(8_000)], movements: [receipt(1, 10, 8_000), kardex('out', 2, 10, { documentKind: 'waste', documentId: 109 })] });
    expect([lost.gap, lost.profit, pair(lost.wastedCost), pair(lost.inStockCost)]).toEqual(['nothing_sold', null, [8_000, 8_000], [0, 0]]);
    expect(projectProfitExplanations(lost).join(' ')).not.toContain('سود');
  });

  it('tells goods that went back to the project from goods that never came in', () => {
    const back = (quantity: number) => kardex('out', 2, quantity, { documentKind: 'remittance', documentId: 111, documentProjectId: P });
    const part = row({ ...costs, projects: [project({ status: 'completed' })], movements: [receipt(1, 9, 4_000), back(2), invoiced(3, 1, 101)], sales: [sale(101, 1, 900)] });
    expect(part.products[0]).toMatchObject({ planned: '10', delivered: '7', sentBack: '2' });
    const [returned, missing] = projectProfitWarnings(part);
    expect([returned.startsWith('۲ عدد «انگشتر» پس از ورود به انبار'), missing.includes('۱ عدد «انگشتر» وارد انبار نشده')]).toEqual([true, true]);
    // nothing of the plan is missing: two more came in, or the two came in again
    const whole = row({ ...costs, movements: [receipt(1, 12, 4_000), back(2), invoiced(3, 1, 101)], sales: [sale(101, 1, 900)] });
    expect([whole.products[0].delivered, whole.products[0].sentBack, projectProfitWarnings(whole)]).toEqual(['10', '2', []]);
    const all = row({ ...costs, projects: [project({ status: 'completed' })], movements: [receipt(1, 10, 4_000), back(10)] });
    expect([all.gap, projectProfitWarnings(all).length]).toEqual(['nothing_delivered', 1]);
  });

  it('counts goods that are partly the project\'s own by the rest, and warns of missing materials by materials alone', () => {
    const own = kardex('out', 2, 3, { documentKind: 'waste', documentId: 105, documentProjectId: P });
    const more = { movements: [receipt(1, 2, 4_000), kardex('in', 1, 1), own], projects: [project({ status: 'completed' })] };
    // two of the three wasted rings are its own, the third was bought: a third of the 900
    const partly = row({ ...more, issues: [issue(900, { waste: true, itemId: RING, movementId: own.id, quantity: 3 })] });
    expect([partly.cost.waste, partly.products[0].wasted, partly.notes.issues]).toEqual(['300', '2', 1]);
    const wholly = row({ ...more, movements: [receipt(1, 4, 4_000), own], issues: [issue(0, { waste: true, itemId: RING, movementId: own.id, quantity: 3 })] });
    expect([wholly.notes.issues, wholly.notes.issuesWithoutCost]).toEqual([0, 0]);
    expect(projectProfitWarnings(wholly).join(' ')).toContain('هیچ ماده‌ای');
    const sentBack = row({ ...more, movements: [receipt(1, 4, 4_000), kardex('out', 2, 4, { documentKind: 'remittance', documentId: 111, documentProjectId: P })] });
    expect([sentBack.gap, projectProfitWarnings(sentBack).join(' ').includes('هیچ ماده‌ای')]).toEqual(['nothing_delivered', true]);
    // a project cancelled before any work has no cost to miss, and none to share
    const empty = row({ projects: [project({ status: 'cancelled' })] });
    expect([projectProfitWarnings(empty), empty.inStockCost]).toEqual([[], null]);
    const none = issue(0);
    expect(row({ issues: [{ ...none, quantity: fin(0) }, none] }).notes.issuesWithoutCost).toBe(1);
  });

  it('shares the cost by quantity when the receipts have no value, and takes rework off the value of a receipt', () => {
    const pearl = { itemId: 11 };
    const two = { projects: [project({ products: [{ item_id: RING, quantity: 6 }, { item_id: 11, quantity: 4 }] })], issues: [issue(1_000)] };
    const unit = (movements: ItemMovement[]) => row({ ...two, projects: [{ ...two.projects[0], status: 'completed' }], movements }).products.map(p => pair(p.unitCost)?.[0]);
    expect(unit([receipt(1, 6, 0), receipt(1, 4, 0, pearl)])).toEqual([100, 100]);
    // 3 of the 6 rings went back: 300 of their 600 stay beside the 200 of the pearls, 3:2
    expect(unit([receipt(1, 6, 600), receipt(1, 4, 200, pearl), kardex('out', 2, 3, { documentKind: 'remittance', documentId: 111, documentProjectId: P })])).toEqual([200, 100]);
  });

  it('says when corrected purchase prices reached the receipts of its products unevenly', () => {
    const pearl = { itemId: 11 };
    const planned = project({ status: 'completed', products: [{ item_id: RING, quantity: 10 }, { item_id: 11, quantity: 10 }] });
    const corrected = (...corrections: Array<[at: number, amount: number]>) => ({ ...issue(1_200), corrections: corrections.map(([at, amount]) => ({ at, amount: fin(amount) })) });
    const [gold, gems] = [{ ...corrected(), movementId: 1 }, { ...corrected(), movementId: 3 }];
    const [rings, pearls] = [receipt(1, 10, 500, { id: 2, pricedAt: 20 }), receipt(2, 10, 900, { ...pearl, id: 4, pricedAt: 40 })];
    const said = (issues: ProjectProfitFacts['issues'], movements: ItemMovement[] = [rings, pearls], one = planned) => row({ projects: [one], issues, movements }).notes.correctedUnevenly;
    const between = { ...gold, ...corrected([30, 200]), movementId: 1 };
    expect(said([between])).toBe(true);
    expect(said([{ ...between, corrections: [{ at: 30, amount: fin(-600) }] }])).toBe(true);
    // before both, after both, put right again before the second, of a rial, or of waste
    expect(said([{ ...between, corrections: [{ at: 10, amount: fin(200) }] }])).toBe(false);
    expect(said([{ ...between, corrections: [{ at: 50, amount: fin(200) }] }])).toBe(false);
    expect(said([{ ...between, corrections: [{ at: 30, amount: fin(200) }, { at: 31, amount: fin(-200) }] }])).toBe(false);
    expect(said([{ ...between, corrections: [{ at: 30, amount: fin(1) }] }])).toBe(false);
    expect(said([gold, { ...between, waste: true }])).toBe(false);
    // after both, but one of them holds a material the other does not
    expect([[gold, { ...between, ...gems, corrections: [{ at: 50, amount: fin(600) }] }], [{ ...between, corrections: [{ at: 50, amount: fin(600) }] }, gems]].map(issues => said(issues))).toEqual([true, true]);
    // a receipt from before its pricing was recorded is from before the correction too
    expect(said([{ ...between, corrections: [{ at: 10, amount: fin(200) }] }], [{ ...rings, pricedAt: null }, pearls])).toBe(true);
    // both products came in two equal parts, before and after
    const halves = (rest: Partial<ItemMovement>, first: number) => [receipt(1, first, 300, { ...rest, id: 5, pricedAt: 20 }), receipt(2, 10 - first, 300, { ...rest, id: 6, pricedAt: 40 })];
    expect(said([between], [...halves({}, 5), ...halves(pearl, 5)])).toBe(false);
    expect(said([between], [...halves({}, 5), ...halves(pearl, 6)])).toBe(true);
    // a half-made piece that went back whole carries no cost, and is no material that dilutes a correction
    const remitted = (quantity: number, id: number) => kardex('out', 2, quantity, { ...pearl, id, documentKind: 'remittance', documentId: 111, documentProjectId: P });
    const asMaterial = (quantity: number, movementId: number) => issue(2_000, { itemId: 11, movementId, quantity });
    expect(said([between, asMaterial(10, 5)], [receipt(1, 10, 500, { ...pearl, id: 2, pricedAt: 20 }), remitted(10, 5), receipt(2, 10, 900, { id: 6, pricedAt: 40 })])).toBe(false);
    // half of the pearls came in again before the rings, and the one material of both was corrected after all of it
    const again = [receipt(1, 10, 500, { ...pearl, id: 2, pricedAt: 20 }), remitted(5, 5), receipt(2, 5, 500, { ...pearl, id: 6, pricedAt: 30 }), receipt(2, 10, 900, { id: 7, pricedAt: 40 })];
    expect(said([{ ...between, corrections: [{ at: 50, amount: fin(200) }] }, asMaterial(5, 5)], again)).toBe(false);
    expect(said([{ ...between, corrections: [{ at: 35, amount: fin(200) }] }, asMaterial(5, 5)], again)).toBe(true);
    // a third of 15 pearls that went back was bought: 20 of the 60 a correction added are of the project's materials
    const partly = { ...asMaterial(15, 5), cost: fin(3_000), corrections: [{ at: 50, amount: fin(60) }] };
    const bought = kardex('in', 1, 5, { ...pearl, id: 3 });
    expect(said([gold, partly], [receipt(1, 10, 500, { ...pearl, id: 2, pricedAt: 20 }), bought, remitted(15, 5), receipt(2, 10, 500, { ...pearl, id: 6, pricedAt: 30 }), receipt(2, 10, 900, { id: 7, pricedAt: 40 })])).toBe(false);
    // one product carries the whole cost, and a running project shows no cost of a unit
    expect(said([between], [rings, receipt(2, 10, 900, { id: 4, pricedAt: 40 })])).toBe(false);
    expect(said([between], [rings, { ...pearls, quantity: fin(9) }], { ...planned, status: 'in_progress' })).toBe(false);
  });

  it('counts a manual voucher on the work in progress once', () => {
    const voucher = (expenses: number, workInProgress: number) => {
      const own = { voucherId: --nextVoucher };
      return [entry(P, expenses, own), entry(P, workInProgress, { ...own, onWorkInProgress: true })];
    };
    const of = (...vouchers: ProjectVoucherRow[][]) => figuresOf(vouchers.flat())[0];
    expect(of(voucher(300, 0), voucher(0, 200))).toEqual([300, 200, 0, 0]);
    // moved from the work in progress to an expense of the project: the issues count it already
    expect(of(voucher(500, -500))).toEqual([0, 0, 0, 0]);
    expect(of(voucher(700, -500))).toEqual([200, 0, 0, 0]);
    // taken off without an expense: named, and no saving
    expect(of(voucher(100, 0), voucher(0, -400))).toEqual([100, 0, 400, 0]);
  });

  it('moves a cost from one project to another, so all of them together stay the same', () => {
    const side = (projectId: number, expenses: number, workInProgress: number) => [
      entry(projectId, expenses, { voucherId: 1 }), entry(projectId, workInProgress, { voucherId: 1, onWorkInProgress: true }),
    ];
    const of = (...sides: ProjectVoucherRow[][]) => figuresOf(sides.flat(), [P, Q, 3]).map(values => values.slice(0, 3));
    expect(of(side(P, 0, -5_000), side(Q, 0, 5_000))).toEqual([[0, -5_000, 0], [0, 5_000, 0], []]);
    expect(of(side(P, 0, -5_000), side(Q, 3_000, 0))).toEqual([[0, -3_000, 2_000], [3_000, 0, 0], []]);
    // more charged than taken off: the rest is a cost of its own
    expect(of(side(P, 0, -1_000), side(Q, 0, 5_000))).toEqual([[0, -1_000, 0], [0, 5_000, 0], []]);
    // 2,000 of the 5,000 come off an expense of the first, so only 3,000 of the 5,000 taken off its work in progress were moved
    expect(of(side(P, -2_000, -5_000), side(Q, 5_000, 0))).toEqual([[-2_000, -3_000, 2_000], [5_000, 0, 0], []]);
    // two projects give 1,000 and 3,000 to a third that takes 2,000: a quarter and three quarters of it
    expect(of(side(P, 0, -1_000), side(Q, 0, -3_000), side(3, 2_000, 0))).toEqual([[0, -500, 500], [0, -1_500, 1_500], [2_000, 0, 0]]);
    // an amount taken off both has no other side
    expect(of(side(P, 0, -400), side(Q, 0, -600))).toEqual([[0, 0, 400], [0, 0, 600], []]);
  });

  it('counts what the receipts of a project left on an account, and the manual voucher that clears it, as no cost', () => {
    const receiptRow = entry(P, -4_000, { accountId: VARIANCE, source: 'receipt' });
    const onVariance = (amount: number, more: Partial<ProjectVoucherRow> = {}) => entry(P, amount, { accountId: VARIANCE, ...more });
    expect(figuresOf([receiptRow])[0]).toEqual([]);
    expect(figuresOf([receiptRow, onVariance(3_000), onVariance(1_500)])[0]).toEqual([500, 0, 0, 4_000]);
    expect(figuresOf([entry(P, 700, { accountId: VARIANCE, source: 'receipt' }), onVariance(-700)])[0]).toEqual([0, 0, 0, 700]);
    // an expense paid from the treasury is one on any account, as is a manual one of a project without a difference, or on its side
    expect(figuresOf([receiptRow, onVariance(300, { source: 'automatic' })])[0]).toEqual([300, 0, 0, 0]);
    expect(figuresOf([receiptRow, entry(Q, 300, { accountId: VARIANCE })])[1]).toEqual([300, 0, 0, 0]);
    expect(figuresOf([receiptRow, onVariance(-200)])[0]).toEqual([-200, 0, 0, 0]);
    // a difference on one account is not cleared on another
    expect(figuresOf([receiptRow, entry(P, 300)])[0]).toEqual([300, 0, 0, 0]);
  });

  it('leaves the cost of a project alone when the difference of its receipts moves to another account of it', () => {
    const own = { accountId: VARIANCE, voucherId: 1 };
    const beside = (amount: number, more: Partial<ProjectVoucherRow> = {}) => entry(P, amount, { voucherId: 1, ...more });
    const left = (amount: number) => entry(P, amount, { accountId: VARIANCE, source: 'receipt' });
    // an expense of 4,000 that the typed cost held already: 6005 is cleared by the account of the expense
    expect(figuresOf([entry(P, 4_000), left(-4_000), entry(P, 4_000, own), beside(-4_000)])[0]).toEqual([4_000, 0, 0, 0]);
    expect(figuresOf([left(700), entry(P, -700, own), beside(700)])[0]).toEqual([0, 0, 0, 0]);
    expect(figuresOf([left(700), entry(P, -700, own), beside(700, { onWorkInProgress: true })])[0]).toEqual([0, 0, 0, 0]);
    expect(figuresOf([left(-4_000), entry(P, 4_000, own), beside(-4_000, { onWorkInProgress: true })])[0]).toEqual([0, 0, 0, 0]);
    // a part of it moves and the rest leaves the project; an expense in the same voucher stays one
    expect(figuresOf([left(-4_000), entry(P, 4_000, own), beside(-1_000), beside(500, { accountId: 7002 })])[0]).toEqual([500, 0, 0, 3_000]);
    // moved to another expense and cleared there: no saving; an expense there later is one
    const later = { accountId: 6003, voucherId: 2 };
    expect(figuresOf([left(3_000), entry(P, -3_000, own), beside(3_000, { accountId: 6003 }), entry(P, -3_000, later)])[0]).toEqual([0, 0, 0, 3_000]);
    expect(figuresOf([entry(P, 4_000), left(-4_000), entry(P, 4_000, own), beside(-4_000), entry(P, 500, { voucherId: 2 })])[0]).toEqual([4_500, 0, 0, 0]);
  });

  it('counts a difference that moves to another project for both, so all of them together stay the same', () => {
    const [own, others] = [{ accountId: VARIANCE, voucherId: 1 }, { voucherId: 1 }];
    const left = (projectId: number, amount: number) => entry(projectId, amount, { accountId: VARIANCE, source: 'receipt' });
    // 3,000 of the real cost of the first was a cost of the second
    expect(figuresOf([left(P, 3_000), entry(P, -3_000, own), entry(Q, 3_000, others)])).toEqual([[-3_000, 0, 0, 0], [3_000, 0, 0, 0]]);
    expect(figuresOf([left(P, 3_000), entry(P, -3_000, own), entry(Q, 3_000, { ...others, onWorkInProgress: true })])).toEqual([[-3_000, 0, 0, 0], [0, 3_000, 0, 0]]);
    // the typed cost of the second held 3,000 that left the work in progress of the first
    const typed = [left(Q, -3_000), entry(Q, 3_000, own), entry(P, -3_000, { ...others, onWorkInProgress: true })];
    expect(figuresOf(typed)).toEqual([[0, -3_000, 0, 0], [3_000, 0, 0, 0]]);
    // its own row stands against its own difference first: nothing moves between the two
    expect(figuresOf([left(P, -3_000), entry(P, 3_000, own), ...typed]).map(values => values.slice(0, 2))).toEqual([[0, 0], [0, 0]]);
    // two differences against each other are both cleared
    expect(figuresOf([left(P, -3_000), left(Q, 3_000), entry(P, 3_000, own), entry(Q, -3_000, own)])).toEqual([[0, 0, 0, 3_000], [0, 0, 0, 3_000]]);
  });

  it('takes a corrected price that was put right again as no difference, so a cost there later stays one', () => {
    const corrected = (amount: number, more: Partial<ProjectVoucherRow> = {}) => entry(P, amount, { accountId: VARIANCE, source: 'correction', ...more });
    const byHand = (amount: number) => entry(P, amount, { accountId: VARIANCE });
    const received = entry(P, 500, { accountId: VARIANCE, source: 'receipt' });
    expect(figuresOf([corrected(8_000), byHand(-8_000)])[0]).toEqual([0, 0, 0, 8_000]);
    expect(figuresOf([corrected(8_000), corrected(-8_000), byHand(5_000)])[0]).toEqual([5_000, 0, 0, 0]);
    expect(figuresOf([corrected(-8_000), corrected(8_000), byHand(-5_000)])[0]).toEqual([-5_000, 0, 0, 0]);
    expect(figuresOf([corrected(8_000), corrected(-8_000), byHand(-5_000)])[0]).toEqual([-5_000, 0, 0, 0]);
    // products typed at their real cost, and the price corrected up to it, in either order: the account holds nothing to clear
    const before = corrected(-500, { day: '2026-05-09' });
    expect([[received, corrected(-500)], [before, received]].map(rows => figuresOf([...rows, byHand(300)])[0])).toEqual([[300, 0, 0, 0], [300, 0, 0, 0]]);
    // each cleared apart, or both by what they leave together
    expect(figuresOf([corrected(8_000), corrected(-3_000), byHand(-8_000), byHand(3_000), byHand(100)])[0]).toEqual([100, 0, 0, 11_000]);
    expect(figuresOf([corrected(8_000), corrected(-3_000), byHand(-5_000), byHand(100)])[0]).toEqual([100, 0, 0, 5_000]);
    expect(figuresOf([corrected(8_000), byHand(-8_000), corrected(-6_000), byHand(6_000), byHand(100)])[0]).toEqual([100, 0, 0, 14_000]);
    // cleared before a receipt of the same day left as much on the other side
    expect(figuresOf([corrected(500), byHand(-500), entry(P, -500, { accountId: VARIANCE, source: 'receipt' })])[0]).toEqual([0, 0, 0, 500]);
    // two receipts alone stay apart, each to be cleared by a voucher of its own
    const receivedAs = (amount: number, more: Partial<ProjectVoucherRow> = {}) => entry(P, amount, { accountId: VARIANCE, source: 'receipt', ...more });
    expect(figuresOf([received, receivedAs(-500), byHand(500)])[0]).toEqual([0, 0, 0, 500]);
    // a receipt of a later day, or on another account, says nothing of this one
    const laterOn = { day: '2026-05-11' };
    const elsewhere = { accountId: EXPENSE };
    expect([laterOn, elsewhere].map(more => figuresOf([corrected(500), corrected(-500), receivedAs(700, more), entry(P, 300, { accountId: VARIANCE, ...laterOn })])[0])).toEqual([[300, 0, 0, 0], [300, 0, 0, 0]]);
    // a cost moved to another project between the two counts for both
    const both = (first: number, second: number, source: ProjectVoucherRow['source'] = 'correction') => {
      const voucherId = ++nextVoucher;
      return [entry(P, first, { accountId: VARIANCE, source, voucherId }), entry(Q, second, { accountId: VARIANCE, source, voucherId })];
    };
    expect(figuresOf([...both(9_000, 9_000), ...both(-9_000, -9_000), ...both(-5_000, 5_000, 'manual')])).toEqual([[-5_000, 0, 0, 0], [5_000, 0, 0, 0]]);
  });

  it('leaves a difference to the manual voucher that cleared it before a later one took the account to zero', () => {
    const on = (source: ProjectVoucherRow['source'], amount: number, day: number) => entry(P, amount, { accountId: VARIANCE, source, day: `2026-05-${10 + day}` });
    // the price corrected, cleared, and the receipt recorded again at the new price on the day it was cleared
    expect(figuresOf([on('correction', 20_000, 1), on('manual', -20_000, 2), on('receipt', -20_000, 2)])[0]).toEqual([0, 0, 0, 20_000]);
    // typed at the real cost and cleared, then the price corrected up to it on a day before
    expect(figuresOf([on('receipt', 5_000, 2), on('manual', -5_000, 3), on('correction', -5_000, 1)])[0]).toEqual([0, 0, 0, 5_000]);
    // corrected, cleared, and put right again on the day of the first; each of the two cleared, and an expense after both
    const back = [on('correction', 20_000, 1), on('manual', -20_000, 2), on('correction', -20_000, 1)];
    expect(figuresOf(back)[0]).toEqual([0, 0, 0, 20_000]);
    expect(figuresOf([...back, on('manual', 20_000, 3), on('manual', 700, 4)])[0]).toEqual([700, 0, 0, 40_000]);
    // in parts, with the last part recorded before the difference that takes the account to zero
    const parts = [on('receipt', -300, 1), on('manual', 150, 2), on('manual', 150, 3), on('correction', -500, 1), on('manual', 250, 4), on('correction', 500, 2)];
    expect(figuresOf(parts)[0]).toEqual([0, 0, 0, 550]);
    // at zero for the expense that follows: by a receipt recorded after the correction of its day, or beside one that left nothing
    expect(figuresOf([on('correction', -300, 1), on('receipt', 300, 1), on('manual', 70, 2)])[0]).toEqual([70, 0, 0, 0]);
    expect(figuresOf([on('correction', 500, 1), on('correction', -500, 1), on('manual', 300, 2), on('receipt', 0, 1)])[0]).toEqual([300, 0, 0, 0]);
    // an expense on the side of the older difference was not recorded to clear it, and one that was reversed clears nothing
    const spent = [on('correction', 500, 1), on('manual', 300, 2), on('receipt', -500, 2)];
    expect(figuresOf(spent)[0]).toEqual([300, 0, 0, 0]);
    expect(figuresOf([...spent, on('manual', 150, 4)])[0]).toEqual([450, 0, 0, 0]);
    expect(figuresOf([on('correction', -500, 1), on('manual', -300, 2), on('receipt', 500, 2)])[0]).toEqual([-300, 0, 0, 0]);
    expect(figuresOf([on('correction', 500, 1), on('manual', 0, 2), on('receipt', -500, 2), on('manual', 300, 5)])[0]).toEqual([300, 0, 0, 0]);
    // nor does one hold a pair open that left nothing, or that was recorded after it on the side it would clear
    expect(figuresOf([on('correction', 500, 1), on('correction', -500, 1), on('manual', -300, 2), on('receipt', 0, 1)])[0]).toEqual([-300, 0, 0, 0]);
    expect(figuresOf([on('correction', 300, 1), on('correction', -500, 1), on('manual', 200, 2), on('receipt', 200, 1)])[0]).toEqual([0, 0, 0, 200]);
    // nor does a pair wait for what was cleared before it, or because of it
    expect(figuresOf([on('correction', 500, 3), on('correction', -500, 3), on('manual', 70, 5), on('receipt', 200, 1), on('manual', -200, 1)])[0]).toEqual([70, 0, 0, 200]);
    expect(figuresOf([on('correction', 500, 1), on('manual', -500, 2), on('correction', 300, 3), on('correction', -300, 3), on('manual', 70, 4)])[0]).toEqual([70, 0, 0, 500]);
  });

  it('clears each difference by a voucher of its day or later, and those above and below zero apart', () => {
    const left = (amount: number, day: string) => entry(P, amount, { accountId: VARIANCE, source: 'receipt', day });
    const byHand = (amount: number, day: string) => entry(P, amount, { accountId: VARIANCE, day });
    expect(figuresOf([left(-4_000, '2026-05-01'), left(1_000, '2026-05-02'), byHand(4_000, '2026-05-03')])[0]).toEqual([0, 0, 0, 4_000]);
    expect(figuresOf([byHand(800, '2026-04-30'), left(-1_000, '2026-05-01'), byHand(1_000, '2026-05-01')])[0]).toEqual([800, 0, 0, 1_000]);
    expect(figuresOf([byHand(800, '2026-04-30'), left(-1_000, '2026-05-01')])[0]).toEqual([800, 0, 0, 0]);
    expect(figuresOf([left(-600, '2026-05-01'), left(-400, '2026-05-02'), byHand(1_000, '2026-05-03')])[0]).toEqual([0, 0, 0, 1_000]);
    // one voucher with what the two leave together clears both, so what comes later on the account is a cost
    const net = [left(-4_000, '2026-05-01'), left(1_000, '2026-05-02'), byHand(3_000, '2026-05-03')];
    expect([1_000, -1_000].map(later => figuresOf([...net, byHand(later, '2026-05-04')])[0])).toEqual([[1_000, 0, 0, 3_000], [-1_000, 0, 0, 3_000]]);
    expect(figuresOf([...net.slice(0, 2), byHand(2_000, '2026-05-03'), byHand(1_000, '2026-05-04'), byHand(500, '2026-05-05')])[0]).toEqual([500, 0, 0, 3_000]);
  });
});

function figuresOf(vouchers: ProjectVoucherRow[], ids = [P, Q]): number[][] {
  const found = voucherCosts(vouchers);
  return ids.map(id => { const c = found.get(id); return c ? [c.expenses, c.workInProgress, c.withdrawn, c.cleared].map(Number) : []; });
}
