import request from 'supertest';
import { and, desc, eq, inArray, like, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, appSettings, itemPrices, items, storefrontProducts } from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { discountPercentOf } from '../../lib/storefront/storefrontCompareAt.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';
import { priceCart } from '../../services/storefront/storefrontOrderCart.js';
import { storefrontSettingValues } from '../../services/storefront/storefrontSettings.service.js';

/**
 * v12 phase 10h (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ح», decision 21; migration 0044), on real Express routes
 * and PostgreSQL: «قیمت پیش از تخفیف» of an item of the site. It is saved with the item's row of the site; changing it
 * needs `products.edit_price` besides `storefront.manage`, a save that leaves it as it is does not, and every change is
 * told in the audit row. The server reckons the «٪» (whole, rounded down, at least 1). The Storefront API sends both on
 * the catalog card, the product page, the cards of «از همین طرح» and the feed, only while the price before is above the
 * retail price; the admin list says so when it is not. The price a cart pays stays the retail price, and the column
 * takes only a whole rial amount above zero.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontCompareAtV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_compare_at_v12_p10h';
  if (!shouldRun(id, 'v12', 'phase10', 'storefront', 'money', 'feed', 'security')) return results;

  const name = 'v12 phase 10h: the price before a discount is saved under products.edit_price, audited, shown with the server\'s percent only above the price, and never changes what a cart pays';
  const tStart = Date.now();
  const itemIds: number[] = [];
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
    const tag = String(Date.now()).slice(-7);
    const wrong: string[] = [];

    // 0) the percent, exact on the edges: rounded down, never under 1, nothing at or below the price
    const percents: Array<[string, string, number | null]> = [
      ['11200000', '8900000', 20], ['10000000', '8900000', 11], ['10000000', '9000000', 10], ['8900001', '8900000', 1],
      ['100000000000000', '1', 99], ['8900000', '8900000', null], ['8000000', '8900000', null], ['10000000', '0', null],
    ];
    for (const [before, price, want] of percents) {
      const got = discountPercentOf(before, price);
      if (got !== want) wrong.push(`the percent of ${before} over ${price}: ${String(got)}, not ${String(want)}`);
    }

    const retailList = `تکی پیش‌تخفیف ${tag}`;
    const groupList = `همکار پیش‌تخفیف ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = 'titles' in current ? current.titles : [];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify([...strategies, retailList, groupList]) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify([...strategies, retailList, groupList]) } });
    invalidateSettingsCache();
    const base = (await erp.get('/api/storefront/settings')).body.data;
    const on = await erp.put('/api/storefront/settings', {
      cardNumber: '', cardHolder: '', bankName: '', iban: '', freeShippingThreshold: '', reservationHours: 24, retailPriceList: retailList,
      wholesalePriceList: groupList, lowStockThreshold: 3, stockDisplay: 'status', warehouseCode: '', whatsappNumber: '', whatsappEnabled: false,
      enabled: true, ordersEnabled: false, treasuryAccountId: 0, openOrdersPerPhone: 3, version: base.version,
    });
    if (on.status !== 200) throw new Error(`turning the site on: ${on.status} ${JSON.stringify(on.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    const site = (url: string) => request(app).get(`/api/storefront/v1${url}`).set('Authorization', `Bearer ${apiKey}`);

    // two items of one design, so the product page's «از همین طرح» carries the other's card
    const earrings = await createTestItem({ name: `گوشواره پیش‌تخفیف ${tag}`, code: `CA-1-${tag}`, transferCode: `CAT${tag}` });
    const twin = await createTestItem({ name: `گردنبند پیش‌تخفیف ${tag}`, code: `CA-2-${tag}`, transferCode: `CAT${tag}` });
    itemIds.push(earrings.id, twin.id);
    for (const [itemId, price] of [[earrings.id, '8900000'], [twin.id, '14500000']] as const) {
      await orm.insert(itemPrices).values({ itemId, title: retailList, price: money(price), currency: 'IRR' });
      await orm.insert(itemPrices).values({ itemId, title: groupList, price: money('5000000'), currency: 'IRR' });
    }
    const slugs = [`compare-earrings-${tag}`, `compare-twin-${tag}`];
    const rowOf = async (itemId: number) => {
      const list = await erp.get(`/api/storefront/products?q=${encodeURIComponent(`CA-${itemId === earrings.id ? 1 : 2}-${tag}`)}`);
      return (list.body.data as Body[] | undefined)?.find(r => r.itemId === itemId);
    };
    const save = (who: ReturnType<typeof as>, itemId: number, patch: Body) => who.put(`/api/storefront/products/${itemId}`, {
      published: true, slug: slugs[itemId === earrings.id ? 0 : 1], seoTitle: '', seoDescription: '', sortOrder: 1, ...patch,
    });

    // 1) a new row with a price before above the price: saved, the list shows it with the server's percent
    const first = await save(erp, earrings.id, { version: 0, compareAtPrice: '11200000' });
    if (first.status !== 200 || first.body.data?.compareAtPrice !== '11200000' || first.body.data?.discountPercent !== 20) {
      wrong.push(`saving a price before: ${first.status} ${JSON.stringify(first.body)}`);
    }
    const twinSaved = await save(erp, twin.id, { version: 0 });
    if (twinSaved.status !== 200 || twinSaved.body.data?.compareAtPrice !== null || twinSaved.body.data?.discountPercent !== null) {
      wrong.push(`an item without a price before: ${twinSaved.status} ${JSON.stringify(twinSaved.body.data)}`);
    }
    const [stored] = await orm.select({ value: sql<string>`${storefrontProducts.compareAtPrice}::text` }).from(storefrontProducts).where(eq(storefrontProducts.itemId, earrings.id));
    if (stored?.value !== '11200000.0000') wrong.push(`the stored price before: ${String(stored?.value)}`);

    // 2) the Storefront API: the card, the product page, the twin's card on the twin's page, the feed
    const read = async () => {
      forgetOnSale();
      const catalog = await site(`/products?q=${encodeURIComponent(`پیش‌تخفیف ${tag}`)}`);
      const card = (catalog.body.data as Body[] | undefined)?.find(c => c.slug === slugs[0]);
      const page = (await site(`/products/${slugs[0]}`)).body.data as Body | undefined;
      const twinPage = (await site(`/products/${slugs[1]}`)).body.data as { sameDesign?: Body[] } | undefined;
      const fed = ((await site('/feed')).body.data as Body[] | undefined)?.find(f => f.slug === slugs[0]);
      return { card, page, sameDesign: twinPage?.sameDesign?.find(c => c.slug === slugs[0]), fed };
    };
    const shown = await read();
    for (const [where, value] of Object.entries(shown)) {
      if (value?.retailPrice !== '8900000' || value?.compareAtPrice !== '11200000' || value?.discountPercent !== 20) {
        wrong.push(`${where} with a price before: ${JSON.stringify(value && { retailPrice: value.retailPrice, compareAtPrice: value.compareAtPrice, discountPercent: value.discountPercent })}`);
      }
    }

    // 3) a cart still pays the retail price (and a group its own), whatever the price before
    const settings = await storefrontSettingValues(orm);
    const cart = await priceCart(orm, settings, [{ slug: slugs[0], quantity: 2 }]);
    if (cart.itemsAmount !== '17800000' || cart.lines[0]?.unitPrice !== '8900000') wrong.push(`a cart's amount: ${cart.itemsAmount} ${cart.lines[0]?.unitPrice}`);
    const groupCart = await priceCart(orm, settings, [{ slug: slugs[0], quantity: 2 }], {
      id: 0, priceList: groupList, catalogScope: 'all', collections: [], minLineQuantity: 0, minOrderAmount: money('0'),
    });
    if (groupCart.itemsAmount !== '10000000' || groupCart.lines[0]?.unitPrice !== '5000000') wrong.push(`a group's cart amount: ${groupCart.itemsAmount} ${groupCart.lines[0]?.unitPrice}`);

    // 4) the audit row tells the change in so many words, with the price before and after
    const audit = async () => (await orm.select().from(activityLogs)
      .where(and(eq(activityLogs.entity, 'فروشگاه سایت'), eq(activityLogs.entityId, `item-${earrings.id}`))).orderBy(desc(activityLogs.id)).limit(1))[0];
    const created = await audit();
    const createdDetails = (typeof created?.details === 'string' ? JSON.parse(created.details) : created?.details) as { after?: Body } | undefined;
    if (!created?.description.includes('«قیمت پیش از تخفیف» ۱۱٬۲۰۰٬۰۰۰ ریال شد') || createdDetails?.after?.compareAtPrice !== '11200000') {
      wrong.push(`the audit row of the first save: ${created?.description} ${JSON.stringify(createdDetails)}`);
    }

    // 5) a «مدیر سایت» without products.edit_price: may save the row as it is, may not change the price before
    const role = await createTestRole({ permissions: ['storefront.view', 'storefront.manage'] });
    const manager = as(await loginTestUserWithSession(app, (await createTestUser({ role: role.code })).username));
    let version = Number((await rowOf(earrings.id))?.version);
    const seoOnly = await save(manager, earrings.id, { version, seoTitle: `عنوان ${tag}` });
    if (seoOnly.status !== 200 || seoOnly.body.data?.compareAtPrice !== '11200000') wrong.push(`a save without the field by a site manager: ${seoOnly.status} ${JSON.stringify(seoOnly.body)}`);
    version = Number(seoOnly.body.data?.version);
    const same = await save(manager, earrings.id, { version, seoTitle: `عنوان ${tag}`, compareAtPrice: '11200000' });
    if (same.status !== 200) wrong.push(`the same price before by a site manager: ${same.status} ${JSON.stringify(same.body)}`);
    version = Number(same.body.data?.version ?? version);
    for (const change of ['12000000', null]) {
      const refused = await save(manager, earrings.id, { version, compareAtPrice: change });
      if (refused.status !== 403 || refused.body.code !== 'STOREFRONT_COMPARE_AT_FORBIDDEN') wrong.push(`a site manager changing it to ${String(change)}: ${refused.status} ${JSON.stringify(refused.body)}`);
    }
    if ((await rowOf(earrings.id))?.compareAtPrice !== '11200000') wrong.push('a refused change moved the price before');

    // 6) wrong amounts are refused: zero, negative, a fraction, letters, Persian digits, more digits than the column holds
    for (const bad of ['0', '-5', '12.5', 'abc', '۱۲۰۰۰۰۰', '1e7', '123456789012345']) {
      const refused = await save(erp, earrings.id, { version, compareAtPrice: bad });
      if (refused.status !== 422 && refused.status !== 400) wrong.push(`the price before «${bad}»: ${refused.status}`);
    }
    // and the column itself takes no fraction and no zero
    for (const bad of ['12.5', '0']) {
      const refused = await orm.update(storefrontProducts).set({ compareAtPrice: money(bad) }).where(eq(storefrontProducts.itemId, earrings.id)).then(() => false, () => true);
      if (!refused) wrong.push(`the column took ${bad}`);
    }

    // 7) a price before at or below the price: kept, not shown on the site, and the list says why
    const atPrice = await save(erp, earrings.id, { version, compareAtPrice: '8900000' });
    if (atPrice.status !== 200 || atPrice.body.data?.compareAtPrice !== '8900000' || atPrice.body.data?.discountPercent !== null) {
      wrong.push(`a price before equal to the price: ${atPrice.status} ${JSON.stringify(atPrice.body.data)}`);
    }
    version = Number(atPrice.body.data?.version);
    const hidden = await read();
    for (const [where, value] of Object.entries(hidden)) {
      if (value?.compareAtPrice !== null || value?.discountPercent !== null) wrong.push(`${where} with a price before at the price: ${JSON.stringify(value?.compareAtPrice)}`);
    }

    // 8) removing it: null clears it, and the audit row says so
    const removed = await save(erp, earrings.id, { version, compareAtPrice: null });
    if (removed.status !== 200 || removed.body.data?.compareAtPrice !== null) wrong.push(`removing the price before: ${removed.status} ${JSON.stringify(removed.body.data)}`);
    const last = await audit();
    if (!last?.description.includes('«قیمت پیش از تخفیف» برداشته شد')) wrong.push(`the audit row of a removal: ${last?.description}`);
    // a retail price raised above an old price before hides it too, at once
    const raised = await save(erp, earrings.id, { version: Number(removed.body.data?.version), compareAtPrice: '9500000' });
    if (raised.body.data?.discountPercent !== 6) wrong.push(`the percent of 9500000 over 8900000: ${JSON.stringify(raised.body.data?.discountPercent)}`);
    await orm.update(itemPrices).set({ price: money('9600000') }).where(and(eq(itemPrices.itemId, earrings.id), eq(itemPrices.title, retailList)));
    const after = await read();
    if (after.card?.retailPrice !== '9600000' || after.card?.compareAtPrice !== null) wrong.push(`a price raised above the price before: ${JSON.stringify(after.card)}`);
    const listed = await rowOf(earrings.id);
    if (listed?.compareAtPrice !== '9500000' || listed?.discountPercent !== null) wrong.push(`the list after the price was raised: ${JSON.stringify(listed)}`);

    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: wrong.length === 0, durationMs: Date.now() - tStart,
      error: wrong.length > 0 ? wrong.join(' | ') : undefined,
      details: 'the percent was exact on its edges; a price before was saved as whole rials and shown with its percent on the card, the product page, a same-design card and the feed, and a cart still paid the retail price; the audit row told each change; a site manager without products.edit_price could save the row as it was but not change or remove it; wrong amounts were refused by the API and by the column; at or below the price it was kept but not shown, and the list showed no percent; null removed it',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? err.message : String(err),
    }));
  } finally {
    if (itemIds.length > 0) {
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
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
