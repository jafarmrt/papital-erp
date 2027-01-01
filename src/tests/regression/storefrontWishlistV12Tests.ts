import request from 'supertest';
import { and, asc, eq, inArray, like, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  accounts, activityLogs, appSettings, bankAccounts, itemPrices, items, storefrontBuyerAccounts, storefrontBuyerSessions, storefrontProducts, storefrontWishlistItems, warehouses,
} from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { phoneMatchKey } from '../../lib/search/phoneMatchKey.js';
import { WISHLIST_MAX } from '../../lib/storefront/storefrontWishlistContracts.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';
import { siteLinkResolver, type LinkRef } from '../../services/storefront/storefrontSiteLinkTargets.js';

/**
 * v12 phase 12c (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌ها» on real Express routes and PostgreSQL:
 *
 * - While «علاقه‌مندی‌ها روی سایت باشد» is off (the default) every wishlist route is 404, signed in or not; the switch
 *   takes its target state, and a repeat writes no second audit row. The site's settings say it.
 * - Signed in, an account keeps a product that is on the site (twice is still once), not one off the site (404) nor a
 *   malformed address (422), and reads its list as the cards anyone sees in a list (no cost, no other price, no stock
 *   count beyond the card's); a product that leaves the site stays as the name it had when it was kept. Removing is a soft delete; kept
 *   again, it is a new row. Another account reads none of it and removes nothing of it; a guest is 401.
 * - A full list keeps its products (409), also under two taps at once, and one product sent five times at once is one
 *   row; the reads have the per-visitor limit. «کالاهای سایت» counts the accounts per product, every change writes its audit
 *   row with the account and item only, and nothing of it is open while the site takes no orders. A menu's link to
 *   «علاقه‌مندی‌ها» leads there only while the switch is on and orders are taken.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

const PASSWORD = 'رمز-آزمون-1405';
const PRICE = '7000000';
const CARD_KEYS = ['category', 'collections', 'compareAtPrice', 'cover', 'discountPercent', 'hover', 'name', 'retailPrice', 'saleEndsOn', 'sku', 'slug', 'stock'];

export async function runStorefrontWishlistV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_wishlist_v12_p12c';
  if (!shouldRun(id, 'v12', 'phase12', 'storefront', 'wishlist', 'customers')) return results;

  const name = 'v12 phase 12c: the wishlist is 404 until its switch is on; an account keeps, reads and removes only its own products on the site, as public cards, up to its cap; the ERP counts them per product only';
  const tStart = Date.now();
  const itemIds: number[] = [];
  const phoneKeys: string[] = [];
  let bankId: number | null = null;
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const admin: Session = await getAdminSession();
    const erp = {
      get: (url: string) => request(app).get(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
    };
    const tag = String(Date.now()).slice(-7);
    const wrong: string[] = [];
    const [phoneA, phoneB] = ['0915', '0916'].map(p => `${p}${tag}`);
    phoneKeys.push(...[phoneA, phoneB].map(p => phoneMatchKey(p)));

    // the shop: a retail list, two items on the site and one off it, the site on and taking orders, the switch off
    const retailList = `تکی علاقه‌مندی ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = 'titles' in current ? current.titles : [];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify([...strategies, retailList]) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify([...strategies, retailList]) } });
    await orm.delete(appSettings).where(eq(appSettings.key, 'sf_wishlist_enabled'));
    invalidateSettingsCache();
    const [warehouse] = await orm.select({ code: warehouses.code }).from(warehouses).where(eq(warehouses.isActive, 1)).orderBy(asc(warehouses.id)).limit(1);
    const ring = await createTestItem({ name: `انگشتر علاقه ${tag}`, code: `SFW-A-${tag}`, stocks: { '': 4 } });
    const band = await createTestItem({ name: `دستبند علاقه ${tag}`, code: `SFW-B-${tag}`, stocks: { '': 0 } });
    const hidden = await createTestItem({ name: `گوشوارهٔ پنهان ${tag}`, code: `SFW-C-${tag}`, stocks: { '': 1 } });
    itemIds.push(ring.id, band.id, hidden.id);
    await orm.insert(itemPrices).values([ring, band, hidden].map(item => ({ itemId: item.id, title: retailList, price: money(PRICE), currency: 'IRR' })));
    const [ledger] = await orm.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.code, '1001'), eq(accounts.isDeleted, 0)));
    const [bank] = await orm.insert(bankAccounts).values({
      code: `ERP-TEST-SFW-${tag}`, title: 'ERP-TEST-MARKER حساب علاقه‌مندی سایت', type: 'bank', currency: 'IRR',
      accountId: ledger?.id ?? null, initialBalance: money(0), currentBalance: money(0),
    }).returning({ id: bankAccounts.id });
    bankId = bank.id;
    const read = await erp.get('/api/storefront/settings');
    const saved = await erp.put('/api/storefront/settings', {
      cardNumber: '6037991234567893', cardHolder: 'گالری پاپیتال', bankName: 'ملت', iban: 'IR050170000000123456789012', freeShippingThreshold: '', reservationHours: 24, retailPriceList: retailList,
      wholesalePriceList: '', lowStockThreshold: 0, stockDisplay: 'status', warehouseCode: warehouse.code, whatsappNumber: '', whatsappEnabled: false,
      enabled: true, ordersEnabled: true, treasuryAccountId: bank.id, openOrdersPerPhone: 20, version: Number(read.body.data.version),
    });
    if (saved.status !== 200) throw new Error(`save settings: ${saved.status} ${JSON.stringify(saved.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    const [slugRing, slugBand, slugHidden] = [`wish-ring-${tag}`, `wish-band-${tag}`, `wish-hidden-${tag}`];
    for (const [itemId, slug, published] of [[ring.id, slugRing, true], [band.id, slugBand, true], [hidden.id, slugHidden, false]] as const) {
      const pub = await erp.put(`/api/storefront/products/${itemId}`, { published, slug, seoTitle: '', seoDescription: '', sortOrder: 0, version: 0 });
      if (pub.status !== 200) throw new Error(`publish ${slug}: ${pub.status} ${JSON.stringify(pub.body)}`);
    }
    forgetOnSale();
    let ipCount = 10;
    const site = (session = '') => {
      const ip = `10.42.0.${ipCount++}`;
      const call = (r: request.Test) => r.set('Authorization', `Bearer ${apiKey}`).set('X-Storefront-Client-IP', ip).set('X-Buyer-Session', session);
      return {
        get: (url: string) => call(request(app).get(url)),
        post: (url: string, body: Body = {}) => call(request(app).post(url)).send(body),
        del: (url: string) => call(request(app).delete(url)),
      };
    };
    const register = async (phone: string) => {
      const made = await site().post('/api/storefront/v1/auth/register', { name: `حساب علاقه ${tag}`, phone, password: PASSWORD });
      const token = String(made.body.data?.sessionToken ?? '');
      if (made.status !== 201 || !token) throw new Error(`register ${phone}: ${made.status} ${JSON.stringify(made.body)}`);
      return token;
    };
    const tokenA = await register(phoneA);
    const tokenB = await register(phoneB);
    const [accountA] = await orm.select({ id: storefrontBuyerAccounts.id }).from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.phoneKey, phoneMatchKey(phoneA)));
    const [accountB] = await orm.select({ id: storefrontBuyerAccounts.id }).from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.phoneKey, phoneMatchKey(phoneB)));
    const W = '/api/storefront/v1/account/wishlist';

    // 1) the switch off: every route is 404, signed in or not; the settings say it is off
    for (const [what, res] of [
      ['read', await site(tokenA).get(W)], ['saved', await site(tokenA).get(`${W}/saved`)], ['add', await site(tokenA).post(`${W}/${slugRing}`)],
      ['remove', await site(tokenA).del(`${W}/${slugRing}`)], ['guest', await site().get(W)],
    ] as const) {
      if (res.status !== 404) wrong.push(`${what} while off: ${res.status}`);
    }
    if ((await site().get('/api/storefront/v1/settings')).body.data?.wishlist !== false) wrong.push('the settings did not say the wishlist is off');
    // a menu's «علاقه‌مندی‌ها» leads nowhere while the switch is off
    const menuLink: LinkRef = { kind: 'page', target: 'wishlist', itemId: null, campaignId: null, pageId: null, newsId: null };
    const leadsTo = async () => (await siteLinkResolver([menuLink]))(menuLink);
    if (await leadsTo() !== null) wrong.push('a menu led to the wishlist while it was off');

    // 2) the switch on (twice: one audit row); the settings say it
    const before = (await orm.select({ n: sql<number>`count(*)::int` }).from(activityLogs).where(and(eq(activityLogs.entity, 'فروشگاه سایت'), eq(activityLogs.entityId, 'wishlist'))))[0].n;
    for (let i = 0; i < 2; i++) {
      const on = await erp.put('/api/storefront/wishlist/site', { enabled: true });
      if (on.status !== 200 || on.body.data?.enabled !== true) wrong.push(`the switch on: ${on.status} ${JSON.stringify(on.body)}`);
    }
    const after = (await orm.select({ n: sql<number>`count(*)::int` }).from(activityLogs).where(and(eq(activityLogs.entity, 'فروشگاه سایت'), eq(activityLogs.entityId, 'wishlist'))))[0].n;
    if (after - before !== 1) wrong.push(`the switch's audit rows: ${after - before}`);
    if ((await erp.put('/api/storefront/wishlist/site', { enabled: 'yes' })).status === 200) wrong.push('the switch took a non-boolean');
    if ((await site().get('/api/storefront/v1/settings')).body.data?.wishlist !== true) wrong.push('the settings did not say the wishlist is on');
    if (await leadsTo() !== '/account/wishlist') wrong.push(`a menu's wishlist link while on: ${await leadsTo()}`);

    // 3) a guest is 401; an account keeps a product on the site once, not one off it nor a malformed address
    if ((await site().get(W)).status !== 401) wrong.push('a guest read a list');
    if ((await site().post(`${W}/${slugRing}`)).status !== 401) wrong.push('a guest kept a product');
    const first = await site(tokenA).post(`${W}/${slugRing}`);
    const again = await site(tokenA).post(`${W}/${slugRing}`);
    if (first.status !== 200 || JSON.stringify(first.body.data) !== JSON.stringify({ slugs: [slugRing], max: WISHLIST_MAX })) wrong.push(`keep: ${first.status} ${JSON.stringify(first.body)}`);
    if (again.status !== 200 || JSON.stringify(again.body.data?.slugs) !== JSON.stringify([slugRing])) wrong.push(`keep twice: ${JSON.stringify(again.body)}`);
    const off = await site(tokenA).post(`${W}/${slugHidden}`);
    if (off.status !== 404 || off.body.code !== 'STOREFRONT_WISHLIST_PRODUCT_NOT_FOUND') wrong.push(`a product off the site: ${off.status} ${JSON.stringify(off.body)}`);
    for (const bad of ['Wish-Ring', 'a--b', 'x'.repeat(121)]) {
      const res = await site(tokenA).post(`${W}/${bad}`);
      if (res.status < 400 || res.status >= 500 || res.status === 404 && res.body.code === 'STOREFRONT_WISHLIST_PRODUCT_NOT_FOUND') wrong.push(`a malformed address ${bad.slice(0, 10)}: ${res.status}`);
    }
    const extra = await site(tokenA).post(`${W}/${slugBand}`, { extra: 1 });
    if (extra.status < 400 || extra.status >= 500) wrong.push(`a body with a field was taken: ${extra.status}`);
    await site(tokenA).post(`${W}/${slugBand}`);

    // 4) the list: the newest first, each the public card; the saved list the same addresses
    const list = (await site(tokenA).get(W)).body.data as { data: Array<{ slug: string; name: string; card: Record<string, unknown> | null; keptAt: string }>; max: number };
    if (JSON.stringify(list.data.map(e => e.slug)) !== JSON.stringify([slugBand, slugRing]) || list.max !== WISHLIST_MAX) wrong.push(`the list: ${JSON.stringify(list)}`);
    for (const entry of list.data) {
      if (JSON.stringify(Object.keys(entry).sort()) !== JSON.stringify(['card', 'keptAt', 'name', 'slug'])) wrong.push(`an entry's fields: ${Object.keys(entry).join(',')}`);
      if (!entry.card || JSON.stringify(Object.keys(entry.card).sort()) !== JSON.stringify(CARD_KEYS)) wrong.push(`a card's fields: ${Object.keys(entry.card ?? {}).join(',')}`);
    }
    const bandCard = list.data.find(e => e.slug === slugBand)?.card as { retailPrice?: string; stock?: { status?: string; quantity?: unknown } } | null;
    if (bandCard?.retailPrice !== PRICE || bandCard.stock?.status !== 'out' || bandCard.stock.quantity !== null) wrong.push(`the band's card: ${JSON.stringify(bandCard)}`);
    const savedA = (await site(tokenA).get(`${W}/saved`)).body.data;
    if (JSON.stringify(savedA) !== JSON.stringify({ slugs: [slugBand, slugRing], max: WISHLIST_MAX })) wrong.push(`saved: ${JSON.stringify(savedA)}`);

    // 5) another account reads none of it and removes nothing of it
    const listB = (await site(tokenB).get(W)).body.data;
    if (JSON.stringify(listB) !== JSON.stringify({ data: [], max: WISHLIST_MAX })) wrong.push(`another account's list: ${JSON.stringify(listB)}`);
    const dropB = await site(tokenB).del(`${W}/${slugRing}`);
    if (dropB.status !== 200 || JSON.stringify(dropB.body.data?.slugs) !== '[]') wrong.push(`another account's remove: ${dropB.status} ${JSON.stringify(dropB.body)}`);
    if ((await site(tokenA).get(`${W}/saved`)).body.data?.slugs?.length !== 2) wrong.push('another account removed a product of this one');

    // 6) «کالاهای سایت» counts the accounts per product
    await site(tokenB).post(`${W}/${slugRing}`);
    const admin1 = await erp.get(`/api/storefront/products?q=${tag}&limit=50`);
    const counted = new Map((admin1.body.data as Array<{ itemId: number; wishlisted: number }>).map(r => [r.itemId, r.wishlisted]));
    if (counted.get(ring.id) !== 2 || counted.get(band.id) !== 1 || counted.get(hidden.id) !== 0 || admin1.body.wishlistEnabled !== true) {
      wrong.push(`the counts: ${JSON.stringify([...counted])} ${admin1.body.wishlistEnabled}`);
    }

    // 7) a product that leaves the site stays as the name and address it had when it was kept (a name or an address the ERP
    // gives it later is not told), with no heart (not in the saved list)
    const [bandRow] = await orm.select({ version: storefrontProducts.version }).from(storefrontProducts).where(eq(storefrontProducts.itemId, band.id));
    await erp.put(`/api/storefront/products/${band.id}`, { published: false, slug: `wish-band-secret-${tag}`, seoTitle: '', seoDescription: '', sortOrder: 0, version: bandRow.version });
    await orm.update(items).set({ name: `دستبند علاقه ${tag} نام داخلی تازه` }).where(eq(items.id, band.id));
    forgetOnSale();
    const gone = ((await site(tokenA).get(W)).body.data as typeof list).data.find(e => e.slug === slugBand);
    if (!gone || gone.card !== null || gone.name !== `دستبند علاقه ${tag}`) wrong.push(`a product gone: ${JSON.stringify(gone)}`);
    const goneTold = JSON.stringify([(await site(tokenA).get(W)).body, (await site(tokenA).get(`${W}/saved`)).body]);
    if (goneTold.includes('secret') || goneTold.includes('نام داخلی')) wrong.push(`a gone product's new name or address was told: ${goneTold.slice(0, 300)}`);
    if (JSON.stringify((await site(tokenA).get(`${W}/saved`)).body.data?.slugs) !== JSON.stringify([slugRing])) wrong.push('a gone product was in the saved list');

    // 8) removing is a soft delete; kept again, a new row; audit rows name the account and the item only. A product gone
    // from the site is taken off by its address and the time it was kept, never by its address alone
    const plain = await site(tokenA).del(`${W}/${slugBand}`);
    if ((await orm.select({ n: sql<number>`count(*)::int` }).from(storefrontWishlistItems).where(and(eq(storefrontWishlistItems.itemId, band.id), eq(storefrontWishlistItems.accountId, accountA.id), eq(storefrontWishlistItems.isDeleted, 0))))[0].n !== 1) {
      wrong.push(`a gone product was taken off by its address alone: ${plain.status}`);
    }
    const bandLive = async () => (await orm.select({ n: sql<number>`count(*)::int` }).from(storefrontWishlistItems)
      .where(and(eq(storefrontWishlistItems.itemId, band.id), eq(storefrontWishlistItems.accountId, accountA.id), eq(storefrontWishlistItems.isDeleted, 0))))[0].n;
    const otherTime = await site(tokenA).del(`${W}/${slugBand}?kept=${encodeURIComponent('2000-01-01 00:00:00.123456')}`);
    if (otherTime.status !== 200 || await bandLive() !== 1) wrong.push(`a removal with another time: ${otherTime.status} ${await bandLive()}`);
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?$/.test(gone?.keptAt ?? '')) wrong.push(`the kept time's shape: ${gone?.keptAt}`);
    const drop = await site(tokenA).del(`${W}/${slugBand}?kept=${encodeURIComponent(gone?.keptAt ?? '')}`);
    if (await bandLive() !== 0) wrong.push('the gone product stayed after its removal by address and time');
    if (JSON.stringify(drop.body.data?.slugs) !== JSON.stringify([slugRing])) wrong.push(`remove: ${JSON.stringify(drop.body)}`);
    await site(tokenA).del(`${W}/${slugRing}`);
    await site(tokenA).post(`${W}/${slugRing}`);
    const rowsA = await orm.select().from(storefrontWishlistItems).where(eq(storefrontWishlistItems.accountId, accountA.id)).orderBy(asc(storefrontWishlistItems.id));
    const ringRows = rowsA.filter(r => r.itemId === ring.id);
    if (ringRows.length !== 2 || ringRows[0].isDeleted !== 1 || ringRows[1].isDeleted !== 0 || rowsA.find(r => r.itemId === band.id)?.isDeleted !== 1) {
      wrong.push(`the rows: ${JSON.stringify(rowsA.map(r => [r.itemId, r.isDeleted]))}`);
    }
    const audits = await orm.select({ action: activityLogs.action, details: activityLogs.details, ip: activityLogs.ipAddress }).from(activityLogs)
      .where(and(eq(activityLogs.entity, 'علاقه‌مندی خریدار سایت'), inArray(activityLogs.entityId, rowsA.map(r => String(r.id)))));
    const creates = audits.filter(a => a.action === 'CREATE').length;
    const deletes = audits.filter(a => a.action === 'DELETE').length;
    const told = JSON.stringify(audits.map(a => a.details));
    if (creates !== 3 || deletes !== 2 || told.includes(phoneA) || told.includes('حساب علاقه')) wrong.push(`the audit rows: ${creates} ${deletes} ${told.slice(0, 300)}`);
    // v12 evaluation 3c: the caller is the site's server, so a buyer's row names no address and no device
    if (audits.some(a => a.ip) || told.includes('userAgent')) wrong.push(`a buyer's audit row names a device: ${JSON.stringify(audits.map(a => a.ip))} ${told.slice(0, 200)}`);

    // 9) a full list keeps its products
    // the list holds the ring; 199 more (items made here, kept straight in the table) fill it
    const fillers = await orm.insert(items).values(Array.from({ length: WISHLIST_MAX - 1 }, (_, i) => ({
      type: 'product', name: `پرکنندهٔ علاقه ${tag} ${i}`, code: `SFW-F-${tag}-${i}`, unit: 'عدد', category: 'دستبند',
    }))).returning({ id: items.id });
    itemIds.push(...fillers.map(f => f.id));
    const others = fillers.map(f => f.id);
    {
      await orm.insert(storefrontWishlistItems).values(others.map(itemId => ({ accountId: accountA.id, itemId, productName: `پرکننده ${itemId}`, productSlug: `filler-${itemId}` })));
      await erp.put(`/api/storefront/products/${band.id}`, { published: true, slug: slugBand, seoTitle: '', seoDescription: '', sortOrder: 0, version: bandRow.version + 1 });
      forgetOnSale();
      const full = await site(tokenA).post(`${W}/${slugBand}`);
      if (full.status !== 409 || full.body.code !== 'STOREFRONT_WISHLIST_FULL') wrong.push(`a full list: ${full.status} ${JSON.stringify(full.body)}`);
      const kept = await site(tokenA).post(`${W}/${slugRing}`);
      if (kept.status !== 200) wrong.push(`a product already kept in a full list: ${kept.status}`);
      // taps at the same moment: one place left, two products sent together, one is kept and the list stays at its cap
      await site(tokenA).del(`${W}/${slugRing}`);
      const both = await Promise.all([site(tokenA).post(`${W}/${slugRing}`), site(tokenA).post(`${W}/${slugBand}`)]);
      const liveA = (await orm.select({ n: sql<number>`count(*)::int` }).from(storefrontWishlistItems)
        .where(and(eq(storefrontWishlistItems.accountId, accountA.id), eq(storefrontWishlistItems.isDeleted, 0))))[0].n;
      if (JSON.stringify(both.map(r => r.status).sort()) !== '[200,409]' || liveA !== WISHLIST_MAX) wrong.push(`two taps at the cap: ${both.map(r => r.status).join(',')} ${liveA}`);
    }

    // 9b) the same product sent several times at once is one live row; the reads have the per-visitor limit
    const many = await Promise.all(Array.from({ length: 5 }, () => site(tokenB).post(`${W}/${slugBand}`)));
    const bandRowsB = (await orm.select({ n: sql<number>`count(*)::int` }).from(storefrontWishlistItems)
      .where(and(eq(storefrontWishlistItems.accountId, accountB.id), eq(storefrontWishlistItems.itemId, band.id), eq(storefrontWishlistItems.isDeleted, 0))))[0].n;
    if (many.some(r => r.status !== 200) || bandRowsB !== 1) wrong.push(`one product sent five times at once: ${many.map(r => r.status).join(',')} ${bandRowsB}`);
    for (const path of [W, `${W}/saved`]) {
      const limit = (await site(tokenB).get(path)).headers['ratelimit-limit'];
      if (limit !== '120') wrong.push(`the per-visitor read limit of ${path}: ${limit}`);
    }

    // 9c) an address given again: a product kept, taken off the site and given another address, then its old address given
    // to another product the buyer keeps too. A removal by the address alone takes off the one on the site; one with the
    // time the gone one was kept, that one alone
    const twinSlug = `wish-twin-${tag}`;
    const twinA = await createTestItem({ name: `دوقلوی اول ${tag}`, code: `SFW-T1-${tag}`, stocks: { '': 1 } });
    const twinB = await createTestItem({ name: `دوقلوی دوم ${tag}`, code: `SFW-T2-${tag}`, stocks: { '': 1 } });
    itemIds.push(twinA.id, twinB.id);
    await orm.insert(itemPrices).values([twinA, twinB].map(item => ({ itemId: item.id, title: retailList, price: money(PRICE), currency: 'IRR' })));
    await erp.put(`/api/storefront/products/${twinA.id}`, { published: true, slug: twinSlug, seoTitle: '', seoDescription: '', sortOrder: 0, version: 0 });
    forgetOnSale();
    await site(tokenB).post(`${W}/${twinSlug}`);
    await erp.put(`/api/storefront/products/${twinA.id}`, { published: false, slug: `wish-twin-old-${tag}`, seoTitle: '', seoDescription: '', sortOrder: 0, version: 1 });
    await erp.put(`/api/storefront/products/${twinB.id}`, { published: true, slug: twinSlug, seoTitle: '', seoDescription: '', sortOrder: 0, version: 0 });
    forgetOnSale();
    await site(tokenB).post(`${W}/${twinSlug}`);
    const twins = ((await site(tokenB).get(W)).body.data as typeof list).data.filter(e => e.slug === twinSlug);
    if (twins.length !== 2 || twins.filter(e => e.card === null).length !== 1) wrong.push(`two kept under one address: ${JSON.stringify(twins.map(e => [e.name, Boolean(e.card)]))}`);
    for (const bad of ['?gone=1', '?kept=x%3Cy', `?kept=${'1'.repeat(41)}`]) {
      if ((await site(tokenB).del(`${W}/${twinSlug}${bad}`)).status < 400) wrong.push(`a removal took ${bad}`);
    }
    const liveTwins = async () => (await orm.select({ itemId: storefrontWishlistItems.itemId }).from(storefrontWishlistItems)
      .where(and(eq(storefrontWishlistItems.accountId, accountB.id), inArray(storefrontWishlistItems.itemId, [twinA.id, twinB.id]), eq(storefrontWishlistItems.isDeleted, 0)))
      .orderBy(asc(storefrontWishlistItems.itemId))).map(r => r.itemId);
    const goneTwin = twins.find(e => e.card === null);
    const goneOff = await site(tokenB).del(`${W}/${twinSlug}?kept=${encodeURIComponent(goneTwin?.keptAt ?? '')}`);
    if (goneOff.status !== 200 || JSON.stringify(await liveTwins()) !== JSON.stringify([twinB.id]) || !goneOff.body.data?.slugs?.includes(twinSlug)) {
      wrong.push(`the gone one taken off by its old address and time: ${goneOff.status} ${JSON.stringify(await liveTwins())} ${JSON.stringify(goneOff.body)}`);
    }
    // the time of a product that is on the site names nothing gone: nothing changes; the address alone takes off the one on the site
    const liveTwin = twins.find(e => e.card !== null);
    await site(tokenB).del(`${W}/${twinSlug}?kept=${encodeURIComponent(liveTwin?.keptAt ?? '')}`);
    if (JSON.stringify(await liveTwins()) !== JSON.stringify([twinB.id])) wrong.push('the time of a product on the site took it off');
    await site(tokenB).del(`${W}/${twinSlug}`);
    if ((await liveTwins()).length !== 0) wrong.push('the address alone did not take off the product on the site');

    // 10) nothing of it while the site takes no orders
    const now = await erp.get('/api/storefront/settings');
    const closing = await erp.put('/api/storefront/settings', {
      cardNumber: '6037991234567893', cardHolder: 'گالری پاپیتال', bankName: 'ملت', iban: 'IR050170000000123456789012', freeShippingThreshold: '', reservationHours: 24, retailPriceList: retailList,
      wholesalePriceList: '', lowStockThreshold: 0, stockDisplay: 'status', warehouseCode: warehouse.code, whatsappNumber: '', whatsappEnabled: false,
      enabled: true, ordersEnabled: false, treasuryAccountId: bank.id, openOrdersPerPhone: 20, version: Number(now.body.data.version),
    });
    if (closing.status !== 200) throw new Error(`close orders: ${closing.status} ${JSON.stringify(closing.body)}`);
    const closed = await site(tokenA).get(W);
    if (closed.status !== 404) wrong.push(`the list while no orders are taken: ${closed.status}`);
    if (await leadsTo() !== null) wrong.push('a menu led to the wishlist while no orders were taken');

    if (wrong.length > 0) throw new Error(wrong.join(' | '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'every wishlist route was 404 while the switch was off; it turned on with one audit row and the settings said so; a guest was 401; an account kept a product on the site once, not one off it nor a malformed address; its list was the newest first as public cards and the saved list the same addresses; another account read none and removed nothing; «کالاهای سایت» counted the accounts per product; a product off the site stayed as its name; removing was a soft delete and keeping again a new row, with audit rows naming no person; a full list was 409; nothing was open while no orders were taken',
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
        await orm.delete(storefrontWishlistItems).where(inArray(storefrontWishlistItems.accountId, ids)).catch(() => undefined);
        await orm.delete(storefrontBuyerSessions).where(inArray(storefrontBuyerSessions.accountId, ids)).catch(() => undefined);
        await orm.delete(storefrontBuyerAccounts).where(inArray(storefrontBuyerAccounts.id, ids)).catch(() => undefined);
      }
    }
    if (itemIds.length > 0) {
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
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
