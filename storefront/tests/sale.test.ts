// v12 phase 11b and 11c: a timed sale on the site (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.4 and §8.5): the product page says its last
// day, the cart strikes the sale line's base price and says what the sale takes off, the checkout's summary has its
// «تخفیف حراج» row beside the code (which leaves the sale line out), and the order page keeps it. The mock puts the
// sample's item with a price before on a sale (MOCK_SALE_ENDS), and its campaign page goes with a 20% sale. Run `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { faDay, faDigits, formatPrice } from '../app/lib/format';
import { campaignSaleOf, saleEndOf } from '../app/lib/compareAt';

const PORT = 3960;
const KEY = 'test-key-not-a-secret';
const ENDS = '2099-12-15';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_SMS_LOGIN: '0', MOCK_SALE_ENDS: ENDS },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `http://127.0.0.1:${PORT}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  process.env.STOREFRONT_SITE_URL = 'https://shop.example';
  process.env.STOREFRONT_FORM_MIN_SECONDS = '0';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler({ ...build, allowedActionOrigins: ['shop.example'] }, 'production');
});

afterAll(() => {
  mock?.kill();
});

const page = async (pathname: string, cookie = '') => {
  const res = await handle(new Request(`http://localhost${pathname}`, { headers: cookie ? { cookie } : {} }));
  return { status: res.status, location: res.headers.get('location') ?? '', html: res.status === 200 ? await res.text() : '' };
};

const post = async (pathname: string, body: Record<string, string>, cookie = '') => {
  const res = await handle(new Request(`http://localhost${pathname}`, {
    method: 'POST', body: new URLSearchParams(body),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://localhost', ...(cookie ? { cookie } : {}) },
  }));
  return { status: res.status, location: res.headers.get('location') ?? '', cookies: res.headers.getSetCookie(), html: res.status === 200 ? await res.text() : '' };
};

const cookieValue = (cookies: string[], name: string) => (cookies.find(c => c.startsWith(`${name}=`)) ?? '').split(';')[0];
const address = { recipientName: 'گیرندهٔ آزمون', phone: '۰۹۱۲۱۲۳۴۵۶۷', province: 'تهران', city: 'تهران', address: 'خیابان آزمون، کوچهٔ نمونه، پلاک ۱', postalCode: '1234567890', note: '' };

// the sample: earrings 11,200,000 rial on sale at 8,900,000 (two of them: 4,600,000 off), a necklace at 14,500,000 with none
const cartWithSale = async () => {
  const first = await post('/cart', { intent: 'add', slug: 'tile-earrings-sample', quantity: '2' });
  const second = await post('/cart', { intent: 'add', slug: 'tile-necklace-sample', quantity: '1' }, cookieValue(first.cookies, 'sf_cart'));
  return cookieValue(second.cookies, 'sf_cart');
};

