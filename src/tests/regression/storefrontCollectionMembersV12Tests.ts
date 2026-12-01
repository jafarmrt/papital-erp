import request from 'supertest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, appSettings, itemPrices, items, storefrontProducts } from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { money } from '../../lib/money.js';

/**
 * Collections in bulk (owner request 2026-12-01, docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12) on real Express routes and
 * PostgreSQL. «کالکشن‌های سایت» reads the products of one collection (live products only, on the site or not, each
 * saying which) and searches the others to add, under `site_content.view`, with nothing of a product but what the
 * screen shows. `POST /api/media/collections/members` (the product card's keys) puts several products into one
 * collection and takes several out of it in one transaction: only that name moves, a product already as asked is left
 * alone, each changed item advances its version (a form open on the old one gets 409) and writes one «کالا» audit row,
 * and any refusal (a product with twenty collections, a product that is not a live product, a name that is not one
 * name) leaves every product as it was. Two requests at once on the same product lose nothing.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontCollectionMembersV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_collection_members_v12_s12';
  if (!shouldRun(id, 'v12', 'storefront', 'collections', 'media', 'security')) return results;

  const name = 'collections in bulk: the products of a collection are read by who may see the screen and moved in and out together, locked, versioned and audited, by who may edit the product card';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  try {
    const { getTestApp, getAdminSession, loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem, createTestRole, createTestUser } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const admin: Session = await getAdminSession();
    const as = (s: Session) => ({
      get: (url: string) => request(app).get(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
    });
    const erp = as(admin);
    const userWith = async (permissions: string[]) => as(await loginTestUserWithSession(app, (await createTestUser({ role: (await createTestRole({ permissions })).code })).username));

    // the site on, with a retail price list, so one product of the collection can be on it
    const retailList = `تکی گروهی ${tag}`;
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

    const collection = `ایرانشهر آزمون ${tag}`;
    const other = `فیروزه آزمون ${tag}`;
    const full = Array.from({ length: 20 }, (_, n) => `پر ${n} ${tag}`);
    const make = async (n: string, over: Parameters<typeof createTestItem>[0] = {}) => {
      const item = await createTestItem({ name: `گردنبند گروهی ${n} ${tag}`, code: `SF-CM${n}-${tag}`, ...over });
      itemIds.push(item.id);
      return item;
    };
    const onSite = await make('1', { collections: [collection, other] });
    const offSite = await make('2', { collections: [collection] });
    const crowded = await make('3', { collections: full });
    const plain = await make('4');
    const material = await make('5', { type: 'raw_material', collections: [collection] });
    const gone = await make('6', { collections: [collection], isDeleted: 1 });
    const cased = await make('7', { collections: [`Lotus ${tag}`] });
    await orm.insert(itemPrices).values({ itemId: onSite.id, title: retailList, price: money('4000000'), currency: 'IRR' });
    const published = await erp.put(`/api/storefront/products/${onSite.id}`, { published: true, slug: `collection-members-${tag}`, seoTitle: '', seoDescription: '', sortOrder: 1, version: 0 });
    if (published.status !== 200) throw new Error(`putting a product on the site: ${published.status} ${JSON.stringify(published.body)}`);

    const q = (n: string) => encodeURIComponent(n);
    const productsOf = (who: ReturnType<typeof as>, n = collection) => who.get(`/api/storefront/collections/products?name=${q(n)}`);
    const move = (who: ReturnType<typeof as>, body: Body) => who.post('/api/media/collections/members', { name: collection, add: [], remove: [], ...body });
    const row = async (itemId: number) => (await orm.select().from(items).where(eq(items.id, itemId)))[0];
    const audits = () => orm.select().from(activityLogs).where(and(eq(activityLogs.entity, 'کالا'), inArray(activityLogs.entityId, itemIds.map(String))));

    // 1) who may read and who may move
    const stranger = await userWith(['storefront.view']);
    const viewer = await userWith(['site_content.view']);
    const editor = await userWith(['products.edit']);
    const librarian = await userWith(['media.manage']);
    const doors = [
      (await productsOf(stranger)).status, (await stranger.get(`/api/storefront/collections/product-search?name=${q(collection)}`)).status,
      (await productsOf(viewer)).status, (await move(viewer, { add: [plain.id] })).status,
      (await stranger.get('/api/media/collections/names')).status, (await viewer.get('/api/media/collections/names')).status,
      (await request(app).get(`/api/storefront/collections/products?name=${q(collection)}`)).status, (await request(app).post('/api/media/collections/members').send({ name: collection, add: [plain.id], remove: [] })).status,
    ].join(',');
    if (doors !== '403,403,200,403,403,200,401,401') wrong.push(`the doors: ${doors}`);
    if ((await row(plain.id)).collections.length !== 0) wrong.push('a refused request changed a product');

    // 2) the products of the collection: live products only, by code, each saying whether it is on the site; nothing else of them
    const listed = (await productsOf(viewer)).body as { name?: string; data?: Body[]; more?: boolean };
    const told = (listed.data ?? []).map(r => `${String(r.itemId)}:${String(r.onSite)}:${String(r.collectionCount)}`).join('|');
    if (listed.name !== collection || listed.more !== false || told !== `${onSite.id}:true:2|${offSite.id}:false:1`) wrong.push(`the products of the collection: ${JSON.stringify(listed).slice(0, 400)}`);
    if (Object.keys(listed.data?.[0] ?? {}).sort().join(',') !== 'category,code,collectionCount,itemId,name,onSite,picture') wrong.push(`the fields of a product: ${Object.keys(listed.data?.[0] ?? {}).join(',')}`);
    // the search: live products not in it yet, by code or name (Arabic letters find Persian ones)
    const found = (await viewer.get(`/api/storefront/collections/product-search?name=${q(collection)}&q=${q(`گروهي`)}`)).body as { data?: Body[] };
    const foundIds = (found.data ?? []).map(r => Number(r.itemId)).filter(n => itemIds.includes(n)).sort((a, b) => a - b);
    if (foundIds.join(',') !== [crowded.id, plain.id, cased.id].sort((a, b) => a - b).join(',')) wrong.push(`the search: ${JSON.stringify(foundIds)}`);
    if ((found.data ?? []).find(r => r.itemId === crowded.id)?.collectionCount !== 20) wrong.push('the search does not tell a product with twenty collections');
    // a name written before these rules (holding «،») is still read; only a change refuses it (review of 12-1)
    const legacy = await make('8', { collections: [`قدیم، نو ${tag}`] });
    const legacyRead = await productsOf(viewer, `قدیم، نو ${tag}`);
    if (legacyRead.status !== 200 || legacyRead.body.data?.[0]?.itemId !== legacy.id) wrong.push(`reading an old name: ${legacyRead.status} ${JSON.stringify(legacyRead.body).slice(0, 200)}`);
    const names = ((await viewer.get('/api/media/collections/names')).body.data ?? []) as string[];
    if (!names.includes(collection) || !names.includes(other) || !names.includes(full[0])) wrong.push(`the names in use: ${names.filter(n => n.endsWith(tag)).join('|')}`);

    // 3) what is refused, and nothing moves for it
    const refusals: Array<[string, ReturnType<typeof as>, Body, number, string]> = [
      ['nothing chosen', editor, {}, 422, 'COLLECTION_MEMBERS_EMPTY'],
      ['one product both ways', editor, { add: [plain.id], remove: [plain.id] }, 422, 'COLLECTION_MEMBERS_OVERLAP'],
      ['a name of spaces', editor, { name: '   ', add: [plain.id] }, 422, 'COLLECTION_NAME_REQUIRED'],
      ['two names in one', editor, { name: `الف، ب ${tag}`, add: [plain.id] }, 422, 'COLLECTION_NAME_INVALID'],
      ['a name past its length', editor, { name: 'ب'.repeat(101), add: [plain.id] }, 422, 'COLLECTION_NAME_INVALID'],
      ['a raw material', editor, { add: [plain.id, material.id] }, 404, 'COLLECTION_MEMBER_NOT_FOUND'],
      ['a removed product', editor, { remove: [offSite.id, gone.id] }, 404, 'COLLECTION_MEMBER_NOT_FOUND'],
      ['a product with twenty collections', editor, { add: [plain.id, crowded.id], remove: [offSite.id] }, 422, 'COLLECTION_MEMBERS_ITEM_FULL'],
      ['a field the request does not have', editor, { add: [plain.id], isDeleted: 1 }, 400, 'VALIDATION_ERROR'],
      ['an id that is not a whole number', editor, { add: [1.5] }, 400, 'VALIDATION_ERROR'],
    ];
    for (const [what, who, body, status, code] of refusals) {
      const res = await move(who, body);
      if (res.status !== status || res.body.code !== code) wrong.push(`${what}: ${res.status} ${String(res.body.code)} ${String(res.body.error ?? res.body.message ?? '')}`);
    }
    if ((await row(plain.id)).collections.length !== 0 || !(await row(offSite.id)).collections.includes(collection) || (await row(offSite.id)).version !== offSite.version) {
      wrong.push('a refused request moved a product');
    }
    if ((await audits()).length !== 0) wrong.push(`audit rows after the refusals: ${(await audits()).length}`);

    // 4) in and out together: only that name moves, versions advance, one audit row each
    const moved = await move(editor, { add: [plain.id, onSite.id], remove: [offSite.id] });
    if (moved.status !== 200 || JSON.stringify(moved.body.data) !== JSON.stringify({ name: collection, added: 1, removed: 1, unchanged: 1 })) wrong.push(`the move: ${moved.status} ${JSON.stringify(moved.body)}`);
    const [p, o, s] = [await row(plain.id), await row(offSite.id), await row(onSite.id)];
    if (p.collections.join('|') !== collection || p.version !== plain.version + 1) wrong.push(`the added product: ${JSON.stringify(p.collections)} v${p.version}`);
    if (o.collections.length !== 0 || o.version !== offSite.version + 1) wrong.push(`the product taken out: ${JSON.stringify(o.collections)} v${o.version}`);
    if (s.collections.join('|') !== `${collection}|${other}` || s.version !== onSite.version) wrong.push(`the product already in it was changed: ${JSON.stringify(s.collections)} v${s.version}`);
    const rows = await audits();
    const said = rows.map(r => `${r.entityId}:${r.action}:${r.description}`).sort().join('|');
    const expected = [
      `${plain.id}:UPDATE:کالای «${plain.name}» (${plain.code}) به کالکشن «${collection}» افزوده شد`,
      `${offSite.id}:UPDATE:کالای «${offSite.name}» (${offSite.code}) از کالکشن «${collection}» برداشته شد`,
    ].sort().join('|');
    if (said !== expected) wrong.push(`the audit rows: ${said}`);
    // a form opened on the old version is told the product changed
    const stale = await editor.put(`/api/media/products/${plain.id}/info`, { version: plain.version, collections: [] });
    if (stale.status !== 409 || stale.body.code !== 'OCC_CONFLICT') wrong.push(`a form on the old version: ${stale.status} ${String(stale.body.code)}`);
    // the media library's key moves products too; a name in other letter case takes the spelling asked for
    const recased = await librarian.post('/api/media/collections/members', { name: `lotus ${tag}`, add: [cased.id], remove: [] });
    if (recased.status !== 200 || (await row(cased.id)).collections.join('|') !== `lotus ${tag}`) wrong.push(`a name in other letter case: ${recased.status} ${JSON.stringify((await row(cased.id)).collections)}`);
    // the audit row names the spelling it replaced (review of 12-1)
    const casedAudit = (await audits()).find(r => r.entityId === String(cased.id));
    if (!casedAudit?.description?.endsWith(`(به جای «Lotus ${tag}»)`)) wrong.push(`the audit of a recased name: ${String(casedAudit?.description)}`);

    // 5) two requests at once on the same products lose nothing
    const [first, second] = await Promise.all([
      move(editor, { add: [offSite.id, cased.id] }),
      editor.post('/api/media/collections/members', { name: other, add: [offSite.id, cased.id], remove: [] }),
    ]);
    const [o2, c2] = [await row(offSite.id), await row(cased.id)];
    if (first.status !== 200 || second.status !== 200 || [...o2.collections].sort().join('|') !== [collection, other].sort().join('|')
      || [...c2.collections].sort().join('|') !== [`lotus ${tag}`, collection, other].sort().join('|') || o2.version !== o.version + 2) {
      wrong.push(`two requests at once: ${first.status}/${second.status} ${JSON.stringify(o2.collections)} v${o2.version} ${JSON.stringify(c2.collections)}`);
    }

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: ((told: string) => (wrong.length > 0 && told !== wrong.join('; ') ? `${wrong.join('; ')}; ${told}` : told))(err instanceof Error ? err.message : String(err)),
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
    }
    invalidateSettingsCache();
  }
  return results;
}
