// v12: a cancelled order's page says what becomes of its money: a late receipt is still taken for a while (with no card
// shown), a waiting one is being looked at, and money that goes back says so. Works with an ERP that sends no `refund`.
// Against the mock Storefront API; run `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3997;
const KEY = 'test-key-not-a-secret';
const API = `http://127.0.0.1:${PORT}`;
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_SMS_LOGIN: '0' },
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

let n = 0;
/** a guest order placed at the mock: its number and the site's cookie that keeps its key */
const guestOrder = async () => {
  const placed = await (await fetch(`${API}/api/storefront/v1/orders`, {
    method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({
      requestKey: `rk-ended-${++n}-checkout-key`, recipientName: 'خریدار آزمون', phone: `0912100${String(4000 + n)}`, province: 'تهران', city: 'تهران', address: 'خیابان آزمون، پلاک ۱',
      postalCode: '1234567890', note: '', shippingMethod: 'post', lines: [{ slug: 'tile-necklace-sample', quantity: 1 }],
    }),
  })).json() as { data: { order: { number: string }; accessKey: string } };
  return { number: placed.data.order.number, cookie: `sf_orders=${placed.data.order.number}.${placed.data.accessKey}` };
};
type Order = Awaited<ReturnType<typeof guestOrder>>;
const move = (order: Order, query: string) => fetch(`${API}/__mock/order-status?number=${order.number}&${query}`);
const mainOf = (html: string) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
const view = async (order: Order) => mainOf(await (await handle(new Request(`http://localhost/orders/${order.number}`, { headers: { cookie: order.cookie } }))).text());
const send = async (order: Order, fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries({ intent: 'receipt', reference: `LATE${n}`, cardLast4: '1234', amount: '1500000', day: '1', time: '14:30', ...fields })) form.set(name, value);
  const res = await handle(new Request(`http://localhost/orders/${order.number}`, { method: 'POST', body: form, headers: { Origin: 'http://localhost', cookie: order.cookie } }));
  return { status: res.status, html: mainOf(await res.text()) };
};
const ended = (html: string) => /<section[^>]*data-ended-order[^>]*>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? '';

describe('a cancelled order and its money', () => {
  it('takes a late receipt by either way of paying, showing no card and up to a month of days', async () => {
    const order = await guestOrder();
    expect(ended(await view(order))).toBe('');
    await move(order, 'status=cancelled&reason=expired&late=1');
    const page = await view(order);
    expect(ended(page)).toContain('دیگر برای آن پولی واریز نکنید');
    expect(page).not.toContain('شمارهٔ کارت</dt>');
    expect(page).toContain('رسید پولی که واریز کرده‌اید');
    expect(page).toContain('value="sheba"');
    expect(/<select id="field-day"[\s\S]*?<\/select>/.exec(page)?.[0].match(/<option/g)).toHaveLength(30);
    const sent = await send(order, { amount: '100000' });
    expect(sent.html).toContain('اگر واریز دیگری هم برای این سفارش داشته‌اید');
    expect(ended(sent.html)).toContain('رسید شما به فروشگاه رسیده و بررسی می‌شود');
  });

  it('says a receipt is being looked at, and takes no more once it covers the order', async () => {
    const order = await guestOrder();
    await move(order, 'status=cancelled&reason=unanswered&late=1');
    const sent = await send(order, { amount: '900000000' });
    expect(sent.html).toContain('رسید شما رسید.');
    expect(ended(sent.html)).toContain('بررسی می‌شود');
    expect(sent.html).not.toContain('سفارش آماده و فرستاده می‌شود');
    expect(sent.html).not.toContain('id="receipt"');
  });

  it('says the money goes back, then that it did', async () => {
    const order = await guestOrder();
    await move(order, 'status=cancelled&reason=expired&late=1&refund=owed');
    const owed = await view(order);
    expect(ended(owed)).toContain('به شما برمی‌گردد');
    expect(ended(owed)).toContain('تومان');
    expect(owed).not.toContain('id="receipt"');
    await move(order, 'status=cancelled&reason=expired&refund=returned');
    expect(ended(await view(order))).toContain('به شما برگشت داده شد');
  });

  it('gives a way to reach the shop on any cancelled order, also from an ERP that sends no refund', async () => {
    const order = await guestOrder();
    await move(order, 'status=cancelled&reason=staff&old=1');
    const page = ended(await view(order));
    expect(page).toContain('با فروشگاه تماس بگیرید');
    expect(page).toMatch(/href="(tel:|https:\/\/wa\.me\/|\/contact)/);
  });
});