describe('a timed sale on the site', () => {
  it('says the sale\'s last day on the product page, plainly, and in the structured data', async () => {
    const product = await page('/p/tile-earrings-sample');
    expect(product.html).toContain(`حراج تا ${faDay(ENDS)}`);
    expect(product.html).toContain('<del>');
    const ld = [...product.html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(m => JSON.parse(m[1]) as { '@type'?: string; offers?: Record<string, unknown> });
    expect(ld.find(item => item['@type'] === 'Product')?.offers).toMatchObject({ price: '8900000', priceValidUntil: ENDS });
    // an item without a sale says nothing of one
    const plain = await page('/p/tile-necklace-sample');
    expect(plain.html).not.toContain('حراج تا');
    expect(plain.html).not.toContain('priceValidUntil');
  });

  it('strikes the sale line\'s base price in the cart and says what the sale takes off', async () => {
    const cart = await page('/cart', await cartWithSale());
    expect(cart.html).toContain(`<del>${formatPrice('11200000')}</del>`);
    expect(cart.html).toContain('تخفیف حراج');
    expect(cart.html).toContain(formatPrice('4600000'));
    expect(cart.html).toContain(formatPrice('36900000'));
    expect(cart.html).toContain(formatPrice('32300000'));
  });

  it('shows the sale beside the code in the checkout\'s summary, the code on the lines without a sale only, and keeps it on the order', async () => {
    const cart = await cartWithSale();
    const quoted = await post('/checkout', { intent: 'quote', requestKey: 'rk-sale-check-000001', ...address, discountCode: 'YALDA' }, cart);
    expect(quoted.html).toContain('تخفیف حراج');
    expect(quoted.html).toContain(formatPrice('4600000'));
    // the code: 10% of the necklace only (the earrings are on sale)
    expect(quoted.html).toContain(formatPrice('1450000'));
    expect(quoted.html).toContain(`<del class="me-2 text-muted-foreground">${formatPrice('22400000')}</del>`);
    expect(quoted.html).toContain('کد روی کالاهای حراجی کار نمی‌کند');
    // the payable: 32,300,000 less 1,450,000, with the post free (30,850,000 is past the free-shipping threshold)
    expect(quoted.html).toContain(formatPrice('30850000'));

    const placed = await post('/checkout', { intent: 'place', requestKey: 'rk-sale-check-000001', ...address, shippingMethod: 'post', discountCode: 'YALDA', shownPayable: '30850000' }, cart);
    expect(placed.status).toBe(302);
    const shown = await page(placed.location.split('?')[0], cookieValue(placed.cookies, 'sf_orders'));
    expect(shown.html).toContain('تخفیف حراج');
    expect(shown.html).toContain(formatPrice('36900000'));
    expect(shown.html).toContain(formatPrice('30850000'));
  });

  it('refuses a code on a cart that is all on sale, with the methods still shown', async () => {
    const cart = cookieValue((await post('/cart', { intent: 'add', slug: 'tile-earrings-sample', quantity: '1' })).cookies, 'sf_cart');
    const refused = await post('/checkout', { intent: 'quote', requestKey: 'rk-sale-check-000002', ...address, discountCode: 'YALDA' }, cart);
    expect(refused.html).toMatch(/id="field-discountCode"[^>]*aria-invalid="true"/);
    expect(refused.html).toContain('پست پیشتاز');
    expect(refused.html).toContain('تخفیف حراج');
  });

  it('says a page\'s sale, its percent and last day, at the top of the page and on its home banner, with the code\'s hint', async () => {
    const said = `${faDigits(20)}٪ تخفیف تا ${faDay(ENDS)}`;
    const campaign = await page('/campaigns/yalda');
    expect(campaign.html).toContain(said);
    expect(campaign.html).toContain('کد روی کالاهای حراجی کار نمی‌کند');
    const home = await page('/');
    expect(home.html).toContain(said);
  });

  it('draws a page\'s sale only when its percent and day are what a sale can be', () => {
    expect(campaignSaleOf({ percent: 20, endsOn: ENDS })).toEqual({ percent: 20, endsOn: ENDS });
    for (const bad of [null, undefined, 'yes', { percent: 0, endsOn: ENDS }, { percent: 91, endsOn: ENDS }, { percent: 12.5, endsOn: ENDS }, { percent: '20', endsOn: ENDS }, { percent: 20, endsOn: '2099-13-45' }, { percent: 20 }]) {
      expect(campaignSaleOf(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('says a sale\'s last day only beside a price it strikes, and only a real day', () => {
    const card = { retailPrice: '8900000', compareAtPrice: '11200000', discountPercent: 20 };
    expect(saleEndOf({ ...card, saleEndsOn: ENDS })).toBe(ENDS);
    for (const bad of ['2099-13-45', '15 آذر', '', 20991215, null, undefined]) expect(saleEndOf({ ...card, saleEndsOn: bad }), String(bad)).toBeNull();
    expect(saleEndOf({ retailPrice: '8900000', compareAtPrice: null, discountPercent: null, saleEndsOn: ENDS })).toBeNull();
  });
});
