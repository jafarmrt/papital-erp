// v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌ها» and «اخیراً دیده‌اید» as a browser gets the
// pages from the server, against the mock Storefront API: off until the shop's switch is on; a heart is a plain form;
// a guest's heart waits for the sign-in; a signed-in buyer keeps, sees and removes products; which products a buyer
// keeps is never in a page. Run `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { recentOf } from '../app/lib/wishlist';
import { dropPendingChoices } from '../app/lib/stockAlerts.server';

const PORT = 3983;
const KEY = 'test-key-not-a-secret';
const API = `http://127.0.0.1:${PORT}`;
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_WISHLIST: '1', MOCK_WISHLIST_GONE: 'gift-set-sample' },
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
  return { status: res.status, location: res.headers.get('location') ?? '', cookies: res.headers.getSetCookie(), cache: res.headers.get('cache-control') ?? '', html: await res.text() };
};
const post = async (pathname: string, fields: Record<string, string>, cookie = '', origin = 'http://localhost') => {
  const res = await handle(new Request(`http://localhost${pathname}`, {
    method: 'POST', body: new URLSearchParams(fields),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin, ...(cookie ? { cookie } : {}) },
  }));
  return { status: res.status, location: res.headers.get('location') ?? '', cookies: res.headers.getSetCookie(), html: res.status === 200 ? await res.text() : '' };
};
const switchTo = (on: boolean) => fetch(`${API}/__mock/wishlist?on=${on ? '1' : '0'}`);
const mockState = async () => (await fetch(`${API}/__mock/wishlist`)).json() as Promise<{ on: boolean; reads: number; lists: Record<string, string[]> }>;
let phones = 0;
/** a buyer account made at the mock; its session as the site's cookie */
const signedIn = async () => {
  const phone = `0912000${String(4000 + phones++)}`;
  const made = await fetch(`${API}/api/storefront/v1/auth/register`, {
    method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'خریدار علاقه', phone, password: 'رمز-آزمون-1405', phoneProof: `pp_mock${phone}` }),
  });
  const token = ((await made.json()) as { data: { sessionToken: string } }).data.sessionToken;
  return { phone, cookie: `sf_session=${token}` };
};
// a page's own settings are kept a minute by the site; each test that turns the switch waits for none of it, so the
// switch is read from where the site reads it only through pages whose answers do not depend on the keeping
const heartOf = (html: string, slug: string) => new RegExp(`<form[^>]*data-wishlist="${slug}"[^>]*>[^]*?</form>`).exec(html)?.[0] ?? '';

describe('«اخیراً دیده‌اید» as the browser kept it', () => {
  it('takes only well-formed products, at most twelve, once each', () => {
    const sha = 'a'.repeat(64);
    const many = Array.from({ length: 15 }, (_, i) => ({ slug: `p-${i}`, name: `محصول ${i}`, cover: { sha256: sha, alt: '', width: 800, height: 1000 } }));
    expect(recentOf(JSON.stringify(many))).toHaveLength(12);
    expect(recentOf(JSON.stringify([
      { slug: 'ok', name: 'درست', cover: null }, { slug: 'ok', name: 'دوباره', cover: null }, { slug: 'Bad Slug', name: 'نه', cover: null },
      { slug: 'no-name', name: '  ', cover: null }, { slug: 'bad-cover', name: 'عکس بد', cover: { sha256: '../x', width: -1 } },
      { slug: 'big', name: 'بزرگ', cover: { sha256: sha, alt: 7, width: 1e9, height: 10 } },
    ]))).toEqual([
      { slug: 'ok', name: 'درست', cover: null },
      { slug: 'bad-cover', name: 'عکس بد', cover: null },
      { slug: 'big', name: 'بزرگ', cover: { sha256: sha, alt: '', width: null, height: 10 } },
    ]);
    expect(recentOf('not json')).toEqual([]);
    expect(recentOf('{"slug":"x"}')).toEqual([]);
    expect(recentOf(null)).toEqual([]);
  });
});

