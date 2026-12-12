// Site review fix 2 (docs/roadmap/V12_SITE_REVIEW_FIX_START_PLAN.md §3.3, owner decision 3): a delivered order read by its
// tracking key says how to review its pieces: add it to an account (a guest is led to the sign-in first). Nothing is
// said before the order is delivered (and, by the page's own `reviewForms`, nothing while «نظر خریداران» is off). Against
// the mock Storefront API; run
// `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3993;
const KEY = 'test-key-not-a-secret';
const API = `http://127.0.0.1:${PORT}`;
const HINT = 'برای نوشتن نظر دربارهٔ این قطعه‌ها، این سفارش را به حساب خود اضافه کنید.';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_SMS_LOGIN: '0', MOCK_REVIEWS: '1' },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `${API}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  process.env.STOREFRONT_SITE_URL = 'https://shop.example';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler({ ...build, allowedActionOrigins: ['shop.example'] }, 'production');
});

afterAll(() => {
  mock?.kill();
});

const api = async (route: string, body: Record<string, unknown>, session = '') => (await fetch(`${API}/api/storefront/v1${route}`, {
  method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(session ? { 'X-Buyer-Session': session } : {}) }, body: JSON.stringify(body),
})).json() as Promise<{ data: Record<string, unknown> }>;
let n = 0;
/** a guest order placed at the mock: its number and the site's cookie that keeps its key */
const guestOrder = async () => {
  const phone = `0912100${String(3000 + n++)}`;
  const placed = await api('/orders', {
    requestKey: `rk-review-hint-${n}-checkout-key`, recipientName: 'خریدار نظر', phone, province: 'تهران', city: 'تهران', address: 'خیابان آزمون، پلاک ۱',
    postalCode: '1234567890', note: '', shippingMethod: 'post', lines: [{ slug: 'tile-necklace-sample', quantity: 1 }],
  });
  const order = placed.data.order as { number: string };
  return { number: order.number, cookie: `sf_orders=${order.number}.${String(placed.data.accessKey)}` };
};
const mainOf = async (pathname: string, cookie: string) => {
  const html = await (await handle(new Request(`http://localhost${pathname}`, { headers: { cookie } }))).text();
  return html.slice(html.indexOf('<main'), html.indexOf('</main>'));
};

describe('the review hint on an order page', () => {
  it('says nothing before the order is delivered', async () => {
    const order = await guestOrder();
    expect(await mainOf(`/orders/${order.number}`, order.cookie)).not.toContain('data-review-hint');
  });

  it('leads a guest to the sign-in once the order is delivered', async () => {
    const order = await guestOrder();
    await fetch(`${API}/__mock/order-status?number=${order.number}&status=delivered`);
    const main = await mainOf(`/orders/${order.number}`, order.cookie);
    expect(main).toContain(HINT);
    expect(main).toContain(`href="/account/sign-in?next=%2Forders%2F${order.number}"`);
  });

  it('stands beside «افزودن این سفارش به حساب من» for a signed-in buyer', async () => {
    const order = await guestOrder();
    await fetch(`${API}/__mock/order-status?number=${order.number}&status=delivered`);
    const made = await api('/auth/register', { name: 'خریدار نظر', phone: '09121009999', password: 'رمز-آزمون-1405' });
    const main = await mainOf(`/orders/${order.number}`, `${order.cookie}; sf_session=${String(made.data.sessionToken)}`);
    expect(main).toContain(HINT);
    expect(main).toContain('افزودن این سفارش به حساب من');
    expect(main).not.toContain('ورود به حساب');
  });
});
