import { describe, expect, it } from 'vitest';
import type { SalesCorrectionSheet } from '../../lib/documents/salesCorrection';
import {
  backToIssuedPrices, changedSalesLines, draftOfSalesSheet, factorBlock, percentBlock, salesCorrectionBlock, salesCorrectionInput, withDiscountPercent, withFactor,
} from '../../lib/documents/salesCorrectionForm';
import { correctedInvoice } from '../../lib/invoices/correctedInvoice';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';

const line = (documentItemId: number, quantity: number, unitPrice: number, discount = 0, issuedUnitPrice = unitPrice) => ({
  documentItemId, itemId: documentItemId, itemCode: `B-${documentItemId}`, itemName: 'bead', unit: 'piece', quantity, returned: 0, sold: quantity, issuedUnitPrice, issuedDiscount: 0, unitPrice, discount, discountPercent: null,
});
const sheetOf = (currency: string, lines: SalesCorrectionSheet['lines']): SalesCorrectionSheet => ({
  documentId: 7, refNumber: 'S-7', date: '2026-11-01', partyName: 'buyer', currency, version: 3, earliestDate: '2026-11-01', lines, corrections: [],
});
const TODAY = '2026-12-01';

describe('the form of a sales price correction', () => {
  const sheet = sheetOf('IRR', [line(1, 3, 33_335), line(2, 1, 50_000, 5_000, 60_000)]);
  const draft = draftOfSalesSheet(sheet, TODAY);

  it('sends the changed lines only', () => {
    expect(changedSalesLines(sheet, draft)).toEqual([]);
    const next = { ...draft, reason: '  agreed  ', lines: draft.lines.map(l => (l.documentItemId === 2 ? { ...l, unitPrice: 40_000 } : l)) };
    expect(salesCorrectionInput(sheet, next)).toEqual({ version: 3, date: TODAY, reason: 'agreed', lines: [{ documentItemId: 2, unitPrice: 40_000, discount: 5_000 }] });
  });

  it('writes one discount percent on every line, in whole rials', () => {
    expect(withDiscountPercent(sheet, draft, '10').lines.map(l => [l.unitPrice, l.discount])).toEqual([[33_335, 10_001], [50_000, 5_000]]);
  });

  it('counts a factor from the prices of the invoice, so twice is the same as once', () => {
    const once = withFactor(sheet, draft, '1.1');
    expect(once.lines.map(l => [l.unitPrice, l.discount])).toEqual([[36_669, 0], [55_000, 5_500]]);
    expect(withFactor(sheet, once, '1.1')).toEqual(once);
  });

  it('keeps every stored decimal of a foreign price', () => {
    const euro = sheetOf('EUR', [line(1, 2, 12.345)]);
    expect(withFactor(euro, draftOfSalesSheet(euro, TODAY), '1.01').lines[0].unitPrice).toBe(12.4685);
    expect(withDiscountPercent(euro, draftOfSalesSheet(euro, TODAY), '5').lines[0].discount).toBe(1.2345);
  });

  it('counts and sends a line in the unit it was written in', () => {
    const cartons = sheetOf('IRR', [{ ...line(1, 24, 1_000_000), enteredUnit: 'carton', enteredQuantity: 2 }]);
    const next = withDiscountPercent(cartons, draftOfSalesSheet(cartons, TODAY), '10');
    expect(changedSalesLines(cartons, next)).toEqual([{ documentItemId: 1, unitPrice: 1_000_000, discount: 200_000, enteredUnit: 'carton' }]);
  });

  it('goes back to the prices of the issue', () => {
    expect(backToIssuedPrices(sheet, draft).lines[1]).toEqual({ documentItemId: 2, unitPrice: 60_000, discount: 0, discountPercent: null });
  });

  it('says what is missing', () => {
    const changed = withDiscountPercent(sheet, draft, '20');
    expect(salesCorrectionBlock(sheet, draft, { record: false })).toContain('هیچ قیمتی عوض نشده');
    expect(salesCorrectionBlock(sheet, { ...changed, date: '' }, { record: false })).toContain('تاریخ');
    expect(salesCorrectionBlock(sheet, changed, { record: false })).toBeNull();
    expect(salesCorrectionBlock(sheet, changed, { record: true })).toContain('دلیل');
    expect(salesCorrectionBlock(sheet, { ...changed, reason: 'agreed' }, { record: true })).toBeNull();
    expect([percentBlock(''), percentBlock('101'), percentBlock('0'), percentBlock('100')].map(b => b === null)).toEqual([false, false, true, true]);
    expect([factorBlock(''), factorBlock('0'), factorBlock('0.9')].map(b => b === null)).toEqual([false, false, true]);
  });
});

describe('a corrected invoice on its page and print', () => {
  const invoice = (more: Partial<InvoiceListDocument>) => ({
    id: 7, type: 'invoice', status: 'final', currency: 'IRR', ref_number: 'S-7', date: '2026-11-01', vatAmount: 100, vat_amount: 100,
    items: [{ id: 1, name: 'bead', quantity: 10, unit_price: 100, discount: 0, corrected: { unitPrice: 90, discount: 50, returnUnitPrice: 85 } }], ...more,
  }) as unknown as InvoiceListDocument;

  it('shows the lines at their price now, the price of the issue beside it, and the VAT of the new amount', () => {
    const shown = correctedInvoice(invoice({ payableAmount: 935, salesCorrection: { date: TODAY, vatAmount: -15 } }));
    expect(shown.items?.[0]).toMatchObject({ unit_price: 90, discount: 50, issued: { unit_price: 100, discount: 0 } });
    expect(shown).toMatchObject({ vatAmount: 85, vat_amount: 85, correctedAmount: 0 });
  });

  it('leaves what goods returned at the old price add beside the lines', () => {
    expect(correctedInvoice(invoice({ payableAmount: 965, salesCorrection: { date: TODAY, vatAmount: -15 } })).correctedAmount).toBe(30);
  });

  it('leaves any other invoice as it is', () => {
    const plain = invoice({ payableAmount: 1100 });
    expect(correctedInvoice(plain)).toBe(plain);
  });
});
