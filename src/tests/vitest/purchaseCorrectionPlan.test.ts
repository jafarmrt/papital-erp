import { describe, expect, it } from 'vitest';
import { fin } from '../../lib/financialDecimal';
import { planCorrection, planCostParts, type CorrectionPlan, type ItemBooks } from '../../services/documents/purchaseCorrection/purchaseCorrectionPlan';
import type { CorrectionLineState, CorrectionState } from '../../services/documents/purchaseCorrection/purchaseCorrectionState';
import type { PriceFlowRow } from '../../services/inventory/priceDifferenceFlow';

const row = (id: number, type: string, quantity: number, unitPrice: number, more: Partial<PriceFlowRow> = {}): PriceFlowRow => ({
  id, type, quantity, unitPrice, documentType: null, documentRef: null, reversalOfId: null, isDeleted: 0, use: 'sale', ...more,
});
const line = (id: number, received: number, quantity: number, unitPrice: number, more: Partial<CorrectionLineState> = {}): CorrectionLineState => ({
  id, itemId: 1, itemName: 'bead', itemCode: 'B-1', location: null, itemType: 'product', unit: 'piece', quantity: fin(quantity),
  issued: { unitPrice: fin(unitPrice), discount: fin(0) }, now: { unitPrice: fin(unitPrice), discount: fin(0) }, entered: null, donated: false, found: false, opening: false, costs: fin(0),
  received: { id: received, total: fin(quantity * unitPrice) }, ...more,
});
const booksOf = (flow: PriceFlowRow[], stock: number, average: number) => new Map<number, ItemBooks>([[1, { stock: fin(stock), average: fin(average), flow }]]);
const stateOf = (lines: CorrectionLineState[]) => ({ doc: {}, currency: 'IRR', exchangeRate: fin(1), lines }) as unknown as CorrectionState;
const plan = (lines: CorrectionLineState[], prices: Array<[number, number]>, flow: PriceFlowRow[], stock: number, average: number) =>
  figures(planCorrection(stateOf(lines), prices.map(([documentItemId, unitPrice]) => ({ documentItemId, unitPrice, discount: 0, donated: false })), booksOf(flow, stock, average)));
const costPlan = (lines: CorrectionLineState[], parts: Array<[number, number]>, flow: PriceFlowRow[], stock: number, average: number) =>
  figures(planCostParts(stateOf(lines), new Map(parts.map(([id, part]) => [id, fin(part)])), booksOf(flow, stock, average)));
const figures = (made: CorrectionPlan) => {
  return { amount: made.amount.toNumber(), found: made.found.toNumber(), stock: made.stock.toNumber(), average: made.items[0].averageAfter.toNumber(), donated: made.donatedIncome.toNumber(), uses: Object.fromEntries([...made.uses].map(([use, amount]) => [use, amount.toNumber()])), lines: made.lines };
};

describe('the plan of a purchase price correction', () => {
  it('ends where the right price from the start does, also after goods that came and went, and goes back with the next correction', () => {
    // 8 sold, 4 received at the wrong price, the 8 returned, 3 sold, and the return undone: one unit is left
    const flow = [
      row(1, 'in', 8, 1000), row(2, 'out', 8, 1000), row(3, 'in', 4, 1000), row(4, 'in', 8, 1000, { bringsBack: [2], isDeleted: 1 }),
      row(5, 'out', 3, 1000), row(6, 'out', 8, 1000, { reversalOfId: 4 }),
    ];
    expect(plan([line(11, 3, 4, 1000)], [[11, 100]], flow, 1, 1000)).toMatchObject({ stock: -300, average: 700, uses: { sale: -900, count: -2400 } });
    const corrected = [...flow.map(r => (r.id === 3 ? { ...r, cost: fin(400) } : r)), row(7, 'value', 0, 0, { totalPrice: -300 })];
    const now = { unitPrice: fin(100), discount: fin(0) };
    expect(plan([line(11, 3, 4, 1000, { now })], [[11, 1000]], corrected, 1, 700)).toMatchObject({ stock: 300, average: 1000, uses: { sale: 900, count: 2400 } });
  });

  it('refuses an average cost that would not stay positive', () => {
    // the average on the card is far from the one the movements made
    expect(() => plan([line(11, 1, 10, 1000)], [[11, 100]], [row(1, 'in', 10, 1000)], 10, 500)).toThrow(/صفر یا منفی/);
  });

  it('gives a sold out item the corrected average, for the next goods that come in at the average cost', () => {
    const made = plan([line(11, 1, 5, 1000)], [[11, 100]], [row(1, 'in', 5, 1000), row(2, 'out', 5, 1000)], 0, 1000);
    expect(made).toMatchObject({ stock: 0, average: 100, uses: { sale: -4500 } });
    expect(made.lines[0].averageOfFew?.toNumber()).toBe(100);
  });

  it('gives a free line of the same goods its share of the priced line before it, then its own price', () => {
    // 5 at 1000, then 5 without a price: they came in at the average cost
    const flow = [row(1, 'in', 5, 1000), row(2, 'in', 5, 1000, { use: 'donated', bringsBack: 'average' })];
    const lines = [line(11, 1, 5, 1000), line(12, 2, 5, 0, { received: { id: 2, total: fin(5000) } })];
    expect(plan(lines, [[11, 100]], flow, 10, 1000)).toMatchObject({ stock: -9000, average: 100, uses: { donated: 4500 } });
    for (const prices of [[[11, 100], [12, 300]], [[12, 300], [11, 100]]] as Array<Array<[number, number]>>) {
      expect(plan(lines, prices, flow, 10, 1000)).toMatchObject({ stock: -8000, average: 200 });
    }
  });
});

