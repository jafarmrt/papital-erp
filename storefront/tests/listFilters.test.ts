// v12 phase 12a (start plan V12_SITE_NEXT_START_PLAN.md §9.2): the filters of the product lists and a category's own
// address, as a browser gets them from the server without JavaScript, from the mock Storefront API with the sample.
// Run `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { legacyPathKey } from '@erp/storefront/storefrontSeoRules';
import { parseFilters, tomanBound } from '../app/lib/catalog';

const PORT = 3967;
const RENAMED = 'گوشواره نام پیشین';
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: {
      ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY,
      // v12 (package 6): the row the ERP keeps when a category is renamed
      MOCK_REDIRECTS: JSON.stringify([{ from: legacyPathKey(`/categories/${encodeURIComponent(RENAMED)}`), kind: 'category', target: 'گوشواره' }]),
    },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `http://127.0.0.1:${PORT}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  process.env.STOREFRONT_SITE_URL = 'https://shop.example';
  process.env.STOREFRONT_TRUST_PROXY = '1';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler(build, 'production');
});

afterAll(() => {
  mock?.kill();
  delete process.env.STOREFRONT_TRUST_PROXY;
});

let visitorNumber = 0;
const page = async (pathname: string) => {
  // each read its own visitor, so the per-visitor limit of a test never meets another's
  visitorNumber += 1;
  const res = await handle(new Request(`http://localhost${pathname}`, { headers: { 'X-Real-IP': `198.51.100.${visitorNumber % 250}` } }));
  return { status: res.status, location: res.headers.get('location'), html: res.status === 200 ? await res.text() : '' };
};
const asked = async () => (await fetch(`http://127.0.0.1:${PORT}/__mock/catalog-asked`)).json() as Promise<{ query: string; visitor: string }>;
const slugsOf = (html: string) => [...html.matchAll(/<article[^]*?href="\/p\/([^"]+)"/g)].map(m => m[1]);
const earrings = encodeURIComponent('گوشواره');

describe('the filters in the address', () => {
  it('read a typed toman bound in any digits and with separators, and nothing else', () => {
    expect(tomanBound('۹۰۰٬۰۰۰')).toBe('900000');
    expect(tomanBound('٩٠٠,٠٠٠')).toBe('900000');
    expect(tomanBound(' 0012 ')).toBe('12');
    for (const bad of ['', '0', '-5', '1.5', 'abc', '1e6', '12345678901234']) expect(tomanBound(bad), bad).toBe('');
    expect(parseFilters(new URLSearchParams('min=900000&max=۲٬۰۰۰٬۰۰۰&stock=1&sale=yes&color=آبی'))).toEqual({
      min: '900000', max: '2000000', stock: true, sale: false, color: 'آبی', material: '',
    });
  });
});

describe('a category at its own address', () => {
  it('sends the old address there for good, with the rest of its query', async () => {
    const old = await page(`/products?category=${earrings}&sort=price_asc&stock=1`);
    expect(old.status).toBe(301);
    expect(old.location).toBe(`/categories/${earrings}?sort=price_asc&stock=1`);
  });

  it('lists the category and names it in the trail and the header', async () => {
    const { status, html } = await page(`/categories/${earrings}`);
    expect(status).toBe(200);
    expect(slugsOf(html)).toEqual(['tile-earrings-sample']);
    expect(html).toContain('<link rel="canonical" href="https://shop.example/categories/%DA%AF%D9%88%D8%B4%D9%88%D8%A7%D8%B1%D9%87"/>');
    expect(html).not.toContain('name="robots"');
  });

  it('points a request in other letters to the one address of the category', async () => {
    // red before: the page echoed its request, so lower-case %xx and a trailing slash were indexable pages of their own
    for (const asked of [`/categories/${earrings.toLowerCase()}`, `/categories/${earrings}/`]) {
      const { status, html } = await page(asked);
      expect(status, asked).toBe(200);
      expect(html, asked).toContain(`<link rel="canonical" href="https://shop.example/categories/${earrings}"/>`);
    }
  });

  it('sends the old address of a renamed category to the new one, and keeps the 404 for a name no one kept', async () => {
    const res = await handle(new Request(`http://localhost/categories/${encodeURIComponent(RENAMED)}?utm_source=instagram`));
    expect(res.status).toBe(301);
    expect(res.headers.get('Location')).toBe(`/categories/${earrings}?utm_source=instagram`);
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
    expect((await page(`/categories/${encodeURIComponent('دسته‌ای که نبوده')}`)).status).toBe(404);
  });

  it('marks «دسته‌ها» of the phone\'s bottom bar as the place', async () => {
    const { html } = await page(`/categories/${earrings}`);
    const bar = /<nav[^>]*data-bottom-nav[^>]*>[^]*?<\/nav>/.exec(html)?.[0] ?? '';
    expect(bar).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/categories"|<a[^>]*href="\/categories"[^>]*aria-current="page"/);
  });
});

