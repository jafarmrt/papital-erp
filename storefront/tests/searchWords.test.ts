// v12 (full review fixes, package 6): a search that no product answers whole shows the nearest products and the categories
// instead of a dead end, as a browser gets it from the server, from the mock Storefront API with the sample. The rule of the
// search itself is the ERP's (`src/lib/storefront/storefrontSearch.ts`). Run `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3994;
const KEY = 'test-key-not-a-secret';
const NEAREST = 'نزدیک‌ترین محصول‌ها به این جست‌وجو';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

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

afterAll(() => { mock?.kill(); });

const search = async (q: string, more = '') => {
  const res = await handle(new Request(`http://localhost/products?q=${encodeURIComponent(q)}${more}`));
  expect(res.status).toBe(200);
  return res.text();
};
const slugsOf = (html: string) => [...html.matchAll(/<article[^]*?href="\/p\/([^"]+)"/g)].map(m => m[1]);

describe('a search on the site', () => {
  it('shows the products of all its words and nothing more', async () => {
    const html = await search('نمونه گردنبند');
    expect(slugsOf(html)).toEqual(['tile-necklace-sample']);
    expect(html).not.toContain(NEAREST);
  });

  it('shows the nearest products and the categories when no product holds every word', async () => {
    const html = await search('گردنبند یاقوت');
    expect(html).toContain('برای «گردنبند یاقوت» محصولی پیدا نشد.');
    expect(html).toContain('یا از دسته‌ها ببینید');
    expect(html).toContain(NEAREST);
    expect(slugsOf(html)).toEqual(['tile-necklace-sample']);
    // a page of search results stays out of search engines
    expect(html).toContain('<meta name="robots" content="noindex"/>');
  });

  it('offers only the categories when nothing is near', async () => {
    const html = await search('یاقوت');
    expect(html).toContain('یا از دسته‌ها ببینید');
    expect(html).not.toContain(NEAREST);
    expect(slugsOf(html)).toEqual([]);
  });

  it('says that the filters emptied a filtered search, with the nearest products under them', async () => {
    const html = await search('گردنبند یاقوت', '&stock=1');
    expect(html).toContain('با این فیلترها محصولی پیدا نشد.');
    expect(html).not.toContain('یا از دسته‌ها ببینید');
  });
});
