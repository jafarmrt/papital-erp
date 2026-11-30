// v12 phase 10 (launch pack): the product page offers no more of a product than the buyer may order, as the cart counts
// it: the retail cap (a group's buyer: the line's own cap), the count on the site when the shop shows counts, less what
// the cart already holds. Run `npm run build` first (`npm test` does). Red before: the page always offered 1 to 10.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { addChoices, lineLimit } from '../app/lib/lineLimit';

const PORT = 3931;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: {
      ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1',
      MOCK_STOCK_COUNTS: JSON.stringify({ 'tile-earrings-sample': 3 }), MOCK_GROUP: 'عمده نمونه',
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
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler(build, 'production');
});

afterAll(() => {
  mock?.kill();
});

const SESSION = `sf_session=${'s'.repeat(43)}`;

/** The counts the product page offers, or null when it shows no count to pick */
async function offered(slug: string, cookie = ''): Promise<{ counts: string[] | null; html: string }> {
  const res = await handle(new Request(`http://localhost/p/${slug}`, { headers: cookie ? { cookie } : {} }));
  const html = await res.text();
  const select = /<select id="add-quantity"[^>]*>([\s\S]*?)<\/select>/.exec(html);
  return { counts: select ? [...select[1].matchAll(/<option value="(\d+)"/g)].map(m => m[1]) : null, html };
}

describe('the count the product page offers', () => {
  it('offers a retail buyer up to the retail cap, and no more than the count on the site', async () => {
    expect((await offered('tile-necklace-sample')).counts).toEqual(['1', '2', '3', '4', '5']);
    expect((await offered('tile-earrings-sample')).counts).toEqual(['1', '2', '3']);
  });

  it('offers only what is still free beside what the cart holds, and says so when nothing is', async () => {
    expect((await offered('tile-necklace-sample', 'sf_cart=tile-necklace-sample~3')).counts).toEqual(['1', '2']);
    const full = await offered('tile-necklace-sample', 'sf_cart=tile-necklace-sample~5');
    expect(full.counts).toBeNull();
    expect(full.html).toContain('(۵ عدد) در سبد شماست.');
    expect(full.html).toMatch(/<a[^>]*href="\/cart"[^>]*>دیدن سبد خرید<\/a>/);
    const allStock = await offered('tile-earrings-sample', 'sf_cart=tile-earrings-sample~3');
    expect(allStock.html).toContain('همهٔ موجودی این کالا در سبد شماست.');
  });

  it('takes a group\'s buyer past the retail cap, as the cart does', async () => {
    const counts = (await offered('tile-necklace-sample', SESSION)).counts;
    expect(counts).toHaveLength(20);
    expect((await offered('tile-earrings-sample', SESSION)).counts).toEqual(['1', '2', '3']);
  });

  it('offers nothing to pick for a product out of stock', async () => {
    const out = await offered('gift-set-sample');
    expect(out.counts).toEqual(['1']);
    expect(out.html).toMatch(/<select id="add-quantity"[^>]*disabled/);
  });
});

describe('the limit of a line', () => {
  it('is the retail cap, the line\'s cap for a group, or the count on the site when it is lower', () => {
    expect(lineLimit('', null)).toEqual({ limit: 5, byStock: false });
    expect(lineLimit('عمده', null)).toEqual({ limit: 99, byStock: false });
    expect(lineLimit('', 2)).toEqual({ limit: 2, byStock: true });
    expect(lineLimit('', -1)).toEqual({ limit: 0, byStock: true });
    expect(addChoices(5, 0)).toEqual([1, 2, 3, 4, 5]);
    expect(addChoices(5, 7)).toEqual([]);
    expect(addChoices(99, 10)).toHaveLength(20);
  });
});
