import { describe, expect, it } from 'vitest';
import { stockDayValue, type KardexDayRow } from '../../services/inventory/stockDayValue';

// v12: the stock and the average cost of one item at the end of a day, from its whole Kardex (`GET /reports/inventory-value`)
const MAIN = { id: 1, code: 'MAIN', name: 'انبار مرکزی', isActive: 1 };
const resolve = (raw: unknown) => (['', 'MAIN'].includes(String(raw ?? '')) ? MAIN : null);

let nextId = 0;
const row = (type: 'in' | 'out', day: string, quantity: number, unitPrice: number, more: Partial<KardexDayRow> = {}): KardexDayRow => ({
  id: ++nextId, itemId: 1, type, day, quantity, unitPrice, documentType: type === 'in' ? 'receipt' : 'invoice', documentRef: `R-${nextId}`,
  reversalOfId: null, isDeleted: 0, location: 'MAIN', isOpening: false, isFree: false, ...more,
});
const undo = (original: KardexDayRow, day: string): KardexDayRow[] => {
  original.isDeleted = 1;
  return [row(original.type === 'in' ? 'out' : 'in', day, Number(original.quantity), Number(original.unitPrice), {
    documentType: original.documentType, documentRef: `REV-${original.documentRef}`, reversalOfId: original.id,
  })];
};
const on = (asOf: string, rows: KardexDayRow[], wac: string | null = '0') => {
  const value = stockDayValue({ wac }, rows, asOf, resolve);
  return {
    places: value.places.map(p => [p.warehouse?.code ?? null, p.quantity.toString()]), cost: value.unitCost.toString(),
    from: value.lastCost && [value.lastCost.kind, value.lastCost.date], lastOut: value.lastOut, firstIn: value.firstIn,
  };
};

