import { describe, expect, it } from 'vitest';
import { fin } from '../../lib/financialDecimal';
import { costBackToSupplier, replayKardexWac, supplierReturnUnitCost, type KardexReplayRow } from '../../services/inventory/kardexReplay';
import { receiptGoodsHeldNow, splitPriceDifference, type PriceFlowRow } from '../../services/inventory/priceDifferenceFlow';

// v12: goods that go back to their supplier leave the stock at what they cost when they came in
const back = (stock: number, average: number, quantity: number, unitCost: number) => {
  const { unitCost: cost, average: after } = costBackToSupplier(stock, average, quantity, unitCost);
  return [Number(cost), Number(after.round(4))];
};
let id = 0;
const row = (type: string, quantity: number, unitPrice: number, documentType: string, more: Partial<KardexReplayRow> = {}): KardexReplayRow =>
  ({ id: ++id, type, quantity: String(quantity), unitPrice: String(unitPrice), documentType, documentRef: null, reversalOfId: null, isDeleted: 0, ...more }) as KardexReplayRow;
const replay = (rows: KardexReplayRow[]) => { const { wac, balance } = replayKardexWac(rows, 0); return [Number(balance), Number(wac.round(4))]; };

describe('the cost of goods that go back to their supplier', () => {
  it('leaves the other goods at their own cost', () => {
    expect(back(20, 1500, 4, 1000)).toEqual([1000, 1625]);
    expect(back(20, 1500, 10, 2000)).toEqual([2000, 1000]);
  });

  it('is the average where nothing stays, or where the stock is not worth what the goods had cost', () => {
    expect(back(10, 1500, 10, 1000)).toEqual([1500, 1500]);
    expect(back(12, 1900, 10, 10_000)).toEqual([1900, 1900]);
    // all of the value would go with them, and the two that stay are worth something
    expect(back(12, 1000, 10, 1200)).toEqual([1000, 1000]);
  });

  it('takes the goods of the receipt that left before out of the others, so the goods that stay cost what the others did', () => {
    // 100 at 3 and 100 at 7, 99 of them sold: 50.5 of each are left, at 5 on average
    const unitCost = (quantity: number, cost: number) => supplierReturnUnitCost(101, 5000, quantity, { unitCost: cost, held: '50.5' });
    const stay = (quantity: number, cost: number) => back(101, 5000, quantity, Number(unitCost(quantity, cost)))[1];
    expect(stay(100, 3000)).toBe(7000);
    expect(stay(72, 7000)).toBe(3000);
    expect(Number(unitCost(50, 3000))).toBe(3000);
    // all of the stock is of the receipt; and a stock that is not worth what its goods had cost
    expect(Number(supplierReturnUnitCost(10, 1000, 4, { unitCost: 1000, held: 10 }))).toBe(1000);
    expect(Number(supplierReturnUnitCost(12, 1000, 11, { unitCost: 5000, held: 10 }))).toBe(1000);
  });

  it('is replayed from the Kardex as the engine did it, also when the return is voided', () => {
    const bought = [row('in', 10, 1000, 'receipt'), row('in', 10, 2000, 'receipt')];
    const returned = row('out', 4, 1000, 'purchase_return');
    expect(replay([...bought, returned])).toEqual([16, 1625]);
    expect(replay([...bought, row('out', 4, 1000, 'remittance')])).toEqual([16, 1500]);
    const voided = { ...returned, isDeleted: 1 };
    expect(replay([...bought, voided, row('in', 4, 1000, 'purchase_return', { reversalOfId: returned.id })])).toEqual([20, 1500]);
  });
});

describe('the goods of a receipt that are still in stock', () => {
  const flow = (type: string, quantity: number, unitPrice: number, more: Partial<PriceFlowRow> = {}): PriceFlowRow =>
    ({ ...row(type, quantity, unitPrice, 'receipt'), use: 'count', ...more }) as PriceFlowRow;
  const held = (rows: PriceFlowRow[], ...of: PriceFlowRow[]) => Number(receiptGoodsHeldNow(rows, of.map(r => r.id)).round(6));

  it('are the part of the mix that did not leave, and come back with what brings it back', () => {
    const [cheap, dear] = [flow('in', 100, 3000), flow('in', 100, 7000)];
    const sale = flow('out', 100, 5000, { use: 'sale', documentType: 'invoice' });
    expect(held([cheap, dear, sale], cheap)).toBe(50);
    const back = flow('in', 20, 5000, { use: 'sale', documentType: 'return', bringsBack: [sale.id] });
    expect(held([cheap, dear, sale, back], cheap)).toBe(60);
    const voided = [{ ...back, isDeleted: 1 }, flow('out', 20, 5000, { reversalOfId: back.id })];
    expect(held([cheap, dear, sale, ...voided], cheap)).toBe(50);
    expect(held([cheap, dear, { ...sale, isDeleted: 1 }, flow('in', 100, 5000, { reversalOfId: sale.id })], cheap)).toBe(100);
    // goods that came in at the average of their day are nobody's
    expect(held([cheap, dear, sale, flow('in', 100, 5000, { documentType: 'return', use: 'sale', bringsBack: 'average' })], cheap)).toBe(50);
  });

  it('go back first, and what a cost that comes later adds follows them', () => {
    const [cheap, dear] = [flow('in', 100, 3000), flow('in', 100, 7000)];
    const sale = flow('out', 99, 5000, { use: 'sale', documentType: 'invoice' });
    const returned = flow('out', 100, 4980, { documentType: 'purchase_return', takesBack: [cheap.id] });
    const rows = [cheap, dear, sale, returned];
    expect(held(rows, cheap)).toBe(0);
    expect(held(rows, dear)).toBe(1);
    const { stock, used } = splitPriceDifference(rows, { rowId: cheap.id, before: fin(300_000), after: fin(400_000), difference: 100_000 });
    expect([Number(stock), Number(used.get('sale')), Number(used.get('count'))]).toEqual([0, 49_500, 50_500]);
  });
});
