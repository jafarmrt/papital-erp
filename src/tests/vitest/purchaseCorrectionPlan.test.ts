import { describe, expect, it } from 'vitest';
import { fin } from '../../lib/financialDecimal';
import { planCorrection, type ItemBooks } from '../../services/documents/purchaseCorrection/purchaseCorrectionPlan';
import type { CorrectionLineState, CorrectionState } from '../../services/documents/purchaseCorrection/purchaseCorrectionState';
import type { PriceFlowRow } from '../../services/inventory/priceDifferenceFlow';

const row = (id: number, type: string, quantity: number, unitPrice: number, more: Partial<PriceFlowRow> = {}): PriceFlowRow => ({
  id, type, quantity, unitPrice, documentType: null, documentRef: null, reversalOfId: null, isDeleted: 0, use: 'sale', ...more,
});
const line = (id: number, received: number, quantity: number, unitPrice: number, more: Partial<CorrectionLineState> = {}): CorrectionLineState => ({
  id, itemId: 1, itemName: 'bead', itemCode: 'B-1', itemType: 'product', unit: 'piece', quantity: fin(quantity),
  issued: { unitPrice: fin(unitPrice), discount: fin(0) }, now: { unitPrice: fin(unitPrice), discount: fin(0) }, donated: false, found: false, costs: fin(0),
  received: { id: received, total: fin(quantity * unitPrice) }, ...more,
});
const plan = (lines: CorrectionLineState[], prices: Array<[number, number]>, flow: PriceFlowRow[], stock: number, average: number) => {
  const books = new Map<number, ItemBooks>([[1, { stock: fin(stock), average: fin(average), flow }]]);
  const state = { doc: {}, currency: 'IRR', exchangeRate: fin(1), lines } as unknown as CorrectionState;
  const made = planCorrection(state, prices.map(([documentItemId, unitPrice]) => ({ documentItemId, unitPrice, discount: 0, donated: false })), books);
  return { stock: made.stock.toNumber(), average: made.items[0].averageAfter.toNumber(), donated: made.donatedIncome.toNumber(), uses: Object.fromEntries([...made.uses].map(([use, amount]) => [use, amount.toNumber()])), lines: made.lines };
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
