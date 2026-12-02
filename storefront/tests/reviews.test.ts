// v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): «نظر خریداران» as a browser gets the pages from the
// server, against the mock Storefront API: nothing while the switch is off; the stars on the cards and the product, the
// accepted reviews under a first name with «خریدار» and «پاسخ پاپیتال», a page of ten at its own address, and the rating
// in the structured data; the form only for a buyer who may review, saying first that their first name is shown; writing,
// editing and removing go back to the product with a word of what happened; «نظرهای من». Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3985;
const KEY = 'test-key-not-a-secret';
const API = `http://127.0.0.1:${PORT}`;
const RING = 'tile-necklace-sample';
const OTHER = 'gift-set-sample';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_REVIEWS: '0' },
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
  return { status: res.status, location: res.headers.get('location') ?? '', html: await res.text() };
};
const post = async (pathname: string, fields: Record<string, string>, cookie = '', origin = 'http://localhost') => {
  const res = await handle(new Request(`http://localhost${pathname}`, {
    method: 'POST', body: new URLSearchParams(fields),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin, ...(cookie ? { cookie } : {}) },
  }));
  return { status: res.status, location: res.headers.get('location') ?? '' };
};
const mockSet = (query: string) => fetch(`${API}/__mock/reviews?${query}`);
const mockReviews = async () => ((await (await fetch(`${API}/__mock/reviews`)).json()) as { reviews: Array<{ id: number; slug: string; stars: number; text: string; status: string; removed: boolean }> }).reviews;
let phones = 0;
/** a buyer account made at the mock; its session as the site's cookie */
const signedIn = async () => {
  const phone = `0912000${String(6000 + phones++)}`;
  const made = await fetch(`${API}/api/storefront/v1/auth/register`, {
    method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'سارا رضایی نمونه', phone, password: 'رمز-آزمون-1405', phoneProof: `pp_mock${phone}` }),
  });
  const token = ((await made.json()) as { data: { sessionToken: string } }).data.sessionToken;
  return `sf_session=${token}`;
};
const mainOf = (html: string) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
// the site keeps the shop's settings, a product and its reviews a little while (`api.server.ts`): each read after a change
// moves this server's clock past them
let skew = 0;
const realNow = Date.now.bind(Date);
vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skew);
const expire = () => { skew += 120_000; };
const productPage = (slug: string, cookie = '', query = '') => { expire(); return page(`/p/${slug}${query ? `?${query}` : ''}`, cookie); };
const jsonLd = (html: string) => [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([^]*?)<\/script>/g)].map(m => m[1]).join('\n');

