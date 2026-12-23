import { describe, expect, it } from 'vitest';
import {
  backToIssued, changedLines, correctionInput, draftOfSheet, earliestCorrectionDay, mayBeDonated, overpaidAfter, recordBlock,
} from '../../lib/documents/priceCorrectionForm';
import type { PurchaseCorrectionSheet, PurchaseCorrectionSheetLine } from '../../lib/documents/purchaseCorrection';

const line = (documentItemId: number, more: Partial<PurchaseCorrectionSheetLine> = {}): PurchaseCorrectionSheetLine => ({
  documentItemId, itemId: documentItemId, itemCode: `I-${documentItemId}`, itemName: `item ${documentItemId}`, unit: 'عدد', quantity: 10,
  issuedUnitPrice: 1_000, issuedDiscount: 0, unitPrice: 1_000, discount: 0, donated: false, earliestDate: '2026-11-01', ...more,
});
const sheetOf = (...lines: PurchaseCorrectionSheetLine[]): PurchaseCorrectionSheet => ({
  isCount: false, documentId: 5, refNumber: 'R-5', date: '2026-11-01', partyName: 'supplier', currency: 'IRR', exchangeRate: 1, version: 4, lines, corrections: [],
});

describe('the form of a purchase price correction', () => {
  it('starts at the prices now and sends only the changed lines', () => {
    const sheet = sheetOf(line(1), line(2), line(3, { discount: 50 }));
    const draft = draftOfSheet(sheet, '2026-12-23');
    expect(changedLines(sheet, draft)).toEqual([]);
    draft.lines[0].unitPrice = 900;
    draft.lines[2].discount = 0;
    expect(correctionInput(sheet, { ...draft, reason: '  one zero too many ' })).toEqual({
      version: 4, date: '2026-12-23', reason: 'one zero too many',
      lines: [{ documentItemId: 1, unitPrice: 900, discount: 0, donated: false }, { documentItemId: 3, unitPrice: 1_000, discount: 0, donated: false }],
    });
  });

  it('offers the donated tick only to a line issued without a price, and sends it without one', () => {
    const [free, wholeDiscount, priced] = [line(1, { issuedUnitPrice: 0, unitPrice: 0 }), line(2, { issuedDiscount: 10_000, discount: 10_000 }), line(3)];
    expect([free, wholeDiscount, priced].map(mayBeDonated)).toEqual([true, true, false]);
    const sheet = sheetOf(free);
    const draft = draftOfSheet(sheet, '2026-12-23');
    draft.lines[0] = { ...draft.lines[0], unitPrice: 700, donated: true };
    expect(changedLines(sheet, draft)).toEqual([{ documentItemId: 1, unitPrice: 0, discount: 0, donated: true }]);
  });

  it('names the first day all changed goods allow', () => {
    const sheet = sheetOf(line(1, { earliestDate: '2026-11-20' }), line(2, { earliestDate: '2026-12-02' }), line(3, { earliestDate: '2026-12-20' }));
    const draft = draftOfSheet(sheet, '2026-12-23');
    expect(earliestCorrectionDay(sheet, changedLines(sheet, draft))).toBeNull();
    draft.lines[0].unitPrice = 5;
    draft.lines[1].unitPrice = 5;
    expect(earliestCorrectionDay(sheet, changedLines(sheet, draft))).toBe('2026-12-02');
  });

  it('puts the lines back to the prices of the document', () => {
    const sheet = sheetOf(line(1, { unitPrice: 800, discount: 20 }));
    const draft = backToIssued(sheet, { ...draftOfSheet(sheet, '2026-12-23'), reason: 'it was right' });
    expect(correctionInput(sheet, draft)).toMatchObject({ reason: 'it was right', lines: [{ documentItemId: 1, unitPrice: 1_000, discount: 0 }] });
  });

  it('asks for a change, a day and a reason before the record', () => {
    const sheet = sheetOf(line(1));
    const draft = draftOfSheet(sheet, '2026-12-23');
    expect(recordBlock(draft, [])).toContain('هیچ قیمتی');
    draft.lines[0].unitPrice = 5;
    const changed = changedLines(sheet, draft);
    expect(recordBlock({ ...draft, date: '' }, changed)).toContain('تاریخ');
    expect(recordBlock({ ...draft, reason: ' ab ' }, changed)).toContain('دلیل');
    expect(recordBlock({ ...draft, reason: 'typing slip' }, changed)).toBeNull();
  });

  it('tells how much was paid beyond the corrected amount', () => {
    expect(overpaidAfter({ payableAmount: 1_000, paidAmount: 900 }, -300)).toBe(200);
    expect(overpaidAfter({ payableAmount: 1_000, paidAmount: 900 }, -100)).toBe(0);
    expect(overpaidAfter({ payableAmount: 1_000, paidAmount: 1_000 }, 50)).toBe(0);
    expect(overpaidAfter({}, 0)).toBe(0);
  });
});