describe('«علاقه‌مندی‌ها» on the pages', () => {
  it('draws a heart on every card and on a product\'s page as a plain form, never saying which products a buyer keeps', async () => {
    const buyer = await signedIn();
    await fetch(`${API}/api/storefront/v1/account/wishlist/tile-necklace-sample`, { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'X-Buyer-Session': buyer.cookie.split('=')[1] } });
    const list = await page('/products', buyer.cookie);
    const heart = heartOf(list.html, 'tile-necklace-sample');
    expect(heart).toContain('method="post"');
    expect(heart).toContain('action="/account/wishlist"');
    expect(heart).toMatch(/<button[^>]*value="add"[^>]*name="intent"|<button[^>]*name="intent"[^>]*value="add"/);
    expect(heart).toContain('aria-pressed="false"');
    expect(heart).toContain('name="next" value="/products"');
    // only the script's heart answers in place
    expect(heart).not.toContain('name="js"');
    expect(list.html).not.toContain('aria-pressed="true"');
    const product = await page('/p/tile-necklace-sample', buyer.cookie);
    expect(heartOf(product.html, 'tile-necklace-sample')).toContain('علاقه‌مندی');
  });

  it('answers the hearts of a page with the buyer\'s own kept products, kept by no one between', async () => {
    const buyer = await signedIn();
    const none = await page('/account/wishlist/saved');
    expect(none.status).toBe(200);
    expect(JSON.parse(none.html)).toEqual({ slugs: [] });
    await post('/account/wishlist', { slug: 'tile-earrings-sample', intent: 'add', js: '1', next: '/' }, buyer.cookie);
    const mine = await page('/account/wishlist/saved', buyer.cookie);
    expect(JSON.parse(mine.html)).toEqual({ slugs: ['tile-earrings-sample'] });
    expect(mine.cache).toBe('private, no-store');
    // a shop that could not answer just then: not known (503, the hearts ask again), never «none kept»
    await fetch(`${API}/__mock/wishlist?failSaved=1`);
    const other = await signedIn();
    const failed = await page('/account/wishlist/saved', other.cookie);
    expect(failed.status).toBe(503);
    expect(failed.cache).toBe('no-store');
    expect(JSON.parse((await page('/account/wishlist/saved', other.cookie)).html)).toEqual({ slugs: [] });
  });

  it('sends a guest\'s heart to the sign-in and adds the product once the buyer comes back signed in', async () => {
    const guest = await post('/account/wishlist', { slug: 'tile-earrings-sample', intent: 'add', next: '/products' });
    expect(guest.status).toBe(302);
    expect(guest.location).toBe('/account/sign-in?next=%2Faccount%2Fwishlist');
    const kept = guest.cookies.find(c => c.startsWith('__Host-sf_wish='));
    // on the https site only this very site can set it
    expect(kept).toMatch(/^__Host-sf_wish=tile-earrings-sample; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
    // a removal by a guest means nothing yet
    expect((await post('/account/wishlist', { slug: 'tile-earrings-sample', intent: 'remove' })).cookies.some(c => c.startsWith('__Host-sf_wish='))).toBe(false);
    const buyer = await signedIn();
    const back = await page('/account/wishlist', `${buyer.cookie}; __Host-sf_wish=tile-earrings-sample`);
    expect(back.status).toBe(302);
    expect(back.location).toBe('/account/wishlist');
    expect(back.cookies.some(c => c.startsWith('__Host-sf_wish=;') && c.includes('Max-Age=0'))).toBe(true);
    expect((await mockState()).lists[buyer.phone]).toEqual(['tile-earrings-sample']);
    // a product gone from the site by then is said, and the cookie goes all the same
    const late = await signedIn();
    const gone = await page('/account/wishlist', `${late.cookie}; __Host-sf_wish=no-such-product`);
    expect(gone.location).toBe('/account/wishlist?not-kept=gone');
    expect(gone.cookies.some(c => c.startsWith('__Host-sf_wish=;'))).toBe(true);
    expect((await page('/account/wishlist?not-kept=gone', late.cookie)).html).toContain('دیگر روی سایت نیست');
    // a cookie of the same name without the prefix (set by another site under the domain) adds nothing
    const other = await signedIn();
    expect((await page('/account/wishlist', `${other.cookie}; sf_wish=tile-earrings-sample`)).status).toBe(200);
    expect((await mockState()).lists[other.phone]).toEqual([]);
  });

  it('says so when the list is full, and keeps the product waiting while the shop cannot answer', async () => {
    const buyer = await signedIn();
    await fetch(`${API}/__mock/wishlist?fail=409`);
    const full = await page('/account/wishlist', `${buyer.cookie}; __Host-sf_wish=tile-earrings-sample`);
    expect(full.location).toBe('/account/wishlist?not-kept=full');
    expect(full.cookies.some(c => c.startsWith('__Host-sf_wish=;'))).toBe(true);
    expect((await page('/account/wishlist?not-kept=full', buyer.cookie)).html).toContain('فهرست علاقه‌مندی‌های شما پر است');
    // a shop that could not answer: no «دیگر روی سایت نیست», the cookie stays, and the page opened again adds it
    await fetch(`${API}/__mock/wishlist?fail=503`);
    const later = await page('/account/wishlist', `${buyer.cookie}; __Host-sf_wish=tile-earrings-sample`);
    expect(later.status).toBe(200);
    expect(later.html).toContain('هنوز افزوده نشد');
    expect(later.html).not.toContain('دیگر روی سایت نیست');
    expect(later.cookies.some(c => c.includes('sf_wish'))).toBe(false);
    expect((await page('/account/wishlist', `${buyer.cookie}; __Host-sf_wish=tile-earrings-sample`)).location).toBe('/account/wishlist');
    expect((await mockState()).lists[buyer.phone]).toEqual(['tile-earrings-sample']);
    // any other refusal of the shop is final: said as gone, the cookie goes
    await fetch(`${API}/__mock/wishlist?fail=400`);
    const refused = await page('/account/wishlist', `${buyer.cookie}; __Host-sf_wish=tile-necklace-sample`);
    expect(refused.location).toBe('/account/wishlist?not-kept=gone');
    expect(refused.cookies.some(c => c.startsWith('__Host-sf_wish=;'))).toBe(true);
  });

  it('drops a product left waiting at sign-out and at a sign-in not on its way to the list (a shared browser)', async () => {
    const out = await post('/account/sign-out', {}, '__Host-sf_wish=tile-earrings-sample');
    expect(out.cookies.some(c => c.startsWith('__Host-sf_wish=;') && c.includes('Max-Age=0'))).toBe(true);
    const cleared = (next: string) => dropPendingChoices(new Headers(), next).getSetCookie();
    // v12 phase 12d: a product a guest's «موجود شد خبرم کن» left waiting is dropped the same way
    expect(cleared('/')).toEqual([expect.stringMatching(/^__Host-sf_wish=; .*Max-Age=0/), expect.stringMatching(/^__Host-sf_alert=; .*Max-Age=0/)]);
    expect(cleared('/products?x=1')).toHaveLength(2);
    expect(cleared('/account/wishlist')).toEqual([expect.stringMatching(/^__Host-sf_alert=;/)]);
    expect(cleared('/account/wishlist?not-kept=full')).toHaveLength(1);
    expect(cleared('/account/stock-alerts')).toEqual([expect.stringMatching(/^__Host-sf_wish=;/)]);
  });

  it('shows only its own words for «not kept» (a name every object has is none of them)', async () => {
    const buyer = await signedIn();
    for (const said of ['__proto__', 'toString', 'constructor', 'hasOwnProperty']) {
      const res = await page(`/account/wishlist?not-kept=${said}`, buyer.cookie);
      expect(res.status).toBe(200);
      expect(res.html.slice(res.html.indexOf('<main'), res.html.indexOf('</main>'))).not.toContain('role="alert"');
    }
  });

  it('keeps and removes with a plain form, going back to the page it was on (and never off the site)', async () => {
    const buyer = await signedIn();
    const added = await post('/account/wishlist', { slug: 'tile-necklace-sample', intent: 'add', next: '/p/tile-necklace-sample?x=1' }, buyer.cookie);
    expect(added.status).toBe(302);
    expect(added.location).toBe('/p/tile-necklace-sample?x=1');
    const away = await post('/account/wishlist', { slug: 'tile-necklace-sample', intent: 'remove', next: '//evil.example/x' }, buyer.cookie);
    expect(away.location).toBe('/');
    expect((await mockState()).lists[buyer.phone]).toEqual([]);
    // the script's heart gets the kept list
    const scripted = await post('/account/wishlist.data', { slug: 'tile-necklace-sample', intent: 'add', js: '1', next: '/' }, buyer.cookie);
    expect(scripted.status).toBe(200);
    expect(scripted.html).toContain('tile-necklace-sample');
  });

  it('refuses a heart sent from another site, a malformed product, and a product off the site', async () => {
    const buyer = await signedIn();
    // refused before the page's own check (400) or by it (403)
    expect([400, 403]).toContain((await post('/account/wishlist', { slug: 'tile-necklace-sample', intent: 'add' }, buyer.cookie, 'https://evil.example')).status);
    expect((await post('/account/wishlist', { slug: '../x', intent: 'add' }, buyer.cookie)).html).toContain('این محصول پیدا نشد.');
    expect((await post('/account/wishlist', { slug: 'no-such-product', intent: 'add' }, buyer.cookie)).html).toContain('این محصول روی سایت نیست.');
    expect((await mockState()).lists[buyer.phone]).toEqual([]);
  });

  it('lists the kept products as today\'s cards, one gone from the site by its name, each with «برداشتن»', async () => {
    const buyer = await signedIn();
    for (const slug of ['gift-set-sample', 'tile-necklace-sample']) await post('/account/wishlist', { slug, intent: 'add', js: '1' }, buyer.cookie);
    const { status, html, cache } = await page('/account/wishlist', buyer.cookie);
    expect(status).toBe(200);
    expect(cache).toBe('no-store');
    expect(html).toContain('علاقه‌مندی‌های من');
    expect(html).toContain('۲ محصول از ۲۰۰');
    expect(html).toContain('name="robots" content="noindex"');
    // the newest first: the necklace's card, then the gift set as its name with «دیگر روی سایت نیست»
    const list = /data-wishlist-list[^]*?<\/ul>/.exec(html)?.[0] ?? '';
    expect(list.indexOf('tile-necklace-sample')).toBeLessThan(list.indexOf('gift-set-sample'));
    expect(/data-wishlist-gone[^]*?<\/div>/.exec(list)?.[0]).toContain('دیگر روی سایت نیست');
    expect(list).toContain('افزودن به سبد');
    expect(list.match(/value="remove"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(list).toContain('aria-label="برداشتن گردنبند کاشی نمونه از علاقه‌مندی‌ها"');
    // the gone one's «برداشتن» names it as gone (its address may be another product's since), the card's does not
    const gone = /<li[^>]*>(?:(?!<\/li>)[^])*data-wishlist-gone(?:(?!<\/li>)[^])*<\/li>/.exec(list)?.[0] ?? '';
    const keptAt = /name="kept" value="([^"]+)"/.exec(gone)?.[1] ?? '';
    expect(keptAt).toMatch(/^2026-12-01 10:00:00\.\d{6}$/);
    expect(list.match(/name="kept"/g)).toHaveLength(1);
    // a malformed time is refused before the shop is asked
    expect((await post('/account/wishlist', { slug: 'gift-set-sample', intent: 'remove', kept: '<x>' }, buyer.cookie)).html).toContain('این محصول پیدا نشد.');
    await post('/account/wishlist', { slug: 'gift-set-sample', intent: 'remove', kept: keptAt, next: '/account/wishlist' }, buyer.cookie);
    const last = (await (await fetch(`${API}/__mock/last`)).json() as { post: { route: string; body: { method: string; kept: string | null } } }).post;
    expect(last.route).toBe('/account/wishlist/gift-set-sample');
    expect(last.body).toEqual({ method: 'DELETE', kept: keptAt });
    expect((await mockState()).lists[buyer.phone]).toEqual(['tile-necklace-sample']);
  });

  it('sends a signed-out visitor to the sign-in, and a buyer whose session ended too', async () => {
    expect((await page('/account/wishlist')).location).toBe('/account/sign-in?next=%2Faccount%2Fwishlist');
    const ended = await page('/account/wishlist', 'sf_session=bs_mockexpiredxx');
    expect(ended.location).toBe('/account/sign-in?next=%2Faccount%2Fwishlist');
    expect(ended.cookies.some(c => c.startsWith('sf_session=;'))).toBe(true);
  });

  it('shows «علاقه‌مندی‌های من» in «حساب من»', async () => {
    const buyer = await signedIn();
    const html = (await page('/account', buyer.cookie)).html;
    const link = /<a[^>]*data-wishlist-link[^>]*>/.exec(html)?.[0] ?? '';
    expect(link).toContain('href="/account/wishlist"');
    // site review fix 4a: under «سفارش‌های من», which a buyer mostly comes for
    expect(html.indexOf('id="orders"')).toBeGreaterThan(0);
    expect(html.indexOf('id="orders"')).toBeLessThan(html.indexOf('data-wishlist-link'));
  });
});

