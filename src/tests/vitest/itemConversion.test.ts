import { describe, expect, it } from 'vitest';
import { documentParts, sharesByQuantity, splitConversionCost, valuedLines } from '../../lib/documents/itemConversion';
import {
  conversionBlock, conversionBody, emptyConversion, shortOf, shownShare, withLines, withOwnShares, type ConversionDraft, type ConversionLineDraft,
} from '../../lib/documents/itemConversionForm';
import { fin } from '../../lib/financialDecimal';
import { documentAmountOf, resolveInvoiceRowFigures } from '../../lib/invoices/invoiceListDocuments';
import { printTotalsOf } from '../../lib/invoices/invoicePrintTotals';

// v12: the shared rules of a conversion of goods («تبدیل کالا»): how the cost is split and what the window still asks for
const line = (key: number, id: number, quantity: string, more: Partial<ConversionLineDraft> = {}): ConversionLineDraft => ({
  key, goods: { id, name: `کالای ${id}`, code: `C-${id}`, unit: 'عدد', stocks: { main: 10 } }, quantity, location: 'main', share: '', ...more,
});
const draft = (more: Partial<ConversionDraft> = {}): ConversionDraft => ({
  ...emptyConversion('2026-11-01'), consumed: [line(1, 1, '5')], made: [line(2, 2, '10')], ...more,
});

describe('the cost of a conversion', () => {
  it('is split by weight and never loses or adds a rial', () => {
    const parts = splitConversionCost(fin(1000), [fin(1), fin(1), fin(1)]).map(String);
    expect(parts).toEqual(['333.3333', '333.3333', '333.3334']);
    expect(splitConversionCost(fin(1000), [fin(75), fin(25)]).map(String)).toEqual(['750', '250']);
  });

  it('shows shares that add up to 100, and none while a quantity is missing', () => {
    expect(sharesByQuantity(['1', '1', '1'])).toEqual(['33.3333', '33.3333', '33.3334']);
    expect(sharesByQuantity(['3', '6'])).toEqual(['33.3333', '66.6667']);
    expect(sharesByQuantity(['', ''])).toEqual(['', '']);
  });

  it('a document is worth its made goods only, and is shown in two parts', () => {
    const items = [{ quantity: 5, unit_price: 200, conversionSide: 'out' as const }, { quantity: 10, unit_price: 100, conversionSide: 'in' as const }];
    expect(valuedLines(items)).toHaveLength(1);
    expect(documentParts(items).map(p => [p.title, p.lines.length])).toEqual([['کالاهای مصرف‌شده', 1], ['کالاهای ساخته‌شده', 1]]);
    expect(documentParts([{ quantity: 1 }] as never[]).map(p => p.title)).toEqual([null]);
    const doc = { id: 1, type: 'conversion', status: 'final', items };
    expect(documentAmountOf(doc)).toBe(1000);
    expect(printTotalsOf(doc)).toMatchObject({ gross: 1000, payable: 1000, quantity: 10 });
    expect(resolveInvoiceRowFigures(doc)).toMatchObject({ badgeKind: 'conversion', totalQty: 10, totalDocAmount: 1000, isCommercial: false });
  });
});

describe('the window of a conversion', () => {
  it('names the first thing that is still wrong', () => {
    expect(conversionBlock(draft())).toBeNull();
    expect(conversionBlock(draft({ date: '' }))).toContain('تاریخ');
    expect(conversionBlock(emptyConversion('2026-11-01'))).toContain('کالاهای مصرف‌شده');
    expect(conversionBlock(draft({ made: [line(2, 2, '')] }))).toContain('تعداد «کالای 2»');
    expect(conversionBlock(draft({ made: [line(2, 2, '1', { goods: null })] }))).toContain('کالا ندارد');
    expect(conversionBlock(draft({ made: [line(2, 1, '1')] }))).toContain('هر دو بخش');
    // an untouched extra row is left out
    expect(conversionBlock(draft({ made: [line(2, 2, '1'), line(3, 3, '', { goods: null })] }))).toBeNull();
  });

  it('counts two lines of the same goods and warehouse together against the stock', () => {
    const two = draft({ consumed: [line(1, 1, '6'), line(3, 1, '6')] });
    expect(shortOf(two, two.consumed[0])).toBe(2);
    expect(conversionBlock(two)).toContain('۲ عدد کم است');
    expect(shortOf(two, line(4, 1, '1', { location: 'other' }))).toBe(0);
  });

  it('starts the user\'s own shares from the quantities, wants 100 of them and sends them only then', () => {
    const made = [line(2, 2, '3'), line(3, 3, '6')];
    const start = draft({ made });
    expect(shownShare(start, made[1])).toBe('۶۶٫۶۷');
    const own = withOwnShares(start, true);
    expect(own.made.map(l => l.share)).toEqual(['33.3333', '66.6667']);
    expect(conversionBlock(own)).toBeNull();
    const off = { ...own, made: own.made.map((l, i) => ({ ...l, share: i ? '60' : '30' })) };
    expect(conversionBlock(off)).toContain('۹۰ درصد');
    expect(conversionBody(own, 'auto')).toMatchObject({ refNumber: 'auto', consumed: [{ itemId: 1, quantity: '5', location: 'main' }], made: [{ share: '33.3333' }, { share: '66.6667' }] });
    expect(conversionBody(start, 'auto').made[0]).not.toHaveProperty('share');
    // an untouched row takes no share, so the others still add up to 100
    const three = withOwnShares(draft({ made: [line(2, 2, '1'), line(3, 3, '1'), line(4, 4, '1'), { ...line(5, 0, ''), goods: null }] }), true);
    expect(three.made.map(l => l.share)).toEqual(['33.3333', '33.3333', '33.3334', '']);
    expect(conversionBlock(three)).toBeNull();
    // one made good left: nothing to share
    expect(withLines(own, 'in', [own.made[0]]).ownShares).toBe(false);
  });
});
