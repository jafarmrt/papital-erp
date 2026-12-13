import request from 'supertest';
import { createHash } from 'node:crypto';
import { eq, inArray, like, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { appSettings, itemPrices, items, mediaAssets, mediaSections, storefrontProducts } from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { money } from '../../lib/money.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';

/**
 * Site design piece 7 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §4.7), on real Express routes and PostgreSQL: in
 * «پیشنهاد ما» (the catalog's default order) the items out of stock come after the rest, each part in the shop's order,
 * while the newest and price orders, the count and the pages stay as they were; and a card carries the item's second
 * photo (`hover`), on the list and on the product page, null with one photo.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontCardOrderV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_card_order_v12_design7';
  if (!shouldRun(id, 'v12', 'design', 'storefront', 'catalog', 'security')) return results;

  const name = 'site design piece 7: the default order lists the items out of stock last, other orders unchanged, and a card carries its second photo';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  let sectionId: number | null = null;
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
    const retailList = `تکی ترتیب کارت ${tag}`;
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
    let ip = 10;
    const site = (url: string) => request(app).get(`/api/storefront/v1${url}`)
      .set('X-Forwarded-For', '10.46.1.1').set('X-Storefront-Client-IP', `10.46.0.${ip++}`).set('Authorization', `Bearer ${apiKey}`);

    // the shop's order P, Q, R, S; P out of stock and the cheapest, S out of stock; Q few left; R in stock
    const plan = [['P', 0, '1000000'], ['Q', 2, '3000000'], ['R', 50, '2000000'], ['S', 0, '4000000']] as const;
    const slugOf: Record<string, string> = {};
    for (const [n, [letter, units, price]] of plan.entries()) {
      const item = await createTestItem({ name: `انگشتر ترتیب ${letter} ${tag}`, code: `SF-CO${letter}-${tag}`, stocks: units > 0 ? { '': units } : { '': 0 } });
      itemIds.push(item.id);
      slugOf[letter] = `card-order-${letter.toLowerCase()}-${tag}`;
      await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money(price), currency: 'IRR' });
      const res = await erp.put(`/api/storefront/products/${item.id}`, { published: true, slug: slugOf[letter], seoTitle: '', seoDescription: '', sortOrder: n + 1, version: 0 });
      if (res.status !== 200) throw new Error(`putting ${letter} on the site: ${res.status} ${JSON.stringify(res.body)}`);
    }
    forgetOnSale();
    const letters = (body: Body) => ((body.data ?? []) as Body[]).map(card => Object.entries(slugOf).find(([, slug]) => slug === card.slug)?.[0] ?? '?').join('');
    const list = async (query: string) => (await site(`/products?q=${encodeURIComponent(tag)}${query}`)).body as Body;

    // 1) «پیشنهاد ما»: those a buyer can take (Q few left, R) in the shop's order, then P and S
    const shop = await list('');
    if (letters(shop) !== 'QRPS' || shop.total !== 4) wrong.push(`the shop's order: ${letters(shop)} of ${shop.total}`);
    const pageTwo = await list('&limit=3&page=2');
    if (letters(pageTwo) !== 'S' || pageTwo.total !== 4) wrong.push(`the second page: ${letters(pageTwo)} of ${pageTwo.total}`);
    if (letters(await list('&in_stock=1')) !== 'QR') wrong.push('only in stock');
    // 2) the other orders are as they were
    if (letters(await list('&sort=price_asc')) !== 'PRQS') wrong.push(`cheapest first: ${letters(await list('&sort=price_asc'))}`);
    if (letters(await list('&sort=price_desc')) !== 'SQRP') wrong.push('dearest first');
    if (letters(await list('&sort=newest')) !== 'SRQP') wrong.push('newest first');
    // site review fix 4a: «تازه‌ترین» is by when the item came on the site, not by its number: P (the oldest item) put on
    // the site last comes first
    await orm.update(storefrontProducts).set({ createdAt: sql`now() + interval '1 hour'` }).where(eq(storefrontProducts.itemId, itemIds[0]));
    forgetOnSale();
    if (letters(await list('&sort=newest')) !== 'PSRQ') wrong.push(`newest by its time on the site: ${letters(await list('&sort=newest'))}`);

    // 3) a second photo: Q has three (the cover marked, then the library order), R one, P none
    const [section] = await orm.insert(mediaSections).values({ kind: 'custom', title: `عکس‌های ترتیب کارت ${tag}` }).returning({ id: mediaSections.id });
    sectionId = section.id;
    const sha = (n: string) => createHash('sha256').update(`card-order-${tag}-${n}`).digest('hex');
    const photo = (itemId: number, n: string, sortOrder: number, isCover = 0) => ({
      sectionId: section.id, itemId, kind: 'image', title: n === 'q1' ? '' : `عکس ${n}`, mimeType: 'image/jpeg', sizeBytes: 100,
      sha256: sha(n), width: 800, height: 1000, lightBytes: 4, thumbBytes: 4, sortOrder, isCover,
    });
    await orm.insert(mediaAssets).values([photo(itemIds[1], 'q1', 1), photo(itemIds[1], 'q2', 2), photo(itemIds[1], 'q3', 3, 1), photo(itemIds[2], 'r1', 1)]);
    const cards = ((await list('')).data ?? []) as Array<Body & { cover?: Body | null; hover?: Body | null }>;
    const q = cards.find(card => card.slug === slugOf.Q);
    const r = cards.find(card => card.slug === slugOf.R);
    const p = cards.find(card => card.slug === slugOf.P);
    // the cover is the marked one (q3); the second the first of the library order (q1); a photo with no title is named by the item
    if (q?.cover?.sha256 !== sha('q3') || q?.hover?.sha256 !== sha('q1') || q?.hover?.alt !== `انگشتر ترتیب Q ${tag}`) wrong.push(`Q's photos: ${JSON.stringify([q?.cover, q?.hover])}`);
    if (r?.cover?.sha256 !== sha('r1') || r?.hover !== null) wrong.push(`one photo: ${JSON.stringify(r?.hover)}`);
    if (p?.cover !== null || p?.hover !== null) wrong.push(`no photo: ${JSON.stringify([p?.cover, p?.hover])}`);
    const keys = Object.keys(q?.hover ?? {}).sort().join(',');
    if (keys !== 'alt,height,isCover,sha256,width') wrong.push(`the second photo's fields: ${keys}`);
    const detail = (await site(`/products/${slugOf.Q}`)).body.data as Body & { hover?: Body; images?: Body[] };
    if (detail?.hover?.sha256 !== sha('q1') || (detail?.images ?? [])[1]?.sha256 !== sha('q1')) wrong.push(`the product page's second photo: ${JSON.stringify(detail?.hover)}`);

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: ((told: string) => (wrong.length > 0 && told !== wrong.join('; ') ? `${wrong.join('; ')}; ${told}` : told))(err instanceof Error ? err.message : String(err)),
    }));
  } finally {
    if (sectionId !== null) {
      await orm.delete(mediaAssets).where(eq(mediaAssets.sectionId, sectionId)).catch(() => undefined);
      await orm.delete(mediaSections).where(eq(mediaSections.id, sectionId)).catch(() => undefined);
    }
    if (itemIds.length > 0) {
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
    for (const saved of savedSettings) await orm.insert(appSettings).values(saved).onConflictDoUpdate({ target: appSettings.key, set: { value: saved.value } }).catch(() => undefined);
    if (savedStrategies[0]) await orm.update(appSettings).set({ value: savedStrategies[0].value }).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    invalidateSettingsCache();
    forgetOnSale();
  }
  return results;
}
