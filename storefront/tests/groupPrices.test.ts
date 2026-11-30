// v12 phase 11d: a signed-in buyer of a group sees the group's prices everywhere (docs/roadmap/V12_SITE_NEXT_START_PLAN.md
// §8.6): every card and the product page show the group's price (with a sale opened to the group, struck from the group's
// own price) and «قیمت {group}», a product the group does not buy says «در خرید عمدهٔ شما نیست», the retail «قیمت پیش از
// تخفیف» and retail sale are never theirs, and a page drawn with a group's prices is sent `private, no-store`. A guest's
// pages are as before. Run `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { faDay, formatPrice } from '../app/lib/format';
import { groupPriced, groupPricesOf } from '../app/lib/groupPrices';

const PORT = 3966;
const KEY = 'test-key-not-a-secret';
const SESSION = 'group-session-11d1';
const ENDS = '2099-12-15';
const GROUP_ENDS = '2099-12-20';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: {
      ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_SALE_ENDS: ENDS,
      // the group buys the necklace at its own price and the earrings under a sale of its own; not the gift set
      MOCK_GROUP: JSON.stringify({
        session: SESSION, group: 'wholesale-a', title: 'همکاران نمونه', slugs: ['tile-necklace-sample', 'tile-earrings-sample'],
        prices: {
          'tile-necklace-sample': { price: '12000000' },
          'tile-earrings-sample': { price: '7000000', compareAtPrice: '8000000', discountPercent: 12, saleEndsOn: GROUP_ENDS },
        },
      }),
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

const COOKIE = `sf_session=${SESSION}`;
const page = async (pathname: string, cookie = '') => {
  const res = await handle(new Request(`http://localhost${pathname}`, { headers: cookie ? { cookie } : {} }));
  return { status: res.status, control: res.headers.get('cache-control'), html: res.status === 200 ? await res.text() : '' };
};
const LABEL = 'قیمت همکاران نمونه';

describe('a group\'s prices on the site', () => {
  it('shows the group\'s price and its own sale on the product page, private to the buyer, and the shop\'s to a guest', async () => {
    const own = await page('/p/tile-earrings-sample', COOKIE);
    expect(own.control).toBe('private, no-store');
    expect(own.html).toContain(LABEL);
    expect(own.html).toContain(`<del>${formatPrice('8000000')}</del>`);
    expect(own.html).toContain(`حراج تا ${faDay(GROUP_ENDS)}`);
    expect(own.html).not.toContain(`حراج تا ${faDay(ENDS)}`);
    expect(own.html).not.toContain(formatPrice('11200000'));
    // the structured data and the share tags stay the shop's, the same for everyone
    expect(own.html).toMatch(/"price":"8900000"/);

    const plain = await page('/p/tile-necklace-sample', COOKIE);
    expect(plain.html).toContain(LABEL);
    expect(plain.html).not.toContain('حراج تا');

    const guest = await page('/p/tile-earrings-sample');
    expect(guest.control).toBe('private, no-cache');
    expect(guest.html).not.toContain(LABEL);
    expect(guest.html).toContain(`حراج تا ${faDay(ENDS)}`);
  });

  it('says a product the group does not buy is not in its wholesale, with no struck price', async () => {
    const other = await page('/p/gift-set-sample', COOKIE);
    expect(other.html).toContain('این کالا در خرید عمدهٔ شما نیست.');
    expect(other.html).not.toContain(LABEL);
  });

  it('prices every card of the list for the group, says which it does not buy, and keeps the page private', async () => {
    const list = await page('/products', COOKIE);
    expect(list.control).toBe('private, no-store');
    expect(list.html).toContain(formatPrice('12000000'));
    expect(list.html).toContain(formatPrice('7000000'));
    expect(list.html).toContain(LABEL);
    expect(list.html).toContain('در خرید عمدهٔ شما نیست');
    expect(list.html).not.toContain(formatPrice('11200000'));
    const guest = await page('/products');
    expect(guest.control).toBeNull();
    expect(guest.html).not.toContain(LABEL);
    expect(guest.html).not.toContain('در خرید عمدهٔ شما نیست');
  });

  it('prices the home page and a campaign page for the group, without the page\'s retail sale line', async () => {
    const home = await page('/', COOKIE);
    expect(home.control).toBe('private, no-store');
    expect(home.html).toContain(LABEL);
    expect(home.html).not.toContain('٪ تخفیف تا');
    const campaign = await page('/campaigns/yalda', COOKIE);
    expect(campaign.control).toBe('private, no-store');
    expect(campaign.html).toContain(LABEL);
    expect(campaign.html).not.toContain('٪ تخفیف تا');
    expect((await page('/campaigns/yalda')).html).toContain('٪ تخفیف تا');
  });

  it('names the group in Persian in the cart and strikes a line under the group\'s own sale', async () => {
    const cart = await page('/cart', `${COOKIE}; sf_cart=tile-earrings-sample~2`);
    expect(cart.html).toContain(`کالاهایی که در خرید عمدهٔ شما هستند با ${LABEL} نشان داده شده‌اند.`);
    expect(cart.html).not.toContain('wholesale-a');
    expect(cart.html).toContain(`<del>${formatPrice('8000000')}</del>`);
    expect(cart.html).toContain(`حراج تا ${faDay(GROUP_ENDS)}`);
    expect(cart.html).toContain('تخفیف حراج');
    expect(cart.html).toContain(formatPrice('2000000'));
  });

  it('trusts only what a price can be', () => {
    const read = groupPricesOf({
      group: 'g', title: ' عمده ', prices: [
        { slug: 'a', price: '1000', compareAtPrice: '2000', discountPercent: 50, saleEndsOn: '2099-01-01' },
        { slug: 'b', price: '1000', compareAtPrice: '900', discountPercent: 10, saleEndsOn: '2099-01-01' },
        { slug: 'c', price: '-5' }, { slug: 'd', price: 1000 }, null,
      ],
    });
    expect(read?.title).toBe('عمده');
    expect(read?.prices.get('a')).toEqual({ price: '1000', compareAtPrice: '2000', discountPercent: 50, saleEndsOn: '2099-01-01' });
    expect(read?.prices.get('b')).toEqual({ price: '1000', compareAtPrice: null, discountPercent: null, saleEndsOn: null });
    expect([...(read?.prices.keys() ?? [])]).toEqual(['a', 'b']);
    for (const bad of [null, {}, { group: '', prices: [] }, { group: 'g' }, 'g']) expect(groupPricesOf(bad)).toBeNull();
    const card = { slug: 'x', retailPrice: '5000', compareAtPrice: '6000', discountPercent: 16, saleEndsOn: '2099-01-01' };
    expect(groupPriced(card, read)).toMatchObject({ notForGroup: true, compareAtPrice: null, discountPercent: null, saleEndsOn: null, retailPrice: '5000' });
    expect(groupPriced(card, null)).toBe(card);
  });
});
