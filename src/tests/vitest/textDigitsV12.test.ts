import { describe, expect, it } from 'vitest';
import { repositoryTextDigitGaps, textDigitGapsOfSource } from '../../../scripts/text-digits';
import { returnInvoiceLookupUrl } from '../../lib/documents/returnInvoiceLookup';
import { parseWorkQuantity } from '../../lib/piecework/workQuantity';

const gaps = (source: string) => textDigitGapsOfSource(source, 'a.tsx').length;

describe('v12 evaluation: Persian text writes Persian digits', () => {
  it('a Latin digit typed into a Persian text is found; a Latin name keeps its digits', () => {
    expect(gaps("const a = 'مثال: 1001';")).toBe(1);
    expect(gaps('const a = `حساب «سرمایه» (4001) ${x}`;')).toBe(1);
    expect(gaps('const a = <p>تا 3 روز</p>;')).toBe(1);
    expect(gaps("const a = 'مثال: ۱۰۰۱';")).toBe(0);
    expect(gaps("const a = 'فیلم MP4 یا نسخه v7.0.31 یا کد PW-001';")).toBe(0);
    expect(gaps("const a = '1001';")).toBe(0);
  });

  it('no text of the app has one', () => {
    expect(repositoryTextDigitGaps()).toEqual([]);
  });

  it('a number typed in Persian digits, as the examples show it, is read as the same number', () => {
    expect(returnInvoiceLookupUrl(' ۱۰۰۵ ', 1405)).toBe('/documents/by-ref/1005?type=invoice&fiscalYear=1405');
    expect(parseWorkQuantity('۲۸:۳۰')).toEqual({ ok: true, value: 28.5 });
    expect(parseWorkQuantity('۲۸٫۵')).toEqual({ ok: true, value: 28.5 });
  });
});
