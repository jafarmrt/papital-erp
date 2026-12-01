// Site design piece 4 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §4.4): «پیدا نشد» offers a way on, a search of the
// products and the shop's categories, under the owner's words and the link home. Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3973;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;
const catalog = JSON.parse(readFileSync(path.join(import.meta.dirname, '../mock/sample/catalog.json'), 'utf8')) as { products: Array<{ category: string }> };
const categories = [...new Set(catalog.products.map(row => row.category))];

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY },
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

describe('the «پیدا نشد» page', () => {
  it('stays a 404 that is not indexed, and offers a search and the categories under the link home', async () => {
    for (const address of ['/no-such-page', '/p/no-such-product']) {
      const res = await handle(new Request(`http://localhost${address}`));
      expect(res.status, address).toBe(404);
      const html = await res.text();
      expect(html).toContain('<meta name="robots" content="noindex"/>');
      expect(html).toContain('بازگشت به صفحهٔ اصلی');
      const ways = html.slice(html.indexOf('data-not-found-ways'), html.indexOf('</section>', html.indexOf('data-not-found-ways')));
      expect(ways.length, address).toBeGreaterThan(30);
      // under the owner's words and the link home
      expect(html.indexOf('data-not-found-ways')).toBeGreaterThan(html.indexOf('بازگشت به صفحهٔ اصلی'));
      // the field takes no focus by itself: that would pull the page down past the words above it
      expect(ways).not.toMatch(/autofocus/i);
      // the same search as «جست‌وجو»: a GET form to the products, so it works without JavaScript
      const form = /<form [^>]*>/.exec(ways)?.[0] ?? '';
      expect(form).toContain('action="/products"');
      expect(form).toContain('method="get"');
      expect(form).toContain('role="search"');
      expect(form).toContain('aria-label="جست‌وجو در محصولات"');
      expect(ways).toMatch(/<input type="search" [^>]*name="q"/);
      // «همهٔ محصولات», then every category of the shop
      expect(ways).toMatch(/<a [^>]*href="\/products"[^>]*>همهٔ محصولات<\/a>/);
      for (const name of categories) expect(ways).toContain(`>${name}</a>`);
      expect(ways).toMatch(/class="inline-flex min-h-11 items-center rounded-control border border-border bg-card [^"]*hover:border-brand"/);
    }
  });
});