describe('the filters of a list', () => {
  it('send the price as rials, name the visitor, and narrow the list', async () => {
    // the sample: necklace 1,450,000, earrings 890,000 (low stock), gift set 2,350,000 (out of stock) tomans
    const { html } = await page('/products?min=۸۰۰٬۰۰۰&max=1500000');
    expect(slugsOf(html).sort()).toEqual(['tile-earrings-sample', 'tile-necklace-sample']);
    const read = await asked();
    expect(new URLSearchParams(read.query).get('min_price')).toBe('8000000');
    expect(new URLSearchParams(read.query).get('max_price')).toBe('15000000');
    expect(new URLSearchParams(read.query).get('facets')).toBe('1');
    // red before: only a search named the visitor, so one script with fresh price ranges filled the shared limit
    expect(read.visitor).toMatch(/^198\.51\.100\./);
  });

  it('keep only the products in stock, and a plain list names no visitor', async () => {
    const { html } = await page('/products?stock=1');
    expect(slugsOf(html).sort()).toEqual(['tile-earrings-sample', 'tile-necklace-sample']);
    await page('/products');
    expect((await asked()).visitor).toBe('');
  });

  it('show each filter on with a link that takes it off, keep them in the order\'s form and the pages, and keep the list out of search engines', async () => {
    const { html } = await page('/products?stock=1&min=800000&sort=price_desc');
    const on = /<ul[^>]*aria-label="فیلترهای روشن"[^>]*>([^]*?)<\/ul>/.exec(html)?.[1] ?? '';
    expect(on).toContain('فقط موجودها');
    expect(on).toContain('از ۸۰۰٬۰۰۰ تومان');
    expect(on).toContain('href="/products?min=800000&amp;sort=price_desc"');
    expect(on).toContain('href="/products?sort=price_desc"');
    // the order's form carries the filters, the filters' form carries the order
    const sortForm = /<form[^>]*>(?:(?!<\/form>)[^])*?id="sort"[^]*?<\/form>/.exec(html)?.[0] ?? '';
    expect(sortForm).toContain('name="stock" value="1"');
    expect(sortForm).toContain('name="min" value="800000"');
    const filterForm = /<form[^>]*id="filter-form"[^>]*>[^]*?<\/form>/.exec(html)?.[0] ?? '';
    expect(filterForm).toContain('name="sort" value="price_desc"');
    expect(filterForm).toMatch(/<input type="checkbox"[^>]*name="stock" checked="" value="1"/);
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(html).toContain('<link rel="canonical" href="https://shop.example/products"/>');
  });

  it('count each choice, and leave out a colour or material group that cannot narrow the list', async () => {
    const { html } = await page('/products');
    const form = /<form[^>]*id="filter-form"[^>]*>[^]*?<\/form>/.exec(html)?.[0] ?? '';
    // two of three in stock; the sample has one colour and one material, so neither group is drawn
    expect(form).toMatch(/فقط کالاهای موجود<\/span><span class="text-muted-foreground">۲<\/span>/);
    expect(form).not.toContain('name="color"');
    expect(form).not.toContain('name="material"');
    // no product is on sale in the sample, so «فقط حراجی‌ها» is not offered
    expect(form).not.toContain('name="sale"');
    expect(form).toContain('placeholder="از ۸۹۰٬۰۰۰"');
    expect(form).toContain('placeholder="تا ۲٬۳۵۰٬۰۰۰"');
  });

  it('say so when the filters empty a list, with a link that takes them all off', async () => {
    const { status, html } = await page(`/categories/${earrings}?min=2000000`);
    expect(status).toBe(200);
    expect(html).toContain('با این فیلترها محصولی پیدا نشد.');
    expect(html).toContain(`href="/categories/${earrings}"`);
  });

  it('refuse nothing a buyer may type: a malformed bound is no bound', async () => {
    const { status, html } = await page('/products?min=abc&max=-1&stock=yes');
    expect(status).toBe(200);
    expect(slugsOf(html)).toHaveLength(3);
  });
});
