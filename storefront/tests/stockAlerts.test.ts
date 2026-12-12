// v12 phase 12d (start plan V12_SITE_NEXT_START_PLAN.md §9.5): «موجود شد خبرم کن» as a browser gets the pages from the
// server, against the mock Storefront API: the button only on a product out of stock; a plain form; a guest's button
// waits for the sign-in; a signed-in buyer asks, sees «منتظر موجود شدن» and cancels; a buyer no message can reach sees no
// button; the shop's refusals are said in the page's own words. Run `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { keepPageAfterFormSend } from '../app/lib/forms';

const PORT = 3984;
const KEY = 'test-key-not-a-secret';
const API = `http://127.0.0.1:${PORT}`;
const OUT = 'gift-set-sample';
const IN = 'tile-necklace-sample';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_STOCK_ALERTS: '1' },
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

const page = async (pathname: string, cookie = '') => {
  const res = await handle(new Request(`http://localhost${pathname}`, { headers: cookie ? { cookie } : {} }));
  return { status: res.status, location: res.headers.get('location') ?? '', cookies: res.headers.getSetCookie(), html: await res.text() };
};
const post = async (pathname: string, fields: Record<string, string>, cookie = '', origin = 'http://localhost') => {
  const res = await handle(new Request(`http://localhost${pathname}`, {
    method: 'POST', body: new URLSearchParams(fields),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin, ...(cookie ? { cookie } : {}) },
  }));
  return { status: res.status, location: res.headers.get('location') ?? '', cookies: res.headers.getSetCookie() };
};
const mockSet = (query: string) => fetch(`${API}/__mock/stock-alerts?${query}`);
const mockState = async () => (await (await fetch(`${API}/__mock/stock-alerts`)).json()) as { lists: Record<string, Array<{ slug: string; status: string }>> };
let phones = 0;
/** a buyer account made at the mock; its session as the site's cookie */
const signedIn = async () => {
  const phone = `0912000${String(5000 + phones++)}`;
  const made = await fetch(`${API}/api/storefront/v1/auth/register`, {
    method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'خریدار خبر', phone, password: 'رمز-آزمون-1405', phoneProof: `pp_mock${phone}` }),
  });
  const token = ((await made.json()) as { data: { sessionToken: string } }).data.sessionToken;
  return { phone, cookie: `sf_session=${token}` };
};
const buttonOf = (html: string, slug: string) => new RegExp(`<form[^>]*data-stock-alert="${slug}"[^>]*>[^]*?</form>`).exec(html)?.[0] ?? '';
const mainOf = (html: string) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
const statusOf = async (phone: string, slug: string) => (await mockState()).lists[phone]?.find(a => a.slug === slug)?.status ?? '';

