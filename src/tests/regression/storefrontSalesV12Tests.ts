import request from 'supertest';
import { and, desc, eq, inArray, like, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, appSettings, itemPrices, items, storefrontBuyerGroups, storefrontSales } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { SALES_MAX } from '../../lib/storefront/storefrontSaleRules.js';
import { liveSales } from '../../services/storefront/storefrontSales.service.js';

/**
 * v12 phase 11a (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.2; migration 0046), on real Express routes and PostgreSQL:
 * «حراج‌ها», the timed sales of the site, in the ERP. Before this piece the ERP had no sale. A sale is read with
 * `storefront.view` and changed only with `storefront.manage`; it is rebuilt from its known fields (only the field of its
 * scope is kept), its items, category, collection and groups must exist, both days are required, it starts as the form
 * says (the screen starts it off), every change is audited under its version, removing it is a soft delete, and there
 * are at most `SALES_MAX`. The list says where each stands today and on how many items of the site it falls;
 * `liveSales` (what pricing reads in phase 11b) gives only the ones on and inside their days. The table refuses a
 * percent, a scope or days the rules would not save.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontSalesV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_sales_v12_p11a';
  if (!shouldRun(id, 'v12', 'phase11', 'storefront', 'sales', 'money', 'security')) return results;

  const name = 'v12 phase 11a: a timed sale is changed only with storefront.manage under its version, rebuilt from its scope, checked against live items and groups, audited, soft-deleted and capped, and only the ones on and inside their days are live';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  const saleIds: number[] = [];
  let groupId = 0;
  let spareGroupId = 0;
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
      del: (url: string) => request(app).delete(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken),
    });
    const erp = as(await getAdminSession());
    const userWith = async (...permissions: string[]) => {
      const user = await createTestUser({ role: (await createTestRole({ permissions })).code });
      return as(await loginTestUserWithSession(app, user.username));
    };

    // the site on with a retail list; two items of one category and collection on the site, one item off it
    const retailList = `تکی حراج ${tag}`;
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
    const category = `گوشوارهٔ حراج ${tag}`;
    const collection = `کالکشن حراج ${tag}`;
    const made: Array<{ id: number }> = [];
    for (const n of [1, 2, 3]) {
      const item = await createTestItem({ name: `کالای حراج ${n} ${tag}`, code: `SL-${n}-${tag}` });
      await orm.update(items).set({ category, collections: [collection] }).where(eq(items.id, item.id));
      itemIds.push(item.id);
      made.push(item);
      if (n < 3) {
        await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money('1000000'), currency: 'IRR' });
        const published = await erp.put(`/api/storefront/products/${item.id}`, {
          published: true, slug: `sale-${n}-${tag}`, seoTitle: '', seoDescription: '', sortOrder: 1, version: 0,
        });
        if (published.status !== 200) throw new Error(`publishing item ${n}: ${published.status} ${JSON.stringify(published.body)}`);
      }
    }
    const [group] = await orm.insert(storefrontBuyerGroups).values({ code: `sale-${tag}`, title: `همکاران حراج ${tag}`, priceList: '' }).returning({ id: storefrontBuyerGroups.id });
    groupId = group.id;

    const today = await businessTodayIsoDate();
    const dayFrom = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    const sale = (over: Body = {}): Body => ({
      title: `حراج یلدا ${tag}`, percent: 20, scope: 'items', itemIds: [made[0].id], category: '', collection: '', groupIds: [],
      startsOn: today, endsOn: dayFrom(5), isActive: false, ...over,
    });
    const versions = new Map<number, number>();
    const create = async (body: Body) => {
      const res = await erp.post('/api/storefront/sales', body);
      if (res.status === 201) {
        saleIds.push(Number(res.body.data.id));
        versions.set(Number(res.body.data.id), Number(res.body.data.version));
      }
      return res;
    };
    const update = async (saleId: number, body: Body) => {
      const res = await erp.put(`/api/storefront/sales/${saleId}`, { ...body, version: versions.get(saleId) });
      if (res.status === 200) versions.set(saleId, Number(res.body.data.version));
      return res;
    };

    // 1) who may read and who may change
    const viewer = await userWith('storefront.view');
    const stranger = await userWith('site_content.view');
    const first = await create(sale());
    const saleId = Number(first.body.data?.id);
    const row = first.body.data as Body;
    if (first.status !== 201 || row.status !== 'off' || row.itemsOnSite !== 1 || row.version !== 1
      || JSON.stringify(row.items) !== JSON.stringify([{ itemId: made[0].id, code: `SL-1-${tag}`, name: `کالای حراج 1 ${tag}`, onSite: true, removed: false }])) {
      wrong.push(`a new sale: ${first.status} ${JSON.stringify(first.body).slice(0, 400)}`);
    }
    const access = [
      (await viewer.get('/api/storefront/sales')).status, (await stranger.get('/api/storefront/sales')).status,
      (await viewer.post('/api/storefront/sales', sale())).status, (await viewer.put(`/api/storefront/sales/${saleId}`, { ...sale(), version: 1 })).status,
      (await viewer.del(`/api/storefront/sales/${saleId}?version=1`)).status,
    ].join(',');
    if (access !== '200,403,403,403,403') wrong.push(`who may read and change: ${access}`);

    // 2) what cannot be saved is refused with its reason; a request with an unknown field never reaches the service
    const refusals: Array<[Body, string]> = [
      [sale({ percent: 0 }), 'STOREFRONT_SALE_PERCENT_INVALID'], [sale({ percent: 91 }), 'STOREFRONT_SALE_PERCENT_INVALID'],
      [sale({ endsOn: '' }), 'STOREFRONT_SALE_DATE_INVALID'], [sale({ startsOn: dayFrom(6) }), 'STOREFRONT_SALE_DATE_INVALID'],
      [sale({ itemIds: [] }), 'STOREFRONT_SALE_ITEMS_REQUIRED'], [sale({ itemIds: [2_000_000_000] }), 'STOREFRONT_SALE_ITEMS_REQUIRED'],
      [sale({ scope: 'category', category: `نیست ${tag}` }), 'STOREFRONT_SALE_CATEGORY_UNKNOWN'],
      [sale({ scope: 'collection', collection: `نیست ${tag}` }), 'STOREFRONT_SALE_COLLECTION_UNKNOWN'],
      [sale({ groupIds: [2_000_000_000] }), 'STOREFRONT_SALE_GROUP_INVALID'], [sale({ title: '  ' }), 'STOREFRONT_SALE_TITLE_INVALID'],
      // a character the table's CHECK refuses is refused by the rules first, with the title's own message; so is a half percent
      [sale({ title: `حراج\u0085${tag}` }), 'STOREFRONT_SALE_TITLE_INVALID'], [sale({ title: `حراج \u202e${tag}` }), 'STOREFRONT_SALE_TITLE_INVALID'],
      [sale({ percent: 12.5 }), 'STOREFRONT_SALE_PERCENT_INVALID'],
    ];
    for (const [body, code] of refusals) {
      const res = await create(body);
      if (res.status !== 422 || res.body.code !== code) wrong.push(`refusing ${code}: ${res.status} ${String(res.body.code)}`);
    }
    const extra = await create({ ...sale(), price: '1' });
    if (extra.status !== 400) wrong.push(`an unknown field: ${extra.status}`);

    // 3) only the field of its scope is kept; a category and a collection fall on the two items of the site
    const byCategory = await create(sale({ scope: 'category', category: ` ${category} `, collection: collection, itemIds: [made[1].id], groupIds: [groupId, groupId], isActive: true }));
    const categoryId = Number(byCategory.body.data?.id);
    const kept = byCategory.body.data as Body;
    if (byCategory.status !== 201 || kept.category !== category || kept.collection !== '' || JSON.stringify(kept.itemIds) !== '[]'
      || JSON.stringify(kept.groupIds) !== `[${groupId}]` || kept.itemsOnSite !== 2 || kept.status !== 'live') {
      wrong.push(`a category sale: ${byCategory.status} ${JSON.stringify(kept).slice(0, 400)}`);
    }
    const byCollection = await create(sale({ scope: 'collection', collection, isActive: true, startsOn: dayFrom(1), endsOn: dayFrom(2) }));
    const collectionId = Number(byCollection.body.data?.id);
    if (byCollection.status !== 201 || byCollection.body.data?.itemsOnSite !== 2 || byCollection.body.data?.status !== 'scheduled') {
      wrong.push(`a collection sale waiting for its day: ${byCollection.status} ${JSON.stringify(byCollection.body.data).slice(0, 300)}`);
    }

    // 4) an edit needs the version it was read at; a stale one is 409 and changes nothing
    const stale = await erp.put(`/api/storefront/sales/${saleId}`, { ...sale({ percent: 30 }), version: 99 });
    const edited = await update(saleId, sale({ percent: 30, scope: 'all', itemIds: [made[0].id], isActive: true }));
    if (stale.status !== 409 || edited.status !== 200 || edited.body.data?.percent !== 30 || edited.body.data?.version !== 2
      || JSON.stringify(edited.body.data?.itemIds) !== '[]' || edited.body.data?.status !== 'live') {
      wrong.push(`editing: stale ${stale.status}, edit ${edited.status} ${JSON.stringify(edited.body.data).slice(0, 300)}`);
    }

    // 4b) an item or a group removed after the sale was saved never blocks an edit (the sale can be turned off and the
    // removed one taken off), but a save never adds a removed item or group
    const [spare] = await orm.insert(storefrontBuyerGroups).values({ code: `sale-b-${tag}`, title: `گروه دوم ${tag}`, priceList: '' }).returning({ id: storefrontBuyerGroups.id });
    spareGroupId = spare.id;
    const withRefs = await create(sale({ itemIds: [made[0].id, made[2].id], groupIds: [groupId, spare.id], isActive: true }));
    const refsId = Number(withRefs.body.data?.id);
    await orm.update(storefrontBuyerGroups).set({ isDeleted: 1, isActive: 0 }).where(eq(storefrontBuyerGroups.id, spare.id));
    await orm.update(items).set({ isDeleted: 1 }).where(eq(items.id, made[2].id));
    const listedRefs = ((await erp.get('/api/storefront/sales')).body.data?.sales as Body[] | undefined ?? []).find(s => Number(s.id) === refsId);
    const turnedOff = await update(refsId, sale({ itemIds: [made[0].id, made[2].id], groupIds: [groupId, spare.id], isActive: false }));
    const tidied = await update(refsId, sale({ itemIds: [made[0].id], groupIds: [groupId], isActive: false }));
    const readdItem = await update(refsId, sale({ itemIds: [made[0].id, made[2].id], groupIds: [groupId] }));
    const readdGroup = await update(refsId, sale({ itemIds: [made[0].id], groupIds: [groupId, spare.id] }));
    const removedItem = (listedRefs?.items as Body[] | undefined)?.find(i => Number(i.itemId) === made[2].id);
    if (withRefs.status !== 201 || removedItem?.removed !== true || turnedOff.status !== 200 || tidied.status !== 200
      || readdItem.status !== 422 || readdItem.body.code !== 'STOREFRONT_SALE_ITEMS_REQUIRED' || readdGroup.status !== 422 || readdGroup.body.code !== 'STOREFRONT_SALE_GROUP_INVALID') {
      wrong.push(`references removed since: made ${withRefs.status}, listed ${JSON.stringify(removedItem)}, off ${turnedOff.status} ${String(turnedOff.body.code)}, tidied ${tidied.status}, re-adding an item ${readdItem.status} ${String(readdItem.body.code)}, a group ${readdGroup.status} ${String(readdGroup.body.code)}`);
    }

    // 5) what pricing reads: only the sales on and inside their days, with what it needs
    const ended = await create(sale({ isActive: true, startsOn: dayFrom(-5), endsOn: dayFrom(-1) }));
    if (ended.body.data?.status !== 'ended') wrong.push(`a sale past its days: ${JSON.stringify(ended.body.data?.status)}`);
    const mine = (await liveSales(orm, today)).filter(s => saleIds.includes(s.id));
    if (JSON.stringify(mine.map(s => s.id)) !== JSON.stringify([saleId, categoryId])
      || JSON.stringify(mine[1]) !== JSON.stringify({ id: categoryId, percent: 20, scope: 'category', itemIds: [], category, collection: '', groupIds: [groupId], endsOn: dayFrom(5) })) {
      wrong.push(`the live sales today: ${JSON.stringify(mine)}`);
    }
    const tomorrow = (await liveSales(orm, dayFrom(1))).filter(s => saleIds.includes(s.id)).map(s => s.id);
    if (JSON.stringify(tomorrow) !== JSON.stringify([saleId, categoryId, collectionId])) wrong.push(`the live sales tomorrow: ${JSON.stringify(tomorrow)}`);

    // 6) removing is a soft delete under the version, and a removed sale is never live
    const removedStale = await erp.del(`/api/storefront/sales/${categoryId}?version=99`);
    const removed = await erp.del(`/api/storefront/sales/${categoryId}?version=${versions.get(categoryId)}`);
    const [gone] = await orm.select().from(storefrontSales).where(eq(storefrontSales.id, categoryId));
    const listed = ((await erp.get('/api/storefront/sales')).body.data?.sales as Body[] | undefined ?? []).map(s => Number(s.id));
    if (removedStale.status !== 409 || removed.status !== 200 || gone?.isDeleted !== 1 || gone?.isActive !== 0 || listed.includes(categoryId)
      || (await liveSales(orm, today)).some(s => s.id === categoryId)) {
      wrong.push(`removing: stale ${removedStale.status}, remove ${removed.status}, row ${JSON.stringify(gone)}`);
    }

    // 7) every change is audited with who and what
    const audits = await orm.select().from(activityLogs).where(inArray(activityLogs.entityId, [`sale-${saleId}`, `sale-${categoryId}`])).orderBy(desc(activityLogs.id));
    const actions = (entityId: string) => audits.filter(a => a.entityId === entityId).map(a => a.action).reverse().join(',');
    if (actions(`sale-${saleId}`) !== 'CREATE,UPDATE' || actions(`sale-${categoryId}`) !== 'CREATE,DELETE' || audits.some(a => !a.username)
      || !JSON.stringify(audits.find(a => a.entityId === `sale-${saleId}` && a.action === 'UPDATE')?.details ?? '').includes('"percent":30')) {
      wrong.push(`the audit rows: ${actions(`sale-${saleId}`)} / ${actions(`sale-${categoryId}`)}`);
    }

    // 8) the table itself refuses what the rules would not save
    const refusedRows: Array<[string, Partial<typeof storefrontSales.$inferInsert>]> = [
      ['a percent above 90', { percent: 95 }], ['an empty items scope', { itemIds: [] }], ['an end before the start', { startsOn: dayFrom(2), endsOn: dayFrom(1) }],
      ['a category on an items sale', { category }], ['an unknown scope', { scope: 'brand' as 'all' }], ['a removed sale left on', { isDeleted: 1, isActive: 1 }],
    ];
    for (const [what, over] of refusedRows) {
      const inserted = await orm.insert(storefrontSales).values({
        title: `ردیف ${tag}`, percent: 10, scope: 'items', itemIds: [made[0].id], startsOn: today, endsOn: today, ...over,
      }).returning({ id: storefrontSales.id }).then(r => r, () => null);
      if (inserted) {
        saleIds.push(...inserted.map(r => r.id));
        wrong.push(`the table took ${what}`);
      }
    }

    // 9) there are at most SALES_MAX sales; a removed one makes room
    const liveCount = (await orm.select({ id: storefrontSales.id }).from(storefrontSales).where(eq(storefrontSales.isDeleted, 0))).length;
    const nearly = await orm.insert(storefrontSales).values(Array.from({ length: Math.max(0, SALES_MAX - 1 - liveCount) }, () => ({
      title: `پرکننده ${tag}`, percent: 10, scope: 'all' as const, startsOn: today, endsOn: today,
    }))).returning({ id: storefrontSales.id });
    saleIds.push(...nearly.map(r => r.id));
    // a save that comes while another holds the sales' lock waits, then counts what that one added: here the other
    // adds the last sale the cap allows, so the waiting save is refused (without the lock it would count 199 and pass)
    let waiting: Promise<request.Response> | null = null;
    await orm.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'storefront_sales'}))`);
      waiting = create(sale({ title: `هم‌زمان ${tag}` }));
      await new Promise(resolve => setTimeout(resolve, 400));
      const [last] = await tx.insert(storefrontSales).values({ title: `پرکننده آخر ${tag}`, percent: 10, scope: 'all', startsOn: today, endsOn: today })
        .returning({ id: storefrontSales.id });
      saleIds.push(last.id);
    });
    const waited = await (waiting as unknown as Promise<request.Response>);
    const afterTogether = (await orm.select({ id: storefrontSales.id }).from(storefrontSales).where(eq(storefrontSales.isDeleted, 0))).length;
    if (waited.status !== 422 || waited.body.code !== 'STOREFRONT_SALES_TOO_MANY' || afterTogether !== SALES_MAX) {
      wrong.push(`a save waiting on another at the cap: ${waited.status} ${String(waited.body.code)}, ${afterTogether} kept`);
    }
    const overCap = await create(sale());
    await orm.update(storefrontSales).set({ isDeleted: 1 }).where(eq(storefrontSales.id, nearly[0].id));
    const withRoom = await create(sale());
    if (overCap.status !== 422 || overCap.body.code !== 'STOREFRONT_SALES_TOO_MANY' || withRoom.status !== 201) {
      wrong.push(`one sale more than may be: ${overCap.status} ${String(overCap.body.code)}, after a removal ${withRoom.status}`);
    }

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: ((told: string) => (wrong.length > 0 && told !== wrong.join('; ') ? `${wrong.join('; ')}; ${told}` : told))(err instanceof Error ? err.message : String(err)),
    }));
  } finally {
    if (saleIds.length > 0) await orm.delete(storefrontSales).where(inArray(storefrontSales.id, saleIds)).catch(() => undefined);
    await orm.delete(storefrontSales).where(and(like(storefrontSales.title, `%${tag}`))).catch(() => undefined);
    if (groupId) await orm.delete(storefrontBuyerGroups).where(eq(storefrontBuyerGroups.id, groupId)).catch(() => undefined);
    if (spareGroupId) await orm.delete(storefrontBuyerGroups).where(eq(storefrontBuyerGroups.id, spareGroupId)).catch(() => undefined);
    await orm.delete(appSettings).where(like(appSettings.key, 'sf\\_%')).catch(() => undefined);
    if (savedSettings.length > 0) await orm.insert(appSettings).values(savedSettings).catch(() => undefined);
    if (savedStrategies.length > 0) {
      await orm.update(appSettings).set({ value: savedStrategies[0].value }).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    } else {
      await orm.delete(appSettings).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    }
    invalidateSettingsCache();
  }
  return results;
}
