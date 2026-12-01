import request from 'supertest';
import { and, asc, eq, inArray, like, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  accounts, activityLogs, appSettings, bankAccounts, itemPrices, items, notifications, storefrontBuyerAccounts, storefrontBuyerSessions,
  storefrontOrders, storefrontProducts, storefrontReviews, storefrontShippingMethods, warehouses,
} from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { phoneMatchKey } from '../../lib/search/phoneMatchKey.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';
import { hideEarlierHolderReviews } from '../../services/storefront/storefrontReviewAccounts.js';
import { REVIEW_REMOVALS_PER_DAY } from '../../services/storefront/storefrontReview.service.js';

/**
 * v12 phase 12e (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.6): «نظر خریداران» on real Express routes and PostgreSQL:
 *
 * - While «نظر خریداران روی سایت باشد» is off (the default) every review route of the site is 404, no card has stars and
 *   the site's settings say it; the switch takes its target state with one audit row. A guest's account routes are 401.
 * - Only an account with a delivered order of the item may write (403 before): 1 to 5 stars, a text up to 1000
 *   characters, nothing else; writing again with the same words changes nothing. The bell names nothing of the review.
 * - The ERP: `site_reviews.view` lists (with the account's name and the order), `site_reviews.manage` accepts, rejects and
 *   replies under the version; a key of the site's content opens none of it.
 * - The site shows accepted reviews only, each with only a first name, the stars, the text, the day and the reply; the
 *   cards and the product carry the average and the count. An edit takes a review back to «تازه» and drops the reply.
 *   A buyer removes only their own. An earlier holder's reviews leave the list of a taken-over account and stay public.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

const PASSWORD = 'رمز-آزمون-1405';
const PRICE = '5000000';
const WORDS = 'کیفیت ساخت عالی بود و رنگ کاشی‌ها زنده است';

export async function runStorefrontReviewsV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_reviews_v12_p12e';
  if (!shouldRun(id, 'v12', 'phase12', 'storefront', 'reviews', 'customers')) return results;

  const name = 'v12 phase 12e: the reviews are 404 until their switch is on; only a buyer whose order of the item was delivered writes one; it is on the site only once accepted in the ERP, under a first name';
  const tStart = Date.now();
  const itemIds: number[] = [];
  const phoneKeys: string[] = [];
  let bankId: number | null = null;
  let methodId: number | null = null;
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  try {
    const { getTestApp, getAdminSession, loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem, createTestRole, createTestUser } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const as = (s: Session) => ({
      get: (url: string) => request(app).get(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
    });
    const erp = as(await getAdminSession());
    const userWith = async (...permissions: string[]) => {
      const user = await createTestUser({ role: (await createTestRole({ permissions })).code });
      return { id: user.id, ...as(await loginTestUserWithSession(app, user.username)) };
    };
    const keys = (value: unknown) => Object.keys((value ?? {}) as Body).sort().join(',');
    const tag = String(Date.now()).slice(-7);
    const wrong: string[] = [];
    const [phoneA, phoneB] = ['0915', '0916'].map(p => `${p}${tag}`);
    phoneKeys.push(...[phoneA, phoneB].map(p => phoneMatchKey(p)));

    // the shop: a retail list, two products on the site, a flat shipping method, the site on and ordering; the switch off
    const retailList = `تکی نظر خریدار ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = 'titles' in current ? current.titles : [];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify([...strategies, retailList]) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify([...strategies, retailList]) } });
    await orm.delete(appSettings).where(eq(appSettings.key, 'sf_reviews_enabled'));
    invalidateSettingsCache();
    const [warehouse] = await orm.select({ code: warehouses.code }).from(warehouses).where(eq(warehouses.isActive, 1)).orderBy(asc(warehouses.id)).limit(1);
    const ring = await createTestItem({ name: `انگشتر نظر ${tag}`, code: `SFR-A-${tag}`, stocks: { '': 10 } });
    const band = await createTestItem({ name: `دستبند نظر ${tag}`, code: `SFR-B-${tag}`, stocks: { '': 10 } });
    itemIds.push(ring.id, band.id);
    await orm.insert(itemPrices).values([ring, band].map(item => ({ itemId: item.id, title: retailList, price: money(PRICE), currency: 'IRR' })));
    const [ledger] = await orm.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.code, '1001'), eq(accounts.isDeleted, 0)));
    const [bank] = await orm.insert(bankAccounts).values({
      code: `ERP-TEST-SFR-${tag}`, title: 'ERP-TEST-MARKER حساب نظر خریداران سایت', type: 'bank', currency: 'IRR',
      accountId: ledger?.id ?? null, initialBalance: money(0), currentBalance: money(0),
    }).returning({ id: bankAccounts.id });
    bankId = bank.id;
    const read = await erp.get('/api/storefront/settings');
    const saved = await erp.put('/api/storefront/settings', {
      cardNumber: '6037991234567893', cardHolder: 'گالری پاپیتال', bankName: 'ملت', iban: 'IR050170000000123456789012', freeShippingThreshold: '',
      reservationHours: 24, retailPriceList: retailList, wholesalePriceList: '', lowStockThreshold: 0, stockDisplay: 'status',
      warehouseCode: warehouse.code, whatsappNumber: '', whatsappEnabled: false, enabled: true, ordersEnabled: true, treasuryAccountId: bank.id,
      openOrdersPerPhone: 20, version: Number(read.body.data.version),
    });
    if (saved.status !== 200) throw new Error(`save settings: ${saved.status} ${JSON.stringify(saved.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    const method = await erp.post('/api/storefront/shipping-methods', {
      code: `sfr-${tag}`, title: 'پست آزمون نظر', description: '', pricing: 'flat', flatRate: '500000', isActive: true,
      isFreeShippingEligible: false, sortOrder: 1, rates: [],
    });
    if (method.status !== 201) throw new Error(`create shipping: ${method.status} ${JSON.stringify(method.body)}`);
    methodId = Number(method.body.data.id);
    const [slugRing, slugBand] = ['ring', 'band'].map(s => `review-${s}-${tag}`);
    for (const [itemId, slug] of [[ring.id, slugRing], [band.id, slugBand]] as const) {
      const pub = await erp.put(`/api/storefront/products/${itemId}`, { published: true, slug, seoTitle: '', seoDescription: '', sortOrder: 0, version: 0 });
      if (pub.status !== 200) throw new Error(`publish ${slug}: ${pub.status} ${JSON.stringify(pub.body)}`);
    }
    forgetOnSale();
    let ipCount = 10;
    // the site server's own address is this test's (`X-Forwarded-For` through the trusted loopback), so its calls never
    // spend the shared per-minute limit of the Storefront API that the next tests of the run read under 127.0.0.1
    const site = (session = '') => {
      const ip = `10.44.0.${ipCount++}`;
      const call = (r: request.Test) => r.set('X-Forwarded-For', '10.44.1.1').set('Authorization', `Bearer ${apiKey}`).set('X-Storefront-Client-IP', ip).set('X-Buyer-Session', session);
      return {
        get: (url: string) => call(request(app).get(url)),
        post: (url: string, body: Body = {}) => call(request(app).post(url)).send(body),
        put: (url: string, body: Body = {}) => call(request(app).put(url)).send(body),
        del: (url: string) => call(request(app).delete(url)),
      };
    };
    const register = async (phone: string, fullName: string) => {
      const made = await site().post('/api/storefront/v1/auth/register', { name: fullName, phone, password: PASSWORD });
      const token = String(made.body.data?.sessionToken ?? '');
      if (made.status !== 201 || !token) throw new Error(`register ${phone}: ${made.status} ${JSON.stringify(made.body)}`);
      const [account] = await orm.select({ id: storefrontBuyerAccounts.id }).from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.phoneKey, phoneMatchKey(phone)));
      return { token, id: account.id };
    };
    const A = await register(phoneA, `مریم سادات آزمون ${tag}`);
    const B = await register(phoneB, `رضا آزمون ${tag}`);
    // an order of the ring placed while signed in, delivered by the shop (here written straight to the order)
    const orderOf = async (who: { token: string }, phone: string, slug: string, key: string) => {
      const placed = await site(who.token).post('/api/storefront/v1/orders', {
        requestKey: key, recipientName: `گیرندهٔ نظر ${tag}`, phone, province: 'تهران', city: 'تهران', address: 'خیابان آزمون، کوچهٔ نظر، پلاک ۴',
        postalCode: '1234567890', note: '', shippingMethod: `sfr-${tag}`, lines: [{ slug, quantity: 1 }],
      });
      if (placed.status !== 201) throw new Error(`order ${key}: ${placed.status} ${JSON.stringify(placed.body)}`);
      const [row] = await orm.select({ id: storefrontOrders.id, number: storefrontOrders.orderNumber }).from(storefrontOrders).where(eq(storefrontOrders.orderNumber, String(placed.body.data?.order?.number)));
      return row;
    };
    const deliver = (orderId: number) => orm.update(storefrontOrders).set({ status: 'delivered', deliveredAt: systemNowUtcIso() }).where(eq(storefrontOrders.id, orderId));
    const P = (slug: string) => `/api/storefront/v1/products/${slug}/reviews`;
    const R = '/api/storefront/v1/account/reviews';
    const reviewsOf = (accountId: number) => orm.select().from(storefrontReviews).where(eq(storefrontReviews.accountId, accountId)).orderBy(asc(storefrontReviews.id));

    // 1) the switch off: every route is 404, no card has stars, the settings say it is off
    for (const [what, res] of [
      ['public', await site().get(P(slugRing))], ['list', await site(A.token).get(R)], ['state', await site(A.token).get(`${R}/product/${slugRing}`)],
      ['write', await site(A.token).put(`${R}/${slugRing}`, { stars: 5 })], ['delete', await site(A.token).del(`${R}/1`)],
    ] as const) {
      if (res.status !== 404) wrong.push(`${what} while off: ${res.status}`);
    }
    if ((await site().get('/api/storefront/v1/settings')).body.data?.reviews !== false) wrong.push('the settings did not say the reviews are off');

    // 2) the switch on (twice: one audit row); a guest is 401; a key of the site's content cannot turn it
    const editor = await userWith('storefront.view', 'storefront.manage', 'site_content.view', 'site_content.manage');
    if ((await editor.put('/api/storefront/reviews/site', { enabled: true })).status !== 403) wrong.push('a site editor turned the reviews on');
    if ((await editor.get('/api/storefront/reviews')).status !== 403) wrong.push('a site editor read the reviews');
    const switchRows = async () => (await orm.select({ n: sql<number>`count(*)::int` }).from(activityLogs)
      .where(and(eq(activityLogs.entity, 'فروشگاه سایت'), eq(activityLogs.entityId, 'reviews'))))[0].n;
    const before = await switchRows();
    for (let i = 0; i < 2; i++) {
      const on = await erp.put('/api/storefront/reviews/site', { enabled: true });
      if (on.status !== 200 || on.body.data?.enabled !== true) wrong.push(`the switch on: ${on.status} ${JSON.stringify(on.body)}`);
    }
    if (await switchRows() - before !== 1) wrong.push(`the switch's audit rows: ${await switchRows() - before}`);
    if ((await site().get('/api/storefront/v1/settings')).body.data?.reviews !== true) wrong.push('the settings did not say the reviews are on');
    if ((await site().get(R)).status !== 401 || (await site().put(`${R}/${slugRing}`, { stars: 5 })).status !== 401) wrong.push('a guest reached an account route');
    const empty = await site().get(P(slugRing));
    if (empty.status !== 200 || empty.body.data?.count !== 0 || JSON.stringify(empty.body.data?.stars) !== '[0,0,0,0,0]') wrong.push(`no review yet: ${empty.status} ${JSON.stringify(empty.body)}`);
    if ((await site().get(P(`gone-${tag}`))).status !== 404) wrong.push('the reviews of a product not on the site');

    // 3) A ordered the ring: not delivered, it may not write; delivered, it may
    const orderA = await orderOf(A, phoneA, slugRing, `rk-review-a-${tag}-ring`);
    const early = await site(A.token).put(`${R}/${slugRing}`, { stars: 5 });
    if (early.status !== 403 || early.body.code !== 'STOREFRONT_REVIEW_NOT_ELIGIBLE') wrong.push(`a review before delivery: ${early.status} ${early.body.code}`);
    if ((await site(A.token).get(`${R}/product/${slugRing}`)).body.data?.eligible !== false) wrong.push('eligible before delivery');
    await deliver(orderA.id);
    const state = await site(A.token).get(`${R}/product/${slugRing}`);
    if (state.status !== 200 || state.body.data?.eligible !== true || state.body.data?.shownAs !== 'مریم' || state.body.data?.mine !== null) wrong.push(`the state after delivery: ${JSON.stringify(state.body)}`);
    if ((await site(A.token).put(`${R}/${slugBand}`, { stars: 5 })).status !== 403) wrong.push('a review of an item the order did not hold');
    for (const [what, body] of [['no stars', { text: 'x' }], ['0 stars', { stars: 0 }], ['6 stars', { stars: 6 }], ['half a star', { stars: 4.5 }],
      ['a long text', { stars: 4, text: 'ی'.repeat(1001) }], ['a name', { stars: 4, name: 'نام دیگر' }]] as const) {
      const res = await site(A.token).put(`${R}/${slugRing}`, body);
      // the shape is refused by the route (400), a text too long once cleaned by the service (422)
      if (res.status !== (what === 'a long text' ? 422 : 400)) wrong.push(`${what}: ${res.status}`);
    }
    const bellsBefore = Number((await orm.select({ last: sql<number>`coalesce(max(${notifications.id}), 0)::int` }).from(notifications))[0].last);
    const written = await site(A.token).put(`${R}/${slugRing}`, { stars: 4, text: `  ${WORDS}\r\n\r\n\r\n\r\nپایان  ` });
    const mine = written.body.data?.mine;
    if (written.status !== 200 || mine?.status !== 'pending' || mine?.stars !== 4 || mine?.text !== `${WORDS}\n\nپایان` || keys(mine) !== 'id,name,onSite,reply,slug,stars,status,text,writtenAt') {
      wrong.push(`the review written: ${written.status} ${JSON.stringify(written.body)}`);
    }
    const reviewA = Number(mine?.id);
    const again = await site(A.token).put(`${R}/${slugRing}`, { stars: 4, text: `${WORDS}\n\nپایان` });
    const [rowA] = await reviewsOf(A.id);
    if (again.status !== 200 || (await reviewsOf(A.id)).length !== 1 || rowA?.version !== 1 || rowA?.displayName !== 'مریم' || rowA?.orderId !== orderA.id) {
      wrong.push(`writing the same again: ${again.status} ${JSON.stringify(rowA)}`);
    }
    const bells = await orm.select().from(notifications).where(and(eq(notifications.link, `/site-reviews?review=${reviewA}`), sql`${notifications.id} > ${bellsBefore}`));
    const audits = await orm.select().from(activityLogs).where(and(eq(activityLogs.entity, 'نظر خریدار سایت'), eq(activityLogs.entityId, String(reviewA))));
    const leaked = JSON.stringify([bells, audits]);
    if (bells.length === 0 || bells.some(b => b.title !== 'نظر تازهٔ خریدار سایت') || audits.length !== 1 || [WORDS, 'مریم', phoneA].some(s => leaked.includes(s))) {
      wrong.push(`the bell and audit of a review: ${bells.length} bells, ${audits.length} audit rows, leaked ${[WORDS, 'مریم', phoneA].filter(s => leaked.includes(s)).join(',')}`);
    }
    // pending: nothing on the site yet
    if ((await site().get(P(slugRing))).body.data?.count !== 0) wrong.push('a pending review was counted on the site');
    if ((await site().get(`/api/storefront/v1/products/${slugRing}`)).body.data?.rating !== undefined) wrong.push('a pending review gave the product a rating');

    // 4) the ERP: a viewer lists with the account and the order, cannot decide; the admin accepts under the version
    const viewer = await userWith('site_reviews.view');
    const listed = await viewer.get('/api/storefront/reviews?status=pending');
    const row = (listed.body.data ?? []).find((r: Body) => r.id === reviewA);
    if (listed.status !== 200 || row?.accountName !== `مریم سادات آزمون ${tag}` || row?.orderNumber !== orderA.number || row?.text !== `${WORDS}\n\nپایان` || listed.body.siteOn !== true) {
      wrong.push(`the ERP's list: ${listed.status} ${JSON.stringify(row)}`);
    }
    if ((await viewer.put(`/api/storefront/reviews/${reviewA}/status`, { status: 'accepted', version: 1 })).status !== 403) wrong.push('a viewer accepted');
    if ((await viewer.put(`/api/storefront/reviews/${reviewA}/reply`, { reply: 'x', version: 1 })).status !== 403) wrong.push('a viewer replied');
    if ((await erp.put(`/api/storefront/reviews/${reviewA}/status`, { status: 'pending', version: 1 })).status !== 400) wrong.push('a decision of «pending»');
    if ((await erp.put(`/api/storefront/reviews/${reviewA}/status`, { status: 'accepted', version: 9 })).status !== 409) wrong.push('a stale decision');
    const accepted = await erp.put(`/api/storefront/reviews/${reviewA}/status`, { status: 'accepted', version: 1 });
    if (accepted.status !== 200 || accepted.body.data?.status !== 'accepted' || !accepted.body.data?.decidedBy) wrong.push(`accept: ${accepted.status} ${JSON.stringify(accepted.body)}`);
    const tooLong = await erp.put(`/api/storefront/reviews/${reviewA}/reply`, { reply: 'ی'.repeat(1001), version: accepted.body.data?.version });
    if (tooLong.status !== 422) wrong.push(`a long reply: ${tooLong.status}`);
    const replied = await erp.put(`/api/storefront/reviews/${reviewA}/reply`, { reply: 'سپاس از شما', version: accepted.body.data?.version });
    if (replied.status !== 200 || replied.body.data?.reply !== 'سپاس از شما') wrong.push(`reply: ${replied.status} ${JSON.stringify(replied.body)}`);

    // 5) the site: only what it shows of an accepted review; the product and the cards carry the rating
    const shown = await site().get(P(slugRing));
    const first = shown.body.data?.data?.[0];
    if (shown.status !== 200 || shown.body.data?.count !== 1 || shown.body.data?.average !== 4 || JSON.stringify(shown.body.data?.stars) !== '[0,0,0,1,0]'
      || keys(first) !== 'day,name,reply,stars,text' || first?.name !== 'مریم' || first?.reply !== 'سپاس از شما' || !/^\d{4}-\d{2}-\d{2}$/.test(String(first?.day))) {
      wrong.push(`the site's list: ${shown.status} ${JSON.stringify(shown.body)}`);
    }
    if (JSON.stringify(shown.body).includes(tag) || JSON.stringify(shown.body).includes(orderA.number)) wrong.push('the site\'s list carried the account or the order');
    const detail = (await site().get(`/api/storefront/v1/products/${slugRing}`)).body.data;
    if (JSON.stringify(detail?.rating) !== '{"average":4,"count":1}') wrong.push(`the product's rating: ${JSON.stringify(detail?.rating)}`);
    const cards = (await site().get(`/api/storefront/v1/products?limit=60&q=${encodeURIComponent(`نظر ${tag}`)}`)).body.data ?? [];
    const cardRing = cards.find((c: Body) => c.slug === slugRing);
    const cardBand = cards.find((c: Body) => c.slug === slugBand);
    if (JSON.stringify(cardRing?.rating) !== '{"average":4,"count":1}' || !cardBand || 'rating' in cardBand) wrong.push(`the cards' ratings: ${JSON.stringify([cardRing?.rating, cardBand?.rating])}`);

    // 6) B too (a second account, its own delivered order): the average is of both, to one decimal
    const orderB = await orderOf(B, phoneB, slugRing, `rk-review-b-${tag}-ring`);
    await deliver(orderB.id);
    const writtenB = await site(B.token).put(`${R}/${slugRing}`, { stars: 5 });
    const reviewB = Number(writtenB.body.data?.mine?.id);
    if (writtenB.status !== 200 || writtenB.body.data?.mine?.text !== '') wrong.push(`B's stars alone: ${writtenB.status} ${JSON.stringify(writtenB.body)}`);
    await erp.put(`/api/storefront/reviews/${reviewB}/status`, { status: 'accepted', version: 1 });
    const both = (await site().get(P(slugRing))).body.data;
    if (both?.count !== 2 || both?.average !== 4.5 || both?.data?.[0]?.name !== 'رضا') wrong.push(`two reviews: ${JSON.stringify(both)}`);

    // 7) A edits: back to «تازه», the reply and the decision gone, a bell again; only B's is on the site
    const bellsMid = Number((await orm.select({ last: sql<number>`coalesce(max(${notifications.id}), 0)::int` }).from(notifications))[0].last);
    const edited = await site(A.token).put(`${R}/${slugRing}`, { stars: 2, text: 'بعد از یک ماه رنگش رفت' });
    const [rowEdited] = await reviewsOf(A.id);
    if (edited.status !== 200 || rowEdited?.status !== 'pending' || rowEdited?.reply !== '' || rowEdited?.decidedBy !== '' || rowEdited?.stars !== 2) wrong.push(`the edit: ${JSON.stringify(rowEdited)}`);
    const bellsEdit = await orm.select().from(notifications).where(and(eq(notifications.link, `/site-reviews?review=${reviewA}`), sql`${notifications.id} > ${bellsMid}`));
    if (bellsEdit.length === 0) wrong.push('no bell for an accepted review edited back to waiting');
    const afterEdit = (await site().get(P(slugRing))).body.data;
    if (afterEdit?.count !== 1 || afterEdit?.average !== 5) wrong.push(`after the edit: ${JSON.stringify(afterEdit)}`);
    const editedAgain = await site(A.token).put(`${R}/${slugRing}`, { stars: 3 });
    const bellsAgain = await orm.select().from(notifications).where(and(eq(notifications.link, `/site-reviews?review=${reviewA}`), sql`${notifications.id} > ${bellsMid}`));
    if (editedAgain.status !== 200 || bellsAgain.length !== bellsEdit.length) wrong.push(`a waiting review edited again rang again: ${bellsAgain.length} / ${bellsEdit.length}`);

    // 8) the buyer's own list; B cannot remove A's; A removes its own, and writing again is a new review
    const listA = await site(A.token).get(R);
    if (listA.status !== 200 || listA.body.data?.data?.length !== 1 || listA.body.data?.data?.[0]?.slug !== slugRing || listA.body.data?.shownAs !== 'مریم') wrong.push(`A's list: ${JSON.stringify(listA.body)}`);
    if ((await site(B.token).del(`${R}/${reviewA}`)).status !== 404) wrong.push('B removed A\'s review');
    const removed = await site(A.token).del(`${R}/${reviewA}`);
    if (removed.status !== 200 || removed.body.data?.removed !== true) wrong.push(`remove: ${removed.status}`);
    if ((await site(A.token).del(`${R}/${reviewA}`)).status !== 404) wrong.push('a removed review removed again');
    const erpAfter = await erp.get(`/api/storefront/reviews?review=${reviewA}`);
    if (erpAfter.body.total !== 0) wrong.push('the ERP listed a removed review');
    const anew = await site(A.token).put(`${R}/${slugRing}`, { stars: 5 });
    if (anew.status !== 200 || Number(anew.body.data?.mine?.id) === reviewA || (await reviewsOf(A.id)).length !== 2) wrong.push(`writing after removing: ${anew.status}`);
    // a delete and write loop (security review of #569): no new bell within a day of a waiting review's removal (its bells
    // lead to the new one), and no new review after three removals
    const ringsFor = async (reviewId: unknown) => (await orm.select().from(notifications).where(eq(notifications.link, `/site-reviews?review=${Number(reviewId)}`))).length;
    // its earlier bells lead to it now (none opens a removed review)
    if (await ringsFor(anew.body.data?.mine?.id) === 0 || await ringsFor(reviewA) !== 0) wrong.push('the bells of a review removed and written again do not lead to the new one');
    // decided in between: its bells were moved on, so the review after it rings again (review round 3 of #569)
    const looped = Number(anew.body.data?.mine?.id);
    const [loopedRow] = await orm.select({ version: storefrontReviews.version }).from(storefrontReviews).where(eq(storefrontReviews.id, looped));
    await erp.put(`/api/storefront/reviews/${looped}/status`, { status: 'accepted', version: loopedRow?.version });
    await site(A.token).del(`${R}/${looped}`);
    const third = await site(A.token).put(`${R}/${slugRing}`, { stars: 4 });
    if (third.status !== 200 || await ringsFor(third.body.data?.mine?.id) === 0) wrong.push(`a review after a decided one was removed: ${third.status}`);
    await site(A.token).del(`${R}/${Number(third.body.data?.mine?.id)}`);
    const over = await site(A.token).put(`${R}/${slugRing}`, { stars: 4 });
    if (REVIEW_REMOVALS_PER_DAY !== 3 || over.status !== 409 || over.body.code !== 'STOREFRONT_REVIEW_TOO_MANY') wrong.push(`a review after three removals in a day: ${over.status} ${JSON.stringify(over.body)}`);
    // a day later it is taken again, with its bell
    await orm.update(storefrontReviews).set({ updatedAt: sql`now() - interval '25 hours'` }).where(and(eq(storefrontReviews.accountId, A.id), eq(storefrontReviews.isDeleted, 1)));
    const nextDay = await site(A.token).put(`${R}/${slugRing}`, { stars: 5 });
    if (nextDay.status !== 200 || await ringsFor(nextDay.body.data?.mine?.id) === 0) wrong.push(`a review a day after the removals: ${nextDay.status}`);
    const listToReview = await site(B.token).get(R);
    if (listToReview.body.data?.toReview?.length !== 0) wrong.push(`B's products to review: ${JSON.stringify(listToReview.body.data?.toReview)}`);

    // 9) a takeover: the earlier holder's reviews leave the list (and stay on the site); the item they reviewed takes no
    // second review of the same account (review of #569: one delivered order of an account is one voice on the site)
    await hideEarlierHolderReviews(orm, B.id, systemNowUtcIso());
    const takenList = await site(B.token).get(R);
    const takenState = await site(B.token).get(`${R}/product/${slugRing}`);
    if (takenList.body.data?.data?.length !== 0 || takenState.body.data?.mine !== null || takenList.body.data?.toReview?.length !== 0 || takenState.body.data?.eligible !== false || takenState.body.data?.reason !== 'reviewed-before') wrong.push(`the list after a takeover: ${JSON.stringify(takenList.body.data)}`);
    if ((await site(B.token).del(`${R}/${reviewB}`)).status !== 404) wrong.push('the new holder removed the earlier holder\'s review');
    if ((await site().get(P(slugRing))).body.data?.count !== 1) wrong.push('a hidden review left the site');
    const second = await site(B.token).put(`${R}/${slugRing}`, { stars: 1 });
    if (second.status !== 403 || second.body.code !== 'STOREFRONT_REVIEW_REVIEWED_BEFORE') wrong.push(`the new holder wrote a second review of the same item: ${second.status}`);

    // 10) the switch off: the reviews leave the site and the cards, and stay in the ERP
    await erp.put('/api/storefront/reviews/site', { enabled: false });
    if ((await site().get(P(slugRing))).status !== 404) wrong.push('the list while off');
    if ((await site().get(`/api/storefront/v1/products/${slugRing}`)).body.data?.rating !== undefined) wrong.push('a rating while off');
    if (((await erp.get('/api/storefront/reviews')).body.total ?? 0) < 2) wrong.push('the ERP lost reviews when the switch went off');

    if (wrong.length > 0) throw new Error(wrong.join(' | '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'every review route was 404 and no card had stars while the switch was off; it turned on with one audit row; a guest was 401; only an account whose order of the item was delivered wrote, within 1 to 5 stars and 1000 characters; the bell and audit named nothing of the review; the ERP listed it with the account and order for its viewers, and only its handlers accepted, rejected and replied under the version; the site showed only accepted reviews with a first name, stars, text, day and reply, and the cards their average; an edit went back to waiting; a buyer removed only their own, a review written again within a day of a removal rang no bell and none was taken after three removals in a day; an earlier holder\'s reviews left a taken-over account\'s list and its item took no second review; the switch off took them off the site and kept them in the ERP',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? `${err.message} ${err.stack ?? ''}` : String(err),
    }));
  } finally {
    if (phoneKeys.length > 0) {
      const ids = (await orm.select({ id: storefrontBuyerAccounts.id }).from(storefrontBuyerAccounts)
        .where(inArray(storefrontBuyerAccounts.phoneKey, phoneKeys)).catch(() => [])).map(r => r.id);
      if (ids.length > 0) {
        const reviewIds = (await orm.select({ id: storefrontReviews.id }).from(storefrontReviews).where(inArray(storefrontReviews.accountId, ids)).catch(() => [])).map(r => r.id);
        if (reviewIds.length > 0) await orm.delete(notifications).where(inArray(notifications.link, reviewIds.map(r => `/site-reviews?review=${r}`))).catch(() => undefined);
        await orm.delete(storefrontReviews).where(inArray(storefrontReviews.accountId, ids)).catch(() => undefined);
      }
      await orm.delete(storefrontOrders).where(inArray(storefrontOrders.phoneKey, phoneKeys)).catch(() => undefined);
      if (ids.length > 0) {
        await orm.delete(storefrontBuyerSessions).where(inArray(storefrontBuyerSessions.accountId, ids)).catch(() => undefined);
        await orm.delete(storefrontBuyerAccounts).where(inArray(storefrontBuyerAccounts.id, ids)).catch(() => undefined);
      }
    }
    if (itemIds.length > 0) {
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
    if (methodId !== null) await orm.update(storefrontShippingMethods).set({ isDeleted: 1 }).where(eq(storefrontShippingMethods.id, methodId)).catch(() => undefined);
    if (bankId !== null) await orm.update(bankAccounts).set({ isActive: 0, isDeleted: 1 }).where(eq(bankAccounts.id, bankId)).catch(() => undefined);
    await orm.delete(appSettings).where(like(appSettings.key, 'sf\\_%')).catch(() => undefined);
    if (savedSettings.length > 0) await orm.insert(appSettings).values(savedSettings).catch(() => undefined);
    if (savedStrategies.length > 0) {
      await orm.update(appSettings).set({ value: savedStrategies[0].value }).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    } else {
      await orm.delete(appSettings).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    }
    invalidateSettingsCache();
    forgetOnSale();
  }
  return results;
}
