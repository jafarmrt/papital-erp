import { describe, expect, it } from 'vitest';
import { fieldNameGapsOfSource, repositoryFieldNameGaps } from '../../../scripts/field-names';

const gaps = (jsx: string) => fieldNameGapsOfSource(`export const A = () => <div>${jsx}</div>;`, 'A.tsx').map(g => g.field);

describe('v12 evaluation: every field has a name a screen reader can say', () => {
  it('a list, a date, a tick and an amount without a name are found', () => {
    expect(gaps('<select value={x}><option /></select>')).toEqual(['select']);
    expect(gaps('<input type="checkbox" checked />')).toEqual(['input']);
    expect(gaps('<JalaliDateInput value={d} onChange={f} />')).toEqual(['JalaliDateInput']);
    expect(gaps('<DecimalInput value={d} />')).toEqual(['DecimalInput']);
    expect(gaps('<select aria-label=""><option /></select>')).toEqual(['select']);
  });

  it('a label around it, a linked label, aria-label and the placeholder of a text field name it', () => {
    expect(gaps('<select aria-label="ارز"><option /></select>')).toEqual([]);
    expect(gaps('<label>فعال <input type="checkbox" /></label>')).toEqual([]);
    expect(gaps('<label htmlFor="a">تاریخ</label><JalaliDateInput id="a" value={d} />')).toEqual([]);
    expect(gaps('<input placeholder="مبلغ" />')).toEqual([]);
    expect(gaps('<input type="date" placeholder="تاریخ" />')).toEqual(['input']);
  });

  it('a button of an icon alone needs a name, one with words does not', () => {
    expect(gaps('<button onClick={f}><X size={16} /></button>')).toEqual(['button']);
    expect(gaps('<button onClick={f}>×</button><button className="swatch" />')).toEqual(['button', 'button']);
    expect(gaps('<button onClick={f}>{open ? <Up /> : <Down />}</button>')).toEqual(['button']);
    expect(gaps('<button aria-label="بستن"><X /></button><button title="چاپ"><P /></button>')).toEqual([]);
    expect(gaps('<button><P /> چاپ</button><button><b>{label}</b></button>')).toEqual([]);
  });

  it('no field of the pages and components is without a name', () => {
    expect(repositoryFieldNameGaps()).toEqual([]);
  });
});
