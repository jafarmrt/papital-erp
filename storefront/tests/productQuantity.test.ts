// v12 phase 10 (launch pack): the product page offers no more of a product than the buyer may order, as the cart counts
// it: the retail cap (a group's buyer: the line's own cap), the count on the site when the shop shows counts, less what
// the cart already holds. Run `npm run build` first (`npm test` does). Red before: the page always offered 1 to 10.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { addChoices, lineLimit } from '../app/lib/lineLimit';

const PORT = 3931;
const GROUP_SESSION = 'group-session-0001';
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: {
      ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1',
      // the earrings show their count; the gift set (out in the sample) is in stock here, and the group does not price it
      MOCK_STOCK: JSON.stringify({ 'tile-earrings-sample': { status: 'low', quantity: 3 }, 'gift-set-sample': { status: 'in_stock', quantity: null } }),
      MOCK_GROUP: JSON.stringify({ session: GROUP_SESSION, group: 'عمده نمونه', slugs: ['tile-necklace-sample', 'tile-earrings-sample'] }),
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

const SESSION = `sf_session=${GROUP_SESSION}`;
const pricesAsked = async () => ((await (await fetch(`http://127.0.0.1:${PORT}/__mock/prices-asked`)).json()) as { count: number }).count;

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

  it('says how many to take out when the cart holds more than the buyer may order (a cart from before, or stock gone down)', async () => {
    const over = await offered('tile-necklace-sample', 'sf_cart=tile-necklace-sample~8');
    expect(over.counts).toBeNull();
    expect(over.html).toContain('در خرید تکی از هر کالا حداکثر ۵ عدد سفارش داده می‌شود و ۸ عدد در سبد شماست؛ تعداد را در سبد کم کنید.');
    const gone = await offered('tile-earrings-sample', 'sf_cart=tile-earrings-sample~4');
    expect(gone.html).toContain('فقط ۳ عدد موجود است و ۴ عدد در سبد شماست؛ تعداد را در سبد کم کنید.');
  });

  it('tells a retail buyer the cap beside the count', async () => {
    expect((await offered('tile-necklace-sample')).html).toContain('در خرید تکی از هر کالا حداکثر ۵ عدد سفارش داده می‌شود.');
    // the count on the site holds it instead, and a group's buyer has no such cap
    expect((await offered('tile-earrings-sample')).html).not.toContain('در خرید تکی از هر کالا حداکثر');
  });

  it('takes a group\'s buyer past the retail cap for a product the group prices, as the cart does, asking the ERP once a minute', async () => {
    const before = await pricesAsked();
    const group = await offered('tile-necklace-sample', SESSION);
    expect(group.counts).toHaveLength(20);
    expect(group.html).not.toContain('در خرید تکی از هر کالا حداکثر');
    expect((await offered('tile-earrings-sample', SESSION)).counts).toEqual(['1', '2', '3']);
    // the group does not price the gift set, and the ERP refuses the group any product it does not price
    const unpriced = await offered('gift-set-sample', SESSION);
    expect(unpriced.counts).toBeNull();
    expect(unpriced.html).toContain('این کالا در خرید عمدهٔ شما نیست.');
    expect(unpriced.html).not.toContain('در خرید تکی از هر کالا حداکثر');
    expect(await pricesAsked()).toBe(before + 1);
  });

  it('keeps the retail cap for a session that ended or a buyer of no group, and asks nothing for a guest', async () => {
    expect((await offered('tile-necklace-sample', 'sf_session=expired-session')).counts).toEqual(['1', '2', '3', '4', '5']);
    expect((await offered('tile-necklace-sample', 'sf_session=retail-session-01')).counts).toEqual(['1', '2', '3', '4', '5']);
    const before = await pricesAsked();
    await offered('tile-necklace-sample');
    expect(await pricesAsked()).toBe(before);
  });

  it('is kept by no cache between, as the page is the buyer\'s own', async () => {
    const res = await handle(new Request('http://localhost/p/tile-necklace-sample'));
    expect(res.headers.get('cache-control')).toBe('private, no-cache');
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

describe('site review fix 3d: the cart says why «یکی بیشتر» stopped', () => {
  const cart = async (cookie: string) => (await handle(new Request('http://localhost/cart', { headers: { cookie } }))).text();

  it('names the retail cap, or the count left, under a line at it, and nothing below it', async () => {
    const capped = await cart('sf_cart=tile-necklace-sample~5');
    expect(capped).toMatch(/data-cart-cap[^>]*>بیشترین تعداد برای هر سفارش ۵ عدد است\./);
    expect(capped).toMatch(/aria-label="یکی بیشتر"[^>]*aria-describedby="cap-tile-necklace-sample"/);
    const allLeft = await cart('sf_cart=tile-earrings-sample~3');
    expect(allLeft).toMatch(/data-cart-cap[^>]*>فقط ۳ عدد مانده است\./);
    expect(await cart('sf_cart=tile-necklace-sample~4')).not.toContain('data-cart-cap');
    // a line above the cap keeps its own red words, not this one
    expect(await cart('sf_cart=tile-necklace-sample~8')).not.toContain('data-cart-cap');
  });
});