describe('«علاقه‌مندی‌ها» off', () => {
  it('draws no heart, has no «علاقه‌مندی‌های من» and answers no heart', async () => {
    await switchTo(false);
    // the site keeps the shop's settings a minute: a fresh server reads the switch off
    const fresh = await import(`${pathToFileURL(path.join(import.meta.dirname, '../build/server/index.js')).href}?off`) as ServerBuild;
    const off = createRequestHandler({ ...fresh, allowedActionOrigins: ['shop.example'] }, 'production');
    try {
      const html = await (await off(new Request('http://localhost/products'))).text();
      expect(html).not.toContain('data-wishlist=');
      expect((await off(new Request('http://localhost/account/wishlist'))).status).toBe(404);
      expect((await off(new Request('http://localhost/account/wishlist/saved'))).status).toBe(404);
      const sent = await off(new Request('http://localhost/account/wishlist', {
        method: 'POST', body: new URLSearchParams({ slug: 'tile-necklace-sample', intent: 'add' }),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://localhost' },
      }));
      expect(sent.status).toBe(404);
      // a page opened before the switch went off: the script's heart says so in place, the page stays
      const scripted = await off(new Request('http://localhost/account/wishlist.data', {
        method: 'POST', body: new URLSearchParams({ slug: 'tile-necklace-sample', intent: 'add', js: '1' }),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://localhost' },
      }));
      expect(scripted.status).toBe(200);
      expect(await scripted.text()).toContain('علاقه‌مندی‌ها اکنون روی سایت نیست.');
    } finally {
      await switchTo(true);
    }
  });
});
