// Brand redesign, piece C: the site's theme is the brand book's palette, type and shapes. These read the stylesheet and
// the theme constant themselves, so a later change that drifts from the brand book (or loses contrast) fails here.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PWA_THEME } from '../app/lib/brand';

const css = await readFile(path.join(import.meta.dirname, '../app/app.css'), 'utf8');
const BRAND = { navy: '#162644', mist: '#e9f1fe', 'mid-blue': '#3c5582', page: '#f8fbff', 'ink-soft': '#4a5a78', line: '#c9d8f5', 'ink-on-navy': '#a9bde0' };
const token = (name: string) => new RegExp(`\\n  --${name}: ([^;]+);`).exec(css)?.[1] ?? '';
const resolve = (value: string): string => {
  const named = /^var\(--papital-([a-z-]+)\)$/.exec(value);
  return named ? (BRAND as Record<string, string>)[named[1]] ?? '' : value;
};

describe('the brand book palette', () => {
  it('names the seven screen colours of the brand book, and never the bronze foil', async () => {
    for (const [name, hex] of Object.entries(BRAND)) expect(token(`papital-${name}`), name).toBe(hex);
    const sources = ['../app/app.css', '../app/root.tsx', '../app/lib/brand.ts', '../app/routes/serviceWorker.ts'];
    for (const file of sources) expect(await readFile(path.join(import.meta.dirname, file), 'utf8'), file).not.toMatch(/a88a5a/i);
  });

  it('maps the theme onto it: navy ink and buttons on the near-white page, white photo frames, mist surfaces', () => {
    expect(resolve(token('background'))).toBe(BRAND.page);
    expect(resolve(token('foreground'))).toBe(BRAND.navy);
    expect(resolve(token('primary'))).toBe(BRAND.navy);
    expect(token('card')).toBe('#ffffff');
    expect(resolve(token('muted'))).toBe(BRAND.mist);
    expect(resolve(token('brand'))).toBe(BRAND['mid-blue']);
    expect(resolve(token('border'))).toBe(BRAND.line);
  });

  it('keeps every text pair of the theme at 4.5:1 or more', () => {
    const pairs: [string, string][] = [
      ['foreground', 'background'], ['foreground', 'muted'], ['muted-foreground', 'background'], ['muted-foreground', 'muted'],
      ['primary-foreground', 'primary'], ['brand-foreground', 'brand'], ['brand', 'background'], ['brand', 'card'], ['tile', 'primary'],
    ];
    for (const [text, ground] of pairs) {
      expect(contrast(resolve(token(text)), resolve(token(ground))), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('gives the browser bar and the installed app the page colour', () => {
    expect(PWA_THEME).toEqual({ background: BRAND.page, theme: BRAND.page });
  });
});

describe('the brand book type and shapes', () => {
  it('sets h1 and h2 in Doran with Vazirmatn behind it, and a small h2 in Vazirmatn', () => {
    expect(css).toMatch(/--font-heading: 'Doran', 'Vazirmatn'/);
    expect(css).toMatch(/h1, h2 \{ font-family: var\(--font-heading\); \}/);
    expect(css).toMatch(/h2:where\(\.text-base, \.text-lg, \.text-sm\) \{ font-family: var\(--font-sans\); \}/);
  });

  it('draws a title rule as one diamond, never a row, and keeps the corners barely rounded', () => {
    const rule = /@utility tile-rule \{([^]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain("M4 0 8 4 4 8 0 4Z");
    expect(rule).toMatch(/mask-repeat: no-repeat/);
    expect(token('radius-control')).toBe('0.25rem');
    expect(token('radius-surface')).toBe('0.375rem');
  });
});

/** WCAG 2 contrast of two `#rrggbb` colours */
function contrast(a: string, b: string): number {
  const lum = (color: string) => {
    const [r, g, bl] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