describe('the plan of a cost beside the price', () => {
  // 10 at 1000, 4 sold
  const flow = [row(1, 'in', 10, 1000), row(2, 'out', 4, 1000)];

  it('puts the part of a line on its goods and leaves the supplier alone, and takes it back the same way', () => {
    const made = costPlan([line(11, 1, 10, 1000)], [[11, 500]], flow, 6, 1000);
    expect(made).toMatchObject({ amount: 0, found: 0, stock: 300, average: 1050, uses: { sale: 200 } });
    const withCost = [{ ...flow[0], cost: fin(10500) }, flow[1], row(3, 'value', 0, 0, { totalPrice: 300 })];
    expect(costPlan([line(11, 1, 10, 1000, { costs: fin(500) })], [[11, -500]], withCost, 6, 1050)).toMatchObject({ amount: 0, stock: -300, average: 1000, uses: { sale: -200 } });
  });

  it('stays on the line when its price is corrected later', () => {
    const withCost = [{ ...flow[0], cost: fin(10500) }, flow[1], row(3, 'value', 0, 0, { totalPrice: 300 })];
    // the price goes to 1100: 1000 more for the supplier, the 500 of the cost is untouched
    expect(plan([line(11, 1, 10, 1000, { costs: fin(500) })], [[11, 1100]], withCost, 6, 1050)).toMatchObject({ amount: 1000, stock: 600, average: 1150, uses: { sale: 400 } });
  });

  it('puts nothing on a line without a price', () => {
    expect(() => costPlan([line(11, 1, 5, 0, { received: { id: 1, total: fin(5000) } })], [[11, 100]], [row(1, 'in', 5, 1000)], 5, 1000)).toThrow(/قیمت ندارد/);
  });
});

