import { describe, expect, it } from 'vitest';
import type { SalesCorrectionLineInput } from '../../lib/documents/salesCorrection';
import { fin } from '../../lib/financialDecimal';
import { planAtPricesNow, planSalesCorrection, type InvoiceVat } from '../../services/documents/salesCorrection/salesCorrectionPlan';
import type { SalesInvoiceState, SalesLineState } from '../../services/documents/salesCorrection/salesCorrectionState';

const RIAL: InvoiceVat = { percent: 0, issued: fin(0), currency: 'IRR' };
const line = (id: number, quantity: number, unitPrice: number, discount = 0, more: Partial<SalesLineState> = {}): SalesLineState => ({
  id, itemId: id, itemCode: `B-${id}`, itemName: 'bead', unit: 'piece', quantity: fin(quantity), entered: null, discountPercent: null,
  issued: { unitPrice: fin(unitPrice), discount: fin(discount) }, now: { unitPrice: fin(unitPrice), discount: fin(discount) },
  gross: fin(quantity).multiply(unitPrice), discount: fin(discount), ...more,
});
const stateOf = (lines: SalesLineState[], returned: Array<[number, number, number]> = [], vatCorrected = 0): SalesInvoiceState => ({
  lines, corrections: [], vatCorrected: fin(vatCorrected), returned: new Map(returned.map(([itemId, quantity, net]) => [itemId, { quantity: fin(quantity), net: fin(net) }])),
});
const to = (documentItemId: number, unitPrice: number, discount = 0): SalesCorrectionLineInput => ({ documentItemId, unitPrice, discount });
const plan = (state: SalesInvoiceState, inputs: SalesCorrectionLineInput[], vat = RIAL) => {
  const made = planSalesCorrection(state, inputs, vat);
  return { gross: made.gross.toNumber(), discount: made.discount.toNumber(), vat: made.vat.toNumber(), amount: made.amount.toNumber(), lines: made.lines.map(l => [l.line.id, l.gross.toNumber(), l.discount.toNumber()]) };
};

describe('the plan of a sales price correction', () => {
  it('keeps the price and the discount apart, and takes the changed lines only', () => {
    expect(plan(stateOf([line(1, 10, 100), line(2, 1, 50)]), [to(1, 100, 100), to(2, 50)])).toEqual({ gross: 0, discount: 100, vat: 0, amount: -100, lines: [[1, 0, 100]] });
    expect(plan(stateOf([line(1, 10, 100, 100)]), [to(1, 120, 60)])).toMatchObject({ gross: 200, discount: -40, amount: 240 });
  });

  it('counts no difference for goods that came back before, and goes back to the first amount with the next one', () => {
    const [sold, back] = [line(1, 10, 100), [1, 4, 400] as [number, number, number]];
    expect(plan(stateOf([sold], [back]), [to(1, 80)])).toMatchObject({ gross: -120, amount: -120 });
    const corrected = { ...sold, now: { unitPrice: fin(80), discount: fin(0) }, gross: fin(880) };
    expect(plan(stateOf([corrected], [back]), [to(1, 100)])).toMatchObject({ gross: 120, amount: 120 });
  });

  it('puts the books right when a return from before the correction was voided since', () => {
    // 10 sold at 100, 4 back, corrected to 80 for the other 6, and the return is gone: the 10 are worth 800, not 880
    const corrected = { ...line(1, 10, 100), now: { unitPrice: fin(80), discount: fin(0) }, gross: fin(880) };
    expect(plan(stateOf([corrected]), [to(1, 80)])).toMatchObject({ amount: -80 });
    expect(planAtPricesNow(stateOf([corrected]), RIAL)?.amount.toNumber()).toBe(-80);
    expect(planAtPricesNow(stateOf([corrected], [[1, 4, 400]]), RIAL)).toBeNull();
    expect(planAtPricesNow(stateOf([line(1, 10, 100)]), RIAL)).toBeNull();
    // the net is right, but sales and the discount are both 40 too high
    const split = planAtPricesNow(stateOf([line(1, 10, 100, 0, { gross: fin(1040), discount: fin(40) })]), RIAL);
    expect([split?.gross.toNumber(), split?.discount.toNumber(), split?.amount.toNumber()]).toEqual([-40, -40, 0]);
  });

  it('spreads what came back over two lines of the same goods without losing a rial', () => {
    const [a, b] = [line(1, 3, 100), line(2, 7, 90, 0, { itemId: 1 })];
    // 930 for ten, three of them back at 93
    const made = plan(stateOf([a, b], [[1, 3, 279]]), [to(1, 50), to(2, 50)]);
    expect(made.amount).toBe(-301);
    expect(made.lines.reduce((sum, [, gross]) => sum + gross, 0)).toBeCloseTo(-301, 4);
  });

  it('moves the VAT by its percent of the whole new net, or in proportion where only an amount was entered', () => {
    expect(plan(stateOf([line(1, 1, 1000), line(2, 1, 1000)]), [to(1, 500)], { ...RIAL, percent: 10, issued: fin(200) })).toMatchObject({ vat: -50, amount: -550 });
    expect(plan(stateOf([line(1, 1, 1000)]), [to(1, 500)], { ...RIAL, issued: fin(77) })).toMatchObject({ vat: -38, amount: -538 });
    expect(plan(stateOf([line(1, 1, 900)], [], -10), [to(1, 1000)], { ...RIAL, percent: 10, issued: fin(90) })).toMatchObject({ vat: 20 });
  });

  it('keeps four decimals of a foreign amount', () => {
    expect(plan(stateOf([line(1, 2, 125.5)]), [to(1, 125.4375)], { ...RIAL, currency: 'EUR' }).amount).toBe(-0.125);
  });

  it('refuses what is no correction', () => {
    const state = stateOf([line(1, 10, 100)]);
    const code = (inputs: SalesCorrectionLineInput[], from = state) => { try { plan(from, inputs); return 'made'; } catch (err) { return (err as { code?: string }).code; } };
    expect(code([to(1, 100)])).toBe('SALES_CORRECTION_NO_CHANGE');
    expect(code([to(1, 50)], stateOf([line(1, 10, 100)], [[1, 10, 1000]]))).toBe('SALES_CORRECTION_NO_CHANGE');
    expect(code([to(9, 50)])).toBe('SALES_CORRECTION_LINE_UNKNOWN');
    expect(code([to(1, 50), to(1, 60)])).toBe('SALES_CORRECTION_LINE_TWICE');
    expect(code([to(1, -1)])).toBe('SALES_CORRECTION_NEGATIVE');
    expect(code([to(1, 100, 1001)])).toBe('SALES_CORRECTION_DISCOUNT_ABOVE_PRICE');
    expect(code([to(1, 0)])).toBe('made');
  });
});
