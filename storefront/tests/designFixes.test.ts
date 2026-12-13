// Site design piece 2 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §4.2): three small fixes. The footer draws no empty
// «کالکشن‌ها» column, the sign-in page shows the password form itself when it is the only way in, and an out-of-stock
// card keeps its photo at full strength (its «ناموجود» label says enough). Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, createRequestHandler, createRoutesStub, type ServerBuild } from 'react-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { StorefrontProductCard } from '@erp/storefront/storefrontContracts';
import type { RootData } from '../app/root';
import { SiteFooter } from '../app/components/SiteFooter';
import { ProductCard } from '../app/components/ProductCard';

const PORT = 3972;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  // both codes off: the SMS sign-in is turned off here, the email codes are off unless asked for
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_SMS_LOGIN: '0', MOCK_EMAIL_LOGIN: '0', MOCK_ORDERING: '1' },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `http://127.0.0.1:${PORT}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  process.env.STOREFRONT_SITE_URL = 'https://shop.example';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler(build, 'production');
});

afterAll(() => {
  mock?.kill();
});

const inRouter = (element: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
// the footer's grid comes after the tile band at its top (brand book 3.3)
const footerGrid = (html: string) => /<footer[^>]*>(?:<div aria-hidden="true"[^>]*><\/div>)?<div class="([^"]*)"/.exec(html)?.[1].split(' ') ?? [];
// the root data the footer reads, with no footer menu
const rootData = (collections: Array<{ name: string; count: number }>) => ({
  menus: { header: null, drawer: null, footer: null, bottom: null }, logoUrl: null, whatsapp: '', pwa: false,
  categories: [{ name: 'گوشواره', count: 2 }], collections, shippingTitles: [], freeShippingThreshold: null,
  seo: { alternateSiteUrl: '' },
}) as unknown as RootData;

describe('site design piece 2: three small fixes', () => {
  it('draws no «کالکشن‌ها» column in the footer while the site has no collection and no footer menu, one column fewer', () => {
    for (const data of [undefined, rootData([])]) {
      const html = inRouter(createElement(SiteFooter, { data }));
      expect(html).not.toContain('aria-label="کالکشن‌ها"');
      expect(footerGrid(html)).toContain('lg:grid-cols-4');
      // the shop column is still there
      expect(html).toContain('aria-label="دسته‌ها"');
    }
  });

  it('keeps the «کالکشن‌ها» column, five columns wide, while the site has collections', () => {
    const html = inRouter(createElement(SiteFooter, { data: rootData([{ name: 'ایرانشهر', count: 41 }]) }));
    expect(html).toMatch(/<nav aria-label="کالکشن‌ها"><p class="font-bold">کالکشن‌ها<\/p>/);
    expect(html).toContain('ایرانشهر');
    expect(footerGrid(html)).toContain('lg:grid-cols-5');
  });

  it('shows the password form itself, with no line to open, when no code can be sent', async () => {
    const res = await handle(new Request('http://localhost/account/sign-in'));
    expect(res.status).toBe(200);
    const page = await res.text();
    // the page's own part: the header has a search panel of its own that opens
    const html = page.slice(page.indexOf('<main'), page.indexOf('</main>'));
    expect(html).toContain('ورود به حساب');
    expect(html).not.toMatch(/<details/);
    expect(html).not.toMatch(/<summary/);
    expect(html).not.toContain('فرستادن کد ورود');
    expect(html).toMatch(/<div class="rounded-surface border border-border bg-card p-4" data-password-sign-in="true"><form [^>]*method="post"/);
    expect(html).toMatch(/name="password"/);
    expect(html).toContain('ورود با رمز');
  });

  it('keeps an out-of-stock card\'s photo at full strength, with its «ناموجود» label', () => {
    const card = {
      slug: 'out-sample', sku: 'OUT-1', name: 'گوشوارهٔ نمونه', category: 'گوشواره', collections: [], retailPrice: '8900000',
      compareAtPrice: null, discountPercent: null, saleEndsOn: null, stock: { status: 'out', quantity: null },
      cover: { sha256: 'a'.repeat(64), width: 1080, height: 1350, alt: 'گوشواره', isCover: true },
    } as unknown as StorefrontProductCard;
    // v12 phase 12c: a card carries the heart of «علاقه‌مندی‌ها», which reads the page's data: drawn in a data router (with
    // no root data, so no heart)
    const Stub = createRoutesStub([{ path: '/', Component: () => createElement(ProductCard, { product: card }) }]);
    const html = renderToStaticMarkup(createElement(Stub, { initialEntries: ['/'] }));
    expect(html).toMatch(/<img /);
    expect(html).not.toContain('opacity-50');
    expect(html).toMatch(/<span class="inline-flex items-center rounded-control border [^"]*">ناموجود<\/span>/);
  });
});
