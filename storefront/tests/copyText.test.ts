import { describe, expect, it } from 'vitest';
import { amountToCopy, amountUnit, cardToCopy, ibanToCopy } from '../app/lib/copyText';

describe('site review fix 3c: what «کپی» puts on the clipboard', () => {
  it('copies a card number as its sixteen Latin digits', () => {
    expect(cardToCopy('6037 9911 2233 4455')).toBe('6037991122334455');
    expect(cardToCopy('۶۰۳۷-۹۹۱۱-۲۲۳۳-۴۴۵۵')).toBe('6037991122334455');
  });

  it('copies a Sheba number with IR and no space', () => {
    expect(ibanToCopy('IR06 0170 0000 0012 3456 7890 01')).toBe('IR060170000000123456789001');
    expect(ibanToCopy('ir۰۶۰۱۷۰۰۰۰۰۰۰۱۲۳۴۵۶۷۸۹۰۰۱')).toBe('IR060170000000123456789001');
    expect(ibanToCopy('060170000000123456789001')).toBe('IR060170000000123456789001');
  });

  it('copies an amount in the unit the page writes, with no separator', () => {
    expect(amountToCopy('14500000')).toBe('1450000');
    expect(amountToCopy('14500005')).toBe('14500005');
    expect(amountToCopy('')).toBe('');
    expect(amountToCopy('12a')).toBe('');
    // and the button names that unit
    expect(amountUnit('14500000')).toBe('تومان');
    expect(amountUnit('14500005')).toBe('ریال');
  });
});