describe('the plan of the first cost of goods a stock count found', () => {
  const found = (unitPrice: number) => line(11, 1, 3, 0, { found: true, now: { unitPrice: fin(unitPrice), discount: fin(0) }, received: { id: 1, total: fin(0) } });

  it('gives the goods their cost, owed to nobody', () => {
    const flow = [row(1, 'in', 3, 0), row(2, 'out', 1, 0)];
    expect(plan([found(0)], [[11, 900]], flow, 2, 0)).toMatchObject({ amount: 0, found: 2700, stock: 1800, average: 900, donated: 0, uses: { sale: 900 } });
  });

  it('goes back to nothing without a rial left, the rounding on the difference of the count', () => {
    // 3 found at 0.5: a cost of 2 rials (whole rials), 1 of them left with the one that was sold
    const flow = [row(1, 'in', 3, 0, { cost: fin(1.5) }), row(2, 'value', 0, 0, { totalPrice: 2 })];
    const made = plan([found(0.5)], [[11, 0]], flow, 3, 0.6667);
    expect(made.average).toBe(0);
    expect(made.amount).toBe(0);
    expect(made.stock).toBeCloseTo(-2, 3);
  });

  it('refuses to make goods worthless that are out of the stock', () => {
    const flow = [row(1, 'in', 3, 0, { cost: fin(2700) }), row(2, 'out', 1, 0), row(3, 'value', 0, 0, { totalPrice: 1800 })];
    expect(() => plan([found(900)], [[11, 0]], flow, 2, 900)).toThrow(/فروخته، مصرف یا ضایع شده است/);
    // sold and voided since: all of them are in the stock again
    const voided = [flow[0], { ...flow[1], isDeleted: 1 }, flow[2], row(4, 'in', 1, 900, { reversalOfId: 2 })];
    expect(plan([found(900)], [[11, 0]], voided, 3, 900)).toMatchObject({ stock: -2700, average: 0, found: -2700 });
    // five more were bought for 1,000 each before the sale was voided: the found goods lie among them without a value
    const bought = [flow[0], { ...row(2, 'out', 3, 900), isDeleted: 1 }, row(3, 'in', 5, 1000), row(4, 'in', 3, 900, { reversalOfId: 2 })];
    expect(plan([found(900)], [[11, 0]], bought, 8, 962.5)).toMatchObject({ stock: -2700, average: 625, found: -2700, uses: {} });
  });

  it('gives goods their cost beside others that left without one long ago', () => {
    // 3 found and lost again before anyone gave them a cost, then 3 found
    const flow = [row(1, 'in', 3, 0), row(2, 'out', 3, 0, { use: 'count' }), row(3, 'in', 3, 0)];
    const later = line(11, 3, 3, 0, { found: true, received: { id: 3, total: fin(0) } });
    expect(plan([later], [[11, 900]], flow, 3, 0)).toMatchObject({ stock: 2700, average: 900, found: 2700 });
  });

  it('refuses to make goods worthless that a return brought back, or next to it, but not ones a project released', () => {
    const sold = [row(1, 'in', 3, 0, { cost: fin(2700) }), row(2, 'value', 0, 0, { totalPrice: 2700 }), row(3, 'out', 3, 900)];
    // the return can be voided, then the sale: the goods would come back without a cost
    const returned = [...sold, row(4, 'in', 3, 900, { bringsBack: [3] })];
    for (const price of [0, 0.1]) expect(() => plan([found(900)], [[11, price]], returned, 3, 900)).toThrow(/فروخته، مصرف یا ضایع شده است/);
    const released = [sold[0], sold[1], row(3, 'out', 3, 900, { use: 'project:1' }), row(4, 'in', 3, 900, { use: 'project:1', bringsBack: [3], forGood: true })];
    expect(plan([found(900)], [[11, 0]], released, 3, 900)).toMatchObject({ stock: -2700, average: 0, uses: {} });
  });

  it('sets them to zero when a count missed some of them, but not when some were sold', () => {
    const flow = [
      row(1, 'in', 5, 0), row(2, 'in', 3, 0, { cost: fin(300_000) }), row(3, 'out', 3, 0, { use: 'count' }), row(4, 'value', 0, 0, { totalPrice: 187_500 }),
    ];
    const later = line(11, 2, 3, 0, { found: true, now: { unitPrice: fin(100_000), discount: fin(0) }, received: { id: 2, total: fin(0) } });
    expect(plan([later], [[11, 0]], flow, 5, 37_500)).toMatchObject({ stock: -187_500, average: 0, found: -300_000 });
    const sold = flow.map(r => (r.id === 3 ? { ...r, use: 'sale' as const } : r));
    expect(() => plan([later], [[11, 0]], sold, 5, 37_500)).toThrow(/فروخته، مصرف یا ضایع شده است/);
  });

  it('leaves no part of a rial on the rows either, so nothing comes back with one', () => {
    // 5 found, 3 found and priced at 100,000, 3 missed; the missed ones carry a rial more than their part of what is taken back
    const flow = [
      row(1, 'in', 5, 0, { use: 'count', bringsBack: 'average' }), row(2, 'in', 3, 0, { cost: fin(150_000) }), row(3, 'out', 3, 0, { use: 'count' }),
      row(4, 'value', 0, 0, { totalPrice: 93_750 }),
    ];
    const later = line(11, 2, 3, 0, { found: true, now: { unitPrice: fin(50_000), discount: fin(0) }, received: { id: 2, total: fin(0) } });
    const books = new Map<number, ItemBooks>([[1, { stock: fin(5), average: fin(18_750), flow, shares: new Map([[3, { amount: fin(56_251) }]]) }]]);
    const made = planCorrection(stateOf([later]), [{ documentItemId: 11, unitPrice: 0, discount: 0, donated: false }], books);
    expect(made.lines[0].shares.filter(s => s.rowId === 3).map(s => s.share.toNumber())).toEqual([-56_251]);
    expect(figures(made)).toMatchObject({ stock: -93_750, average: 0, found: -150_000 });
  });

  it('counts goods that left for less than a hundredth of a rial each as worthless', () => {
    // 10,000 found, 4,000 of them sold; the new cost of 50 rials is 20 for the sold ones
    const flow = [row(1, 'in', 10_000, 0, { cost: fin(10_000) }), row(2, 'value', 0, 0, { totalPrice: 10_000 }), row(3, 'out', 4000, 1)];
    const many = line(11, 1, 10_000, 0, { found: true, now: { unitPrice: fin(1), discount: fin(0) }, received: { id: 1, total: fin(0) } });
    expect(() => plan([many], [[11, 0.005]], flow, 6000, 1)).toThrow(/فروخته، مصرف یا ضایع شده است/);
    expect(plan([many], [[11, 0.05]], flow, 6000, 1).average).toBeCloseTo(0.05, 3);
  });

  it('leaves the cost of others in the stock alone, however small', () => {
    // 100,000 found at 0.9 rial and 100,000 at 5; the second ones go back to the average of the first
    const flow = [row(1, 'in', 100_000, 0, { cost: fin(90_000) }), row(2, 'in', 100_000, 0, { use: 'count', bringsBack: 'average', cost: fin(500_000) }), row(3, 'value', 0, 0, { totalPrice: 590_000 })];
    const second = line(12, 2, 100_000, 0, { found: true, now: { unitPrice: fin(5), discount: fin(0) }, received: { id: 2, total: fin(0) } });
    expect(plan([second], [[12, 0]], flow, 200_000, 2.95)).toMatchObject({ stock: -410_000, average: 0.9 });
  });

  it('refuses to call them donated', () => {
    const books = booksOf([row(1, 'in', 3, 0)], 3, 0);
    expect(() => planCorrection(stateOf([found(0)]), [{ documentItemId: 11, unitPrice: 0, discount: 0, donated: true }], books)).toThrow(/شمارش پیدا شده/);
  });
});
