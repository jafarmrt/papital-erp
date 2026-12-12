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
import { groupPriced, groupPricedSections, groupPricesOf, showsProducts } from '../app/lib/groupPrices';

const PORT = 3966;
const KEY = 'test-key-not-a-secret';
const SESSION = 'group-session-11d1';
const OTHER_SESSION = 'group-session-11d2';
const ENDS = '2099-12-15';
const GROUP_ENDS = '2099-12-20';
const SALE_MOMENT = '2099-12-15T20:30:00.000Z';
const PAGE_MOMENT = '2099-12-21T20:30:00.000Z';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: {
      ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_SALE_ENDS: ENDS,
      // site design piece 10: the countdown to the sale's end, and to the page's own end for a buyer not told of the sale
      MOCK_COUNTDOWN: SALE_MOMENT, MOCK_PAGE_COUNTDOWN: PAGE_MOMENT,
      // site design piece 11: the page's «بستهٔ بخش‌ها» has a row of the earrings, which the page's own list has not
      MOCK_CAMPAIGN_PARTS: JSON.stringify({ parts: [{ kind: 'products', background: 'white', title: 'گوشواره‌ها', collection: '', products: ['tile-earrings-sample'] }], partsFirst: false, listTitle: '' }),
      // a home page the shop wrote: its lead, a collection's opening and a products row each carry cards
      MOCK_HOME: JSON.stringify({
        seoTitle: '', seoDescription: '', shareImage: null, updatedAt: '2026-11-30T08:00:00.000Z',
        sections: [
          // (not the first part: a campaign's banner takes the place of the top part)
          { kind: 'products', background: 'white', title: 'ردیف نخست', collection: '', products: ['tile-necklace-sample'] },
          { kind: 'homeIntro', kicker: '', title: 'سربرگ', text: '', buttonLabel: '', buttonHref: '' },
          { kind: 'collectionIntro', background: 'white', title: 'کالکشن', collection: 'نمونه', intro: 'بند', image: null, moreHref: '', products: ['tile-necklace-sample', 'gift-set-sample'] },
          { kind: 'products', background: 'white', title: 'ردیف', collection: '', products: ['tile-earrings-sample'] },
        ],
      }),
      // the group buys the necklace at its own price and the earrings under a sale of its own; not the gift set
      MOCK_GROUP: JSON.stringify([{
        session: SESSION, group: 'wholesale-a', title: 'همکاران نمونه', slugs: ['tile-necklace-sample', 'tile-earrings-sample'],
        prices: {
          'tile-necklace-sample': { price: '12000000' },
          'tile-earrings-sample': { price: '7000000', compareAtPrice: '8000000', discountPercent: 12, saleEndsOn: GROUP_ENDS },
        },
      }, {
        // a second group that buys only the necklace: the earrings (on a retail sale) are not its
        session: OTHER_SESSION, group: 'wholesale-b', title: 'گروه دوم', slugs: ['tile-necklace-sample'], prices: {},
      }]),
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
    // the page's own rows too: the necklace and the earrings at the group's prices, the gift set not the group's
    expect(home.html).toContain(formatPrice('12000000'));
    expect(home.html).toContain(formatPrice('7000000'));
    expect(home.html).toContain('در خرید عمدهٔ شما نیست');
    expect(home.html).not.toContain(formatPrice('11200000'));
    // the product beside the opening words (the necklace) says whose price it is
    // on a line of its own under the name and price, not inside the price
    expect(/<figcaption[\s\S]*?<\/figcaption>/.exec(home.html)?.[0]).toMatch(new RegExp(`</span></span><span data-group-price="true" class="mt-1[^"]*">${LABEL}</span></figcaption>`));
    expect((await page('/')).html).toContain(formatPrice('11200000'));
    expect(home.html).not.toContain('٪ تخفیف تا');
    const campaign = await page('/campaigns/yalda', COOKIE);
    expect(campaign.control).toBe('private, no-store');
    expect(campaign.html).toContain(LABEL);
    expect(campaign.html).not.toContain('٪ تخفیف تا');
    expect((await page('/campaigns/yalda')).html).toContain('٪ تخفیف تا');
    // site design piece 11: the cards of the page's block are the group's too
    expect(campaign.html).toContain('گوشواره‌ها');
    expect(campaign.html).toContain(formatPrice('7000000'));
    expect((await page('/campaigns/yalda')).html).not.toContain(formatPrice('7000000'));
    // site design piece 10: the group's buyer counts to the page's own end, never the sale's; a guest to the sale's
    for (const address of ['/campaigns/yalda', '/']) {
      const [group, guest] = [(await page(address, COOKIE)).html, (await page(address)).html];
      expect(group, address).toContain(PAGE_MOMENT);
      expect(group, address).not.toContain(SALE_MOMENT);
      expect(guest, address).toContain(SALE_MOMENT);
    }
  });

  it('names the group in Persian in the cart and strikes a line under the group\'s own sale', async () => {
    const cart = await page('/cart', `${COOKIE}; sf_cart=tile-earrings-sample~2`);
    expect(cart.html).toContain(`کالاهایی که در خرید عمدهٔ شما هستند با ${LABEL} نشان داده شده‌اند.`);
    expect(cart.html).not.toContain('wholesale-a');
    expect(cart.html).toContain(`<del>${formatPrice('8000000')}</del>`);
    expect(cart.html).toContain(`حراج تا ${faDay(GROUP_ENDS)}`);
    expect(cart.html).toContain('تخفیف حراج');
    expect(cart.html).toContain(formatPrice('2000000'));
    // a product on a retail sale that the group does not buy: no retail sale struck, and the line says the group does not buy it
    const other = await page('/cart', `sf_session=${OTHER_SESSION}; sf_cart=tile-earrings-sample~1`);
    expect(other.html).toContain('(در خرید عمدهٔ شما نیست)');
    expect(other.html).not.toContain('تخفیف حراج');
    expect(other.html).not.toContain('<del>');
    expect(other.html).not.toContain('حراج تا');
    // the same cart of a guest strikes the retail sale
    expect((await page('/cart', 'sf_cart=tile-earrings-sample~1')).html).toContain('تخفیف حراج');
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
    // every section that shows cards (a products row, a collection's opening on the home page), and no other
    const sections = [
      { kind: 'products', products: [{ ...card, slug: 'a' }] }, { kind: 'collectionIntro', products: [card] }, { kind: 'text', body: 'x' },
    ];
    const priced = groupPricedSections(sections, read) as Array<{ products?: Array<Record<string, unknown>> }>;
    expect(priced[0].products?.[0]).toMatchObject({ retailPrice: '1000', groupLabel: 'قیمت عمده' });
    expect(priced[1].products?.[0]).toMatchObject({ notForGroup: true });
    expect(priced[2]).toBe(sections[2]);
    expect(showsProducts(sections)).toBe(true);
    expect(showsProducts([{ kind: 'text' }])).toBe(false);
  });
});