describe('«موجود شد خبرم کن» on a product page', () => {
  it('is a plain form in the place of «فعلاً ناموجود» on a product out of stock, and nowhere on one in stock', async () => {
    const out = await page(`/p/${OUT}`);
    expect(mainOf(out.html)).not.toContain('فعلاً ناموجود');
    const form = buttonOf(out.html, OUT);
    expect(form).toContain('action="/account/stock-alerts"');
    expect(form).toContain('value="ask"');
    expect(form).toContain('موجود شد خبرم کن');
    expect(form).toContain(`name="next" value="/p/${OUT}"`);
    expect(buttonOf((await page(`/p/${IN}`)).html, IN)).toBe('');
  });

  it('keeps a guest\'s product for the sign-in, which leads to «منتظر موجود شدن»', async () => {
    const res = await post('/account/stock-alerts', { slug: OUT, intent: 'ask', next: `/p/${OUT}` });
    expect(res.status).toBe(302);
    expect(res.location).toBe('/account/sign-in?next=%2Faccount%2Fstock-alerts');
    expect(res.cookies.some(c => c.startsWith(`__Host-sf_alert=${OUT};`) && c.includes('HttpOnly') && c.includes('Secure'))).toBe(true);
    // the buyer signs in: the list asks for it once and forgets it
    const buyer = await signedIn();
    const list = await page('/account/stock-alerts', `${buyer.cookie}; __Host-sf_alert=${OUT}`);
    expect(list.status).toBe(302);
    expect(list.location).toBe('/account/stock-alerts');
    expect(list.cookies.some(c => c.startsWith('__Host-sf_alert=;') && c.includes('Max-Age=0'))).toBe(true);
    expect(await statusOf(buyer.phone, OUT)).toBe('waiting');
  });

  it('asks and cancels for a signed-in buyer, back on the product page, and lists the request', async () => {
    const buyer = await signedIn();
    const asked = await post('/account/stock-alerts', { slug: OUT, intent: 'ask', next: `/p/${OUT}` }, buyer.cookie);
    expect(asked.status).toBe(302);
    expect(asked.location).toBe(`/p/${OUT}`);
    const shown = buttonOf((await page(`/p/${OUT}`, buyer.cookie)).html, OUT);
    expect(shown).toContain('وقتی موجود شد خبرتان می‌کنیم');
    expect(shown).toContain('value="cancel"');
    const list = await page('/account/stock-alerts', buyer.cookie);
    expect(list.status).toBe(200);
    expect(mainOf(list.html)).toContain('data-alert="gift-set-sample"');
    // site design piece 8c: the way back to «حساب من» at the top, none at the foot
    expect(mainOf(list.html)).toMatch(/<nav aria-label="مسیر"[^>]*><a[^>]*href="\/account"[^>]*>حساب من<\/a>/);
    expect(mainOf(list.html)).not.toContain('بازگشت به حساب من');
    expect(mainOf(list.html)).toContain('خبر با پیامک به شمارهٔ همراهی می‌رسد');
    expect(list.html).not.toContain(buyer.phone);
    const cancelled = await post('/account/stock-alerts', { slug: OUT, intent: 'cancel', next: `/p/${OUT}` }, buyer.cookie);
    expect(cancelled.location).toBe(`/p/${OUT}`);
    expect(await statusOf(buyer.phone, OUT)).toBe('cancelled');
    expect(buttonOf((await page(`/p/${OUT}`, buyer.cookie)).html, OUT)).toContain('value="ask"');
  });

  it('shows no button to a buyer no message can reach, and says why on the list', async () => {
    const buyer = await signedIn();
    await mockSet('channel=none');
    try {
      const product = await page(`/p/${OUT}`, buyer.cookie);
      expect(buttonOf(product.html, OUT)).toBe('');
      expect(mainOf(product.html)).toContain('فعلاً ناموجود');
      // site review fix 2: such a buyer is told where to prove a phone or an email (the shop can send a code)
      expect(mainOf(product.html)).toMatch(/data-stock-alert-prove[^]*href="\/account\/contact"/);
      expect(mainOf((await page('/account/stock-alerts', buyer.cookie)).html)).toContain('اکنون راهی برای فرستادن خبر به شما نیست');
      const refused = await post('/account/stock-alerts', { slug: OUT, intent: 'ask', next: `/p/${OUT}` }, buyer.cookie);
      expect(refused.location).toBe('/account/stock-alerts?not-asked=no-way');
    } finally {
      await mockSet('channel=sms');
    }
  });

  it('says the shop\'s refusals in its own words, and nothing for a word it does not have', async () => {
    const buyer = await signedIn();
    const inStock = await post('/account/stock-alerts', { slug: IN, intent: 'ask', next: `/p/${IN}` }, buyer.cookie);
    expect(inStock.location).toBe('/account/stock-alerts?not-asked=in-stock');
    expect(mainOf((await page(inStock.location, buyer.cookie)).html)).toContain('اکنون موجود است');
    await mockSet('fail=409');
    const full = await post('/account/stock-alerts', { slug: OUT, intent: 'ask', next: `/p/${OUT}` }, buyer.cookie);
    expect(full.location).toBe('/account/stock-alerts?not-asked=full');
    for (const said of ['__proto__', 'toString', 'constructor']) {
      const res = await page(`/account/stock-alerts?not-asked=${said}`, buyer.cookie);
      expect(res.status).toBe(200);
      expect(mainOf(res.html)).not.toContain('role="alert"');
    }
  });

  it('refuses a form from another site, a malformed product and a malformed request time', async () => {
    const buyer = await signedIn();
    // refused before the page's own check (400) or by it (403)
    expect([400, 403]).toContain((await post('/account/stock-alerts', { slug: OUT, intent: 'ask' }, buyer.cookie, 'https://evil.example')).status);
    // and a plain form leads only back to this site
    await post('/account/stock-alerts', { slug: OUT, intent: 'ask' }, buyer.cookie);
    const away = await post('/account/stock-alerts', { slug: OUT, intent: 'cancel', next: '//evil.example/x' }, buyer.cookie);
    expect(away.location.startsWith('/') && !away.location.startsWith('//')).toBe(true);
    const before = JSON.stringify((await mockState()).lists[buyer.phone] ?? []);
    for (const fields of [{ slug: 'Bad Slug', intent: 'ask' }, { slug: OUT, intent: 'other' }, { slug: OUT, intent: 'cancel', asked: '<script>' }] as Array<Record<string, string>>) {
      const res = await post('/account/stock-alerts', fields, buyer.cookie);
      expect(res.status).toBe(200);
    }
    expect(JSON.stringify((await mockState()).lists[buyer.phone] ?? [])).toBe(before);
  });

  it('sends a signed-out visitor of the list to the sign-in', async () => {
    const res = await page('/account/stock-alerts');
    expect(res.status).toBe(302);
    expect(res.location).toBe('/account/sign-in?next=%2Faccount%2Fstock-alerts');
  });
});

describe('the page after «موجود شد خبرم کن» sent in place', () => {
  const here = new URL('https://shop.example/p/gift-set-sample');
  const sent = (js: boolean) => {
    const formData = new FormData();
    formData.set('slug', OUT);
    if (js) formData.set('js', '1');
    return formData;
  };
  it('is kept when the script sent it and the page stays, and read again otherwise', () => {
    const args = { formMethod: 'POST', formAction: '/account/stock-alerts', currentUrl: here, nextUrl: here, defaultShouldRevalidate: true };
    expect(keepPageAfterFormSend({ ...args, formData: sent(true) })).toBe(false);
    expect(keepPageAfterFormSend({ ...args, formData: sent(false) })).toBe(true);
    expect(keepPageAfterFormSend({ ...args, formData: sent(true), nextUrl: new URL('https://shop.example/account/sign-in') })).toBe(true);
    expect(keepPageAfterFormSend({ ...args, formData: sent(true), formAction: '/account/stock-alerts-x' })).toBe(true);
  });
});