describe('stock and cost of an item on a day', () => {
  it('averages the cost over the rows up to the day, in the order they were registered', () => {
    const rows = [row('in', '2026-04-01', 10, 100), row('in', '2026-06-01', 10, 200), row('out', '2026-06-05', 15, 150), row('in', '2026-05-01', 5, 400)];
    expect(on('2026-04-30', rows)).toEqual({ places: [['MAIN', '10']], cost: '100', from: ['purchase', '2026-04-01'], lastOut: null, firstIn: '2026-04-01' });
    // the receipt entered later with an earlier day counts from its own day: (10 x 100 + 5 x 400) / 15
    expect(on('2026-05-31', rows)).toMatchObject({ places: [['MAIN', '15']], cost: '200' });
    expect(on('2026-06-30', rows)).toMatchObject({ places: [['MAIN', '10']], cost: '275', from: ['purchase', '2026-05-01'], lastOut: '2026-06-05' });
  });

  it('counts a voided row on no day before its void, and with its reversal afterwards as the engine did', () => {
    const first = row('in', '2026-04-01', 10, 100);
    const wrong = row('in', '2026-04-02', 10, 500);
    const sale = row('out', '2026-04-03', 5, 300);
    const rows = [first, wrong, sale, ...undo(wrong, '2026-05-10')];
    expect(on('2026-04-30', rows)).toMatchObject({ places: [['MAIN', '5']], cost: '100' });
    // 15 x 300 less the 10 x 500 of the voided row is below zero, so the engine kept the cost it had
    expect(on('2026-05-10', rows)).toMatchObject({ places: [['MAIN', '5']], cost: '300', from: ['purchase', '2026-04-01'] });
  });

  it('takes a purchase price correction into the cost from its own day on, and for no movement', () => {
    const correction = { ...row('in', '2026-06-01', 0, 0, { documentType: 'price_correction' }), type: 'value' as const, totalPrice: -300 };
    const rows = [row('in', '2026-04-01', 10, 100), row('out', '2026-05-01', 4, 100), correction, row('in', '2026-06-10', 6, 90)];
    expect(on('2026-05-31', rows)).toMatchObject({ places: [['MAIN', '6']], cost: '100', from: ['purchase', '2026-04-01'] });
    // (6 x 100 - 300) / 6
    expect(on('2026-06-01', rows)).toEqual({ places: [['MAIN', '6']], cost: '50', from: ['price_correction', '2026-06-01'], lastOut: '2026-05-01', firstIn: '2026-04-01' });
    expect(on('2026-06-10', rows)).toMatchObject({ places: [['MAIN', '12']], cost: '70', from: ['purchase', '2026-06-10'] });
  });

  it('takes the corrections of a document that was voided later in with its void, and never names them', () => {
    const correction = (day: string, totalPrice: number): KardexDayRow => ({ ...row('in', day, 0, 0, { documentType: 'price_correction', voidedDay: '2026-06-20' }), type: 'value', totalPrice });
    const dear = row('in', '2026-04-03', 5, 1000);
    const rows = [row('in', '2026-04-01', 5, 100), dear, correction('2026-05-01', -4500), correction('2026-06-01', 4500), ...undo(dear, '2026-06-20')];
    for (const day of ['2026-04-30', '2026-05-10', '2026-06-10', '2026-06-20']) {
      expect(on(day, rows)).toMatchObject({ places: [['MAIN', '5']], cost: '100', from: ['purchase', '2026-04-01'] });
    }
  });

  it('keeps a document that was voided after its day was locked until the day before its void', () => {
    const kept = { countedUntil: '2026-06-20' };
    const first = row('in', '2026-04-01', 10, 100);
    const wrong = row('in', '2026-04-02', 10, 500, kept);
    const correction: KardexDayRow = { ...row('in', '2026-05-01', 0, 0, { documentType: 'price_correction', voidedDay: '2026-06-20', ...kept }), type: 'value', totalPrice: -1000 };
    const sale = row('out', '2026-04-03', 5, 300, kept);
    const rows = [first, wrong, correction, sale];
    const days = ['2026-04-01', '2026-04-30', '2026-05-10', '2026-06-19'];
    const before = days.map(day => on(day, rows));
    expect(before[1]).toEqual({ places: [['MAIN', '15']], cost: '300', from: ['purchase', '2026-04-02'], lastOut: '2026-04-03', firstIn: '2026-04-01' });
    expect(before[2]).toMatchObject({ cost: '250', from: ['price_correction', '2026-05-01'] });
    rows.push(...undo(sale, '2026-06-20'), ...undo(wrong, '2026-06-20'));
    expect(days.map(day => on(day, rows))).toEqual(before);
    const plain = rows.map(r => ({ ...r, countedUntil: null }));
    expect(on('2026-06-20', rows)).toEqual(on('2026-06-20', plain));
    expect(on('2026-06-20', rows)).toMatchObject({ places: [['MAIN', '10']], lastOut: null });
    // on a day that was not locked the void leaves the day
    expect(on('2026-06-19', plain)).toMatchObject({ places: [['MAIN', '10']], cost: '100' });
  });

  it('takes a voided sale for no movement out', () => {
    const sale = row('out', '2026-04-20', 4, 100);
    const rows = [row('in', '2026-04-01', 10, 100), row('out', '2026-04-05', 1, 100), sale, ...undo(sale, '2026-04-25')];
    expect(on('2026-04-22', rows)).toMatchObject({ places: [['MAIN', '9']], lastOut: '2026-04-05' });
    expect(on('2026-04-30', rows)).toMatchObject({ places: [['MAIN', '9']], lastOut: '2026-04-05' });
  });

  it('has no cost on a day before the first one, and the typed cost only when no movement ever brought one', () => {
    const free = row('in', '2026-04-01', 3, 0);
    expect(on('2026-04-10', [free], '70')).toMatchObject({ places: [['MAIN', '3']], cost: '70', from: ['item_card', null] });
    expect(on('2026-04-10', [free, row('in', '2026-05-01', 3, 80)], '80')).toMatchObject({ cost: '0', from: null });
    expect(on('2026-04-10', [free], null)).toMatchObject({ cost: '0', from: null });
  });

  it('keeps the purchase as the source of the cost after a count that found more at the same cost, and after donated goods', () => {
    const rows = [row('in', '2026-04-01', 10, 100), row('in', '2026-04-10', 1, 100, { documentType: 'audit' }), row('in', '2026-04-20', 1, 160, { documentType: 'audit' })];
    expect(on('2026-04-15', rows)).toMatchObject({ places: [['MAIN', '11']], cost: '100', from: ['purchase', '2026-04-01'] });
    expect(on('2026-04-20', rows)).toMatchObject({ places: [['MAIN', '12']], cost: '105', from: ['count', '2026-04-20'] });
    // donated goods come in at the cost the item had
    expect(on('2026-04-30', [row('in', '2026-04-01', 10, 100), row('in', '2026-04-12', 2, 100, { isFree: true })]))
      .toMatchObject({ places: [['MAIN', '12']], cost: '100', from: ['purchase', '2026-04-01'] });
    // as the first stock of an item they come in at the cost typed on its card
    expect(on('2026-04-30', [row('in', '2026-04-12', 4, 500, { isFree: true })], '500')).toMatchObject({ cost: '500', from: ['item_card', null] });
    // the only purchase is voided: the count at its cost is all that is left to name
    const gone = row('in', '2026-04-01', 10, 100);
    expect(on('2026-04-30', [gone, ...undo(gone, '2026-04-05'), row('in', '2026-04-10', 3, 100, { documentType: 'audit' })]))
      .toMatchObject({ places: [['MAIN', '3']], cost: '100', from: ['count', '2026-04-10'] });
  });

  it('names where the last cost came from, and a return or a transfer brings none', () => {
    const rows = [
      row('in', '2026-04-01', 5, 100, { documentType: 'audit', isOpening: true }),
      row('in', '2026-04-02', 5, 110, { documentType: 'audit' }),
      row('in', '2026-04-03', 5, 120, { documentType: 'production_receipt' }),
      row('out', '2026-04-04', 5, 110),
      row('in', '2026-04-05', 5, 110, { documentType: 'return' }),
      row('out', '2026-04-06', 2, 110, { documentType: 'transfer' }),
      row('in', '2026-04-06', 2, 110, { documentType: 'transfer', location: 'LOST' }),
    ];
    expect(['2026-04-01', '2026-04-02', '2026-04-03', '2026-04-30'].map(day => on(day, rows).from?.[0])).toEqual(['opening', 'count', 'production', 'production']);
    // a place that names no warehouse keeps its stock apart; the transfer is no movement out of the stock
    expect(on('2026-04-30', rows)).toMatchObject({ places: [['MAIN', '13'], [null, '2']], cost: '110', lastOut: '2026-04-04' });
  });
});
