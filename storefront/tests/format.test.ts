import { describe, expect, it } from 'vitest';
import { faDateTime, faDigits, formatPrice, instantMs, tomanDigits, priceUnit } from '../app/lib/format';
import { whatsappLink } from '../app/lib/whatsapp';
import { parsePage, parseSort } from '../app/lib/catalog';

describe('storefront price display', () => {
  it('shows a rial price in toman with Persian digits and the Persian thousands separator', () => {
    expect(formatPrice('14500000')).toBe('۱٬۴۵۰٬۰۰۰ تومان');
    expect(tomanDigits('14500000')).toBe('۱٬۴۵۰٬۰۰۰');
    expect(priceUnit('14500000')).toBe('تومان');
  });

  it('keeps a price that is not whole toman in rial, and never rounds a large amount through a JS number', () => {
    expect(formatPrice('14500005')).toBe('۱۴٬۵۰۰٬۰۰۵ ریال');
    expect(formatPrice('90071992547409930')).toBe('۹٬۰۰۷٬۱۹۹٬۲۵۴٬۷۴۰٬۹۹۳ تومان');
  });

  it('shows nothing for a value that is not a rial amount', () => {
    expect(formatPrice('')).toBe('');
    expect(formatPrice('12.5')).toBe('');
  });

  it('turns every Latin digit Persian', () => {
    expect(faDigits('30 × 20')).toBe('۳۰ × ۲۰');
  });
});

describe('storefront moments from the ERP (site review fix 1a)', () => {
  // an order placed 10:44 in Tehran is 07:14 UTC; the ERP up to v12.6.0 sent it without a zone
  const tehran = faDateTime('2026-12-12T07:14:16.920Z');

  it('reads a server time without a zone as UTC, whatever the clock of the process', () => {
    expect(tehran).toContain('۱۰:۴۴');
    const zone = process.env.TZ;
    try {
      // Node reads TZ again when it changes: a browser in Iran, a site server on UTC and one in Berlin
      for (const tz of ['Asia/Tehran', 'UTC', 'Europe/Berlin']) {
        process.env.TZ = tz;
        // the clock really moved (a worker thread would ignore TZ and let this test pass with the bug)
        if (tz === 'Asia/Tehran') expect(new Date(Date.UTC(2026, 11, 12)).getTimezoneOffset()).toBe(-210);
        expect(faDateTime('2026-12-12 07:14:16.920048')).toBe(tehran);
        expect(faDateTime('2026-12-12T07:14:16.920048')).toBe(tehran);
        expect(instantMs('2026-12-12 07:14:16.920048')).toBe(Date.UTC(2026, 11, 12, 7, 14, 16, 920));
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('keeps a time that names its zone, and shows nothing for an empty or unknown value', () => {
    expect(faDateTime('2026-12-12T10:44:16+03:30')).toBe(tehran);
    expect(faDateTime('')).toBe('');
    expect(faDateTime(null)).toBe('');
    expect(faDateTime('not a time')).toBe('');
  });
});

describe('storefront links and query values', () => {
  it('builds a wa.me link from the stored number and keeps the text encoded', () => {
    expect(whatsappLink('989121234567', 'سلام')).toBe(`https://wa.me/989121234567?text=${encodeURIComponent('سلام')}`);
  });

  it('falls back to the first page and the default order for anything unexpected', () => {
    expect(parsePage('3')).toBe(3);
    expect(parsePage('-1')).toBe(1);
    expect(parsePage('abc')).toBe(1);
    expect(parseSort('price_asc')).toBe('price_asc');
    expect(parseSort('cost')).toBe('default');
  });
});