describe('the list filters of a group\'s buyer (v12 phase 12a)', () => {
  it('leave out the retail price and sale filters, ask the ERP for neither, and keep the page the buyer\'s own', async () => {
    const own = await page('/products?min=800000&max=3000000&sale=1&stock=1', COOKIE);
    expect(own.control).toBe('private, no-store');
    const form = /<form[^>]*id="filter-form"[^>]*>[^]*?<\/form>/.exec(own.html)?.[0] ?? '';
    expect(form).toContain('name="stock"');
    expect(form).not.toContain('name="min"');
    expect(form).not.toContain('name="sale"');
    const on = /<ul[^>]*aria-label="فیلترهای روشن"[^>]*>([^]*?)<\/ul>/.exec(own.html)?.[1] ?? '';
    expect(on).toContain('فقط موجودها');
    expect(on).not.toContain('تومان');
    expect(on).not.toContain('فقط حراجی‌ها');
    const asked = new URLSearchParams(((await (await fetch(`http://127.0.0.1:${PORT}/__mock/catalog-asked`)).json()) as { query: string }).query);
    expect(asked.get('in_stock')).toBe('1');
    for (const retail of ['min_price', 'max_price', 'on_sale']) expect(asked.has(retail), retail).toBe(false);
    // the page's data carries no retail price range either (the earrings' retail price is the list's lowest)
    expect(own.html).not.toContain('8900000');
    expect((await page('/products')).html).toContain('8900000');
  });
});

describe('the items\' sum before the methods are quoted (site review fix 3c)', () => {
  const sumOf = (html: string) => /<[^>]*data-items-total[^>]*>([^]*?)<\/div>/.exec(html)?.[1] ?? '';

  it('sums a group\'s buyer\'s lines at the group\'s prices, under the group\'s own sale', async () => {
    const own = await page('/checkout', `${COOKIE}; sf_cart=tile-necklace-sample~1%7Ctile-earrings-sample~1`);
    expect(own.status).toBe(200);
    const sum = sumOf(own.html);
    expect(sum).toContain('جمع پس از حراج');
    // 12,000,000 + 7,000,000 rial
    expect(sum).toContain('۱٬۹۰۰٬۰۰۰');
  });

  it('shows no sum when a line is one the group does not buy, or when the group\'s prices could not be read', async () => {
    const notForGroup = await page('/checkout', `${COOKIE}; sf_cart=gift-set-sample~1`);
    expect(notForGroup.status).toBe(200);
    expect(notForGroup.html).not.toContain('data-items-total');
    const down = await page('/checkout', 'sf_session=prices-down-session; sf_cart=tile-necklace-sample~1');
    expect(down.status).toBe(200);
    expect(down.html).not.toContain('data-items-total');
    // the same cart for a guest has its sum
    expect((await page('/checkout', 'sf_cart=tile-necklace-sample~1')).html).toContain('data-items-total');
  });
});
