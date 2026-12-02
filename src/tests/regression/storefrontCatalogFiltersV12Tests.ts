import request from 'supertest';
import { eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { appSettings, itemPrices, items, storefrontProducts, storefrontSales } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';

/**
 * v12 phase 12a (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.2), on real Express routes and PostgreSQL: the filters of the
 * site's product lists. `GET /api/storefront/v1/products` takes a price range in whole rials (the shown price), «only in
 * stock» (the site warehouse's sellable stock), «only on sale», a colour and a material; with `facets=1` it answers each
 * choice with its count under the other filters, and exactly the reviewed fields; a malformed filter is 400, and a card
 * keeps its reviewed fields.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontCatalogFiltersV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_catalog_filters_v12_p12a';
  if (!shouldRun(id, 'v12', 'phase12', 'storefront', 'catalog', 'security')) return results;

  const name = 'v12 phase 12a: the site lists filter by shown price, stock, sale, colour and material, count each choice under the other filters, refuse a malformed filter and send only the reviewed fields';
  const tStart = Date.now();
  const itemIds: number[] = [];
  const saleIds: number[] = [];
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const as = (s: Session) => ({
      get: (url: string) => request(app).get(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
    });
    const erp = as(await getAdminSession());
    const tag = String(Date.now()).slice(-7);
    const wrong: string[] = [];

    const retailList = `تکی فیلتر ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = 'titles' in current ? current.titles : [];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify([...strategies, retailList]) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify([...strategies, retailList]) } });
    invalidateSettingsCache();
    const base = (await erp.get('/api/storefront/settings')).body.data;
    const on = await erp.put('/api/storefront/settings', {
      cardNumber: '', cardHolder: '', bankName: '', iban: '', freeShippingThreshold: '', reservationHours: 24, retailPriceList: retailList,
      wholesalePriceList: '', lowStockThreshold: 3, stockDisplay: 'status', warehouseCode: '', whatsappNumber: '', whatsappEnabled: false,
      enabled: true, ordersEnabled: false, treasuryAccountId: 0, openOrdersPerPhone: 3, version: base.version,
    });
    if (on.status !== 200) throw new Error(`turning the site on: ${on.status} ${JSON.stringify(on.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    const site = (url: string) => request(app).get(`/api/storefront/v1${url}`).set('Authorization', `Bearer ${apiKey}`);

    // three items: a blue silver earring in stock, a green silver earring out of stock, a blue brass necklace in stock
    const rows = [
      { code: `FL-1-${tag}`, category: `گوشواره ${tag}`, color: 'آبی', material: 'نقره', price: '5000000', stock: 10 },
      { code: `FL-2-${tag}`, category: `گوشواره ${tag}`, color: 'سبز', material: 'نقره', price: '12000000', stock: 0 },
      { code: `FL-3-${tag}`, category: `گردنبند ${tag}`, color: 'آبی', material: 'برنج', price: '30000000', stock: 10 },
    ];
    const slugs: string[] = [];
    for (const [n, row] of rows.entries()) {
      const made = await createTestItem({
        name: `قطعهٔ فیلتر ${tag} ${n + 1}`, code: row.code, category: row.category, color: row.color, material: row.material, currentStock: row.stock,
      });
      itemIds.push(made.id);
      await orm.insert(itemPrices).values({ itemId: made.id, title: retailList, price: money(row.price), currency: 'IRR' });
      const slug = `filter-${n + 1}-${tag}`;
      slugs.push(slug);
      const saved = await erp.put(`/api/storefront/products/${made.id}`, { published: true, slug, seoTitle: '', seoDescription: '', sortOrder: n, version: 0 });
      if (saved.status !== 200) throw new Error(`publishing ${row.code}: ${saved.status} ${JSON.stringify(saved.body)}`);
    }
    const q = `q=${encodeURIComponent(`فیلتر ${tag}`)}`;
    const list = async (more: string) => {
      forgetOnSale();
      const res = await site(`/products?${q}${more}`);
      return { status: res.status, body: res.body as { data?: Body[]; total?: number; filters?: Body }, slugs: ((res.body.data ?? []) as Body[]).map(c => c.slug) };
    };
    const want = (label: string, got: unknown[], expected: string[]) => {
      if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push(`${label}: ${JSON.stringify(got)}, not ${JSON.stringify(expected)}`);
    };

    // 1) no filter: all three (site design piece 7: in «پیشنهاد ما» the one out of stock last), and no `filters` unless asked
    const plain = await list('');
    want('no filter', plain.slugs, [slugs[0], slugs[2], slugs[1]]);
    if ('filters' in plain.body) wrong.push('the filters were answered without facets=1');

    // 2) each filter alone and together
    want('in stock', (await list('&in_stock=1')).slugs, [slugs[0], slugs[2]]);
    want('price 5,000,000 to 12,000,000 rials', (await list('&min_price=5000000&max_price=12000000')).slugs, [slugs[0], slugs[1]]);
    want('from 12,000,001 rials', (await list('&min_price=12000001')).slugs, [slugs[2]]);
    want('blue', (await list(`&color=${encodeURIComponent('آبی')}`)).slugs, [slugs[0], slugs[2]]);
    want('silver and in stock', (await list(`&material=${encodeURIComponent('نقره')}&in_stock=1`)).slugs, [slugs[0]]);
    want('on sale (none today)', (await list('&on_sale=1')).slugs, []);
    want('a category with a colour', (await list(`&category=${encodeURIComponent(`گوشواره ${tag}`)}&color=${encodeURIComponent('سبز')}`)).slugs, [slugs[1]]);

    // 3) the counts: each group under the others, and exactly the reviewed fields
    const counted = await list(`&color=${encodeURIComponent('آبی')}&facets=1`);
    const filters = counted.body.filters as {
      categories?: Body[]; colors?: Body[]; materials?: Body[]; inStock?: number; onSale?: number; price?: Body | null;
    } | undefined;
    const keys = (value: unknown) => Object.keys((value ?? {}) as Body).sort().join(',');
    if (keys(filters) !== 'categories,collections,colors,inStock,materials,onSale,price') wrong.push(`filters fields: ${keys(filters)}`);
    if (keys(filters?.price) !== 'max,min') wrong.push(`price fields: ${keys(filters?.price)}`);
    if (JSON.stringify(filters?.colors) !== JSON.stringify([{ name: 'آبی', count: 2 }, { name: 'سبز', count: 1 }])) wrong.push(`colour counts: ${JSON.stringify(filters?.colors)}`);
    if (JSON.stringify(filters?.materials) !== JSON.stringify([{ name: 'برنج', count: 1 }, { name: 'نقره', count: 1 }])) wrong.push(`material counts: ${JSON.stringify(filters?.materials)}`);
    if (filters?.inStock !== 2 || filters?.onSale !== 0) wrong.push(`stock and sale counts: ${filters?.inStock} ${filters?.onSale}`);
    if (JSON.stringify(filters?.price) !== JSON.stringify({ min: '5000000', max: '30000000' })) wrong.push(`price range: ${JSON.stringify(filters?.price)}`);
    // a card keeps exactly its reviewed fields (storefrontBaseV11Tests)
    const card = counted.body.data?.[0];
    if (keys(card) !== 'category,collections,compareAtPrice,cover,discountPercent,hover,name,retailPrice,saleEndsOn,sku,slug,stock') wrong.push(`card fields: ${keys(card)}`);

    // 4) a malformed filter is refused, not read as no filter
    for (const bad of ['&min_price=abc', '&max_price=-5', '&min_price=1.5', '&in_stock=2', '&on_sale=true', '&facets=yes', `&color=${'ب'.repeat(101)}`]) {
      const res = await site(`/products?${q}${bad}`);
      if (res.status !== 400) wrong.push(`${bad}: ${res.status}, not 400`);
    }

    // 5) a retail sale today: «only on sale» finds it, and the price range reads its sale price (30,000,000 at 50% shows 15,000,000)
    const today = await businessTodayIsoDate();
    const sale = await erp.post('/api/storefront/sales', {
      title: `حراج فیلتر ${tag}`, percent: 50, scope: 'items', itemIds: [itemIds[2]], category: '', collection: '', groupIds: [],
      startsOn: today, endsOn: today, isActive: true,
    });
    if (sale.status !== 201) throw new Error(`a sale: ${sale.status} ${JSON.stringify(sale.body)}`);
    saleIds.push(Number(sale.body.data.id));
    want('on sale', (await list('&on_sale=1')).slugs, [slugs[2]]);
    want('the sale price in the range', (await list('&min_price=14000000&max_price=16000000')).slugs, [slugs[2]]);
    want('the price before the sale out of the range', (await list('&min_price=29000000')).slugs, []);
    const withSale = (await list('&facets=1')).body.filters as { onSale?: number; price?: Body | null } | undefined;
    if (withSale?.onSale !== 1 || JSON.stringify(withSale?.price) !== JSON.stringify({ min: '5000000', max: '15000000' })) {
      wrong.push(`the counts with a sale: ${JSON.stringify(withSale)}`);
    }

    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: wrong.length === 0, durationMs: Date.now() - tStart,
      error: wrong.length > 0 ? wrong.join(' | ') : undefined,
      details: 'the price range read the shown price with both bounds kept, «only in stock» read the site warehouse, colour, material and category narrowed together, the counts of each group were taken under the other filters with exactly the reviewed fields, a card kept its fields, and malformed filters were 400; a retail sale was found by «only on sale» and by its sale price',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? err.message : String(err),
    }));
  } finally {
    if (saleIds.length > 0) await orm.delete(storefrontSales).where(inArray(storefrontSales.id, saleIds)).catch(() => undefined);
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
