import { describe, expect, it } from 'vitest';
import { costBackToSupplier, replayKardexWac, type KardexReplayRow } from '../../services/inventory/kardexReplay';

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

  it('is replayed from the Kardex as the engine did it, also when the return is voided', () => {
    const bought = [row('in', 10, 1000, 'receipt'), row('in', 10, 2000, 'receipt')];
    const returned = row('out', 4, 1000, 'purchase_return');
    expect(replay([...bought, returned])).toEqual([16, 1625]);
    expect(replay([...bought, row('out', 4, 1000, 'remittance')])).toEqual([16, 1500]);
    const voided = { ...returned, isDeleted: 1 };
    expect(replay([...bought, voided, row('in', 4, 1000, 'purchase_return', { reversalOfId: returned.id })])).toEqual([20, 1500]);
  });
});
