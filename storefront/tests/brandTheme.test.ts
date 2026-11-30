// Brand redesign, piece C: the site's theme is the brand book's palette, type and shapes. These read the stylesheet and
// the theme constant themselves, so a later change that drifts from the brand book (or loses contrast) fails here.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { PWA_THEME } from '../app/lib/brand';
import { contrast } from './contrast';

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
      ['primary-foreground', 'primary'], ['brand-foreground', 'brand'], ['brand', 'background'], ['brand', 'card'], ['brand', 'muted'], ['tile', 'primary'],
      ['success', 'background'], ['success', 'muted'], ['success', 'card'], ['destructive', 'background'], ['destructive', 'muted'], ['destructive', 'card'],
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

const PORT = 3951;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1' },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `http://127.0.0.1:${PORT}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler(build, 'production');
});

afterAll(() => {
  mock?.kill();
});

const PAGES = ['/', '/products', '/p/tile-necklace-sample', '/search', '/cart', '/categories', '/account/sign-in', '/account/sign-up', '/orders/track', '/wholesale', '/corporate-gift', '/nowhere'];
const drawn = async (address: string) => {
  const html = await (await handle(new Request(`http://localhost${address}`))).text();
  return html.slice(0, html.indexOf('window.__reactRouterContext'));
};
const SIZE = /(?:^|\s)text-(xs|sm|base|lg|xl|[2-9]xl|\[[^\]]+\])(?=\s|$)/;

describe('the pages as drawn', () => {
  it('give every field an edge of 3:1 or more (the secondary ink, not the hairline colour)', async () => {
    for (const address of PAGES) {
      for (const field of (await drawn(address)).matchAll(/<(input|select|textarea)\b[^>]*>/g)) {
        if (/type="(hidden|checkbox|radio|submit)"/.test(field[0])) continue;
        expect(field[0], `${address}: ${field[0].slice(0, 120)}`).not.toMatch(/class="[^"]*\bborder-border\b/);
      }
    }
  });

  it('never set a title in Doran under 20px: every h1 and h2 has a size, and only an h2 may be smaller (it stays in Vazirmatn)', async () => {
    for (const address of PAGES) {
      for (const title of (await drawn(address)).matchAll(/<(h1|h2)\b[^>]*>/g)) {
        const classes = /class="([^"]*)"/.exec(title[0])?.[1] ?? '';
        if (/\bsr-only\b/.test(classes)) continue;
        const size = SIZE.exec(classes)?.[1] ?? '';
        const small = ['xs', 'sm', 'base', 'lg'].includes(size) || size.startsWith('[');
        expect(size, `${address}: ${title[0]}`).not.toBe('');
        if (small) expect(title[1] === 'h2' && ['sm', 'base', 'lg'].includes(size), `${address}: ${title[0]}`).toBe(true);
      }
    }
  });
});