describe('«نظر خریداران» on the site', () => {
  it('shows nothing while the switch is off, and «نظرهای من» is a 404', async () => {
    await mockSet(`seed=${RING}&stars=4&name=${encodeURIComponent('مینا')}`);
    const product = await productPage(RING);
    expect(product.status).toBe(200);
    expect(mainOf(product.html)).not.toContain('نظر خریداران');
    expect(product.html).not.toContain('data-card-rating');
    expect(jsonLd(product.html)).not.toContain('aggregateRating');
    expire();
    expect((await page('/account/reviews', await signedIn())).status).toBe(404);
  });

  it('shows the stars, the accepted reviews under a first name with «خریدار», and the rating in the structured data', async () => {
    await mockSet('on=1');
    expire();
    await mockSet(`seed=${RING}&stars=5&name=${encodeURIComponent('رضا')}&text=${encodeURIComponent('<b>عالی</b>')}&reply=${encodeURIComponent('سپاس از شما')}`);
    const product = await productPage(RING);
    const main = mainOf(product.html);
    expect(main).toContain('نظر خریداران');
    expect(main).toContain('۴٫۵');
    expect(main).toContain('از ۲ نظر خریدار');
    expect(main).toContain('رضا');
    expect(main).toContain('مینا');
    expect(main).toContain('خریدار</span>');
    expect(main).toContain('پاسخ پاپیتال');
    expect(main).toContain('&lt;b&gt;عالی&lt;/b&gt;');
    expect(main).not.toContain('<b>عالی</b>');
    const ld = jsonLd(product.html);
    expect(ld).toContain('"aggregateRating":{"@type":"AggregateRating","ratingValue":4.5,"reviewCount":2');
    expect(ld).toContain('"author":{"@type":"Person","name":"رضا"}');
    // a guest is told who may write, and offered the sign-in back to the form
    expect(main).toContain('خریدارانی که سفارششان رسیده');
    expect(main).toContain(`/account/sign-in?next=${encodeURIComponent(`/p/${RING}#review`)}`);
    expect(main).not.toContain('data-review-form');
    // the card of the product, in a list
    expire();
    const list = await page('/products');
    expect(list.html).toContain('data-card-rating');
    expect(list.html).toContain('امتیاز ۴٫۵ از ۵ از ۲ نظر');
  });

  it('pages the reviews ten at a time at their own addresses', async () => {
    for (let i = 0; i < 10; i++) await mockSet(`seed=${RING}&stars=3&name=${encodeURIComponent(`نفر${i}`)}`);
    const first = await productPage(RING);
    expect(mainOf(first.html)).toContain('aria-label="صفحه‌های نظرها"');
    expect(mainOf(first.html)).toContain(`/p/${RING}?reviews=2#reviews`);
    const second = await productPage(RING, '', 'reviews=2');
    expect(mainOf(second.html)).toContain('رضا');
    expect(jsonLd(second.html)).not.toContain('"review":[{');
  });

  it('offers the form only to a buyer who may review, naming the first name shown; then writes, edits and removes', async () => {
    const buyer = await signedIn();
    const before = await productPage(OTHER, buyer);
    expect(mainOf(before.html)).toContain('پس از رسیدن سفارشتان');
    expect(mainOf(before.html)).not.toContain('data-review-form');
    await mockSet(`eligible=${OTHER}`);
    const eligible = mainOf((await productPage(OTHER, buyer)).html);
    expect(eligible).toContain('data-review-form');
    expect(eligible).toContain('action="/account/reviews"');
    expect(eligible).toContain('نام کوچک شما («سارا») زیر نظر دیده می‌شود');
    expect(eligible).toContain('هنوز نظری نوشته نشده است.');

    const written = await post('/account/reviews', { intent: 'write', slug: OTHER, stars: '4', text: 'زیبا', next: `/p/${OTHER}` }, buyer);
    expect(written.location).toBe(`/p/${OTHER}?review=saved#review`);
    const mine = (await mockReviews()).find(r => r.slug === OTHER && !r.removed);
    expect(mine).toMatchObject({ stars: 4, text: 'زیبا', status: 'pending' });
    const after = mainOf((await productPage(OTHER, buyer, 'review=saved')).html);
    expect(after).toContain('نظر شما ثبت شد');
    expect(after).toContain('در انتظار تأیید فروشگاه');
    expect(after).toContain('ذخیرهٔ ویرایش');
    // saved again as it was: nothing waits again, and the page says so
    expect((await post('/account/reviews', { intent: 'write', slug: OTHER, stars: '4', text: 'زیبا', next: `/p/${OTHER}` }, buyer)).location).toBe(`/p/${OTHER}?review=unchanged#review`);
    expect(mainOf((await productPage(OTHER, buyer, 'review=unchanged')).html)).toContain('نظرتان تغییری نکرد');

    // no stars, a text too long, a cross-site post, a shop that cannot answer
    expect((await post('/account/reviews', { intent: 'write', slug: OTHER, stars: '0', next: `/p/${OTHER}` }, buyer)).location).toBe(`/p/${OTHER}?review=stars#review`);
    expect((await post('/account/reviews', { intent: 'write', slug: OTHER, stars: '4', text: 'ی'.repeat(1001), next: `/p/${OTHER}` }, buyer)).location).toBe(`/p/${OTHER}?review=long#review`);
    expect([400, 403]).toContain((await post('/account/reviews', { intent: 'write', slug: OTHER, stars: '4', next: `/p/${OTHER}` }, buyer, 'https://evil.example')).status);
    await mockSet('fail=409');
    expect((await post('/account/reviews', { intent: 'write', slug: OTHER, stars: '5', next: `/p/${OTHER}` }, buyer)).location).toBe(`/p/${OTHER}?review=tomorrow#review`);
    await mockSet('fail=503');
    expect((await post('/account/reviews', { intent: 'write', slug: OTHER, stars: '5', next: `/p/${OTHER}` }, buyer)).location).toBe(`/p/${OTHER}?review=later#review`);
    // another product the buyer did not receive
    expect((await post('/account/reviews', { intent: 'write', slug: RING, stars: '5', next: `/p/${RING}` }, buyer)).location).toBe(`/p/${RING}?review=not-eligible#review`);
    // a `next` off the site goes nowhere else
    expect((await post('/account/reviews', { intent: 'write', slug: OTHER, stars: '5', next: '//evil.example/x' }, buyer)).location).not.toContain('evil');

    // «نظرهای من», then removing it there
    const list = await page('/account/reviews', buyer);
    expect(list.status).toBe(200);
    expect(mainOf(list.html)).toContain('data-my-review="gift-set-sample"');
    // site design piece 8c: the way back to «حساب من» at the top (a full tap target), none at the foot; rows in the account's one card
    expect(mainOf(list.html)).toMatch(/^[\s\S]{0,400}<nav aria-label="مسیر"[^>]*><a[^>]*class="inline-flex min-h-11[^"]*"[^>]*href="\/account"[^>]*>حساب من<\/a>/);
    expect(mainOf(list.html)).not.toContain('بازگشت به حساب من');
    expect(mainOf(list.html)).toMatch(/<ul class="mt-6 divide-y divide-border rounded-surface border border-border bg-card" data-my-reviews="true">/);
    const id = String((await mockReviews()).find(r => r.slug === OTHER && !r.removed)?.id);
    const removed = await post('/account/reviews', { intent: 'remove', id, next: '/account/reviews' }, buyer);
    expect(removed.location).toBe('/account/reviews?review=removed');
    expect((await mockReviews()).find(r => r.id === Number(id))?.removed).toBe(true);
    expect(mainOf((await page('/account/reviews?review=removed', buyer)).html)).toContain('نظر شما پاک شد.');
    expect(mainOf((await page('/account/reviews', buyer)).html)).toContain('data-to-review');
  });

  it('forgets the kept list of a product once the buyer\'s own review of it is removed', async () => {
    const buyer = await signedIn();
    await mockSet(`eligible=${OTHER}`);
    await post('/account/reviews', { intent: 'write', slug: OTHER, stars: '5', text: 'تازه‌خوان', next: `/p/${OTHER}` }, buyer);
    const id = String((await mockReviews()).find(r => r.text === 'تازه‌خوان' && !r.removed)?.id);
    await mockSet(`accept=${id}`);
    expect(mainOf((await productPage(OTHER)).html)).toContain('تازه‌خوان');
    expect((await post('/account/reviews', { intent: 'remove', id, slug: OTHER, next: `/p/${OTHER}` }, buyer)).location).toBe(`/p/${OTHER}?review=removed#review`);
    // within the time the list is kept, the removal forgot it: the page is read anew, whatever its address
    const back = mainOf((await page(`/p/${OTHER}`, buyer)).html);
    expect(back).not.toContain('تازه‌خوان');
  });

  it('tells a buyer why an item their account\'s earlier holder reviewed takes no second review', async () => {
    const buyer = await signedIn();
    await mockSet(`before=${RING}&eligible=${RING}`);
    const product = mainOf((await productPage(RING, buyer)).html);
    expect(product).toContain('این قطعه پیش‌تر با همین حساب نظر گرفته است');
    expect(product).not.toContain('data-review-form');
    expect((await post('/account/reviews', { intent: 'write', slug: RING, stars: '5', next: `/p/${RING}` }, buyer)).location).toBe(`/p/${RING}?review=reviewed-before#review`);
  });

  it('keeps the word of what became of the form when the switch went off meanwhile', async () => {
    await mockSet('on=0');
    const off = mainOf((await productPage(OTHER, '', 'review=off')).html);
    expect(off).toContain('نوشتن نظر اکنون روی سایت نیست.');
    expect(off).not.toContain('نظر خریداران');
    await mockSet('on=1');
    expire();
  });

  it('sends a guest to the sign-in, and refuses a malformed request', async () => {
    expect((await page('/account/reviews')).location).toBe('/account/sign-in?next=%2Faccount%2Freviews');
    expect((await post('/account/reviews', { intent: 'write', slug: OTHER, stars: '4', next: `/p/${OTHER}` })).location).toBe(`/account/sign-in?next=${encodeURIComponent(`/p/${OTHER}`)}`);
    const buyer = await signedIn();
    expect((await post('/account/reviews', { intent: 'remove', id: 'abc', next: '/account/reviews' }, buyer)).location).toBe('/account/reviews?review=gone');
    expect((await post('/account/reviews', { intent: 'write', slug: 'A B', stars: '4', next: '/account/reviews' }, buyer)).location).toBe('/account/reviews?review=gone');
    expect(mainOf((await page('/account/reviews?review=__proto__', buyer)).html)).not.toContain('role="status"');
  });
});
