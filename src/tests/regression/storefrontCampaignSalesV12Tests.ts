import request from 'supertest';
import { eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { appSettings, itemPrices, items, storefrontCampaigns, storefrontProducts, storefrontSales } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';

/**
 * v12 phase 11c (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.5; migration 0048), on real Express routes and PostgreSQL:
 * a «صفحهٔ ویژه» that goes with a sale. A page may name a sale (one not removed: 422 otherwise) and may take its items
 * from it (source `sale`: a sale is then required and a discount code refused, since a code never works on sale items;
 * the database's own check holds the same). The Storefront API says the page's sale as only its percent and last day,
 * and only while the sale is on and inside its days; a page of a sale's items shows the items it covers that are on the
 * site (the sale's chosen items in their order, else the shop's order), and none once the sale is removed. A page keeps
 * a sale removed since when only its texts change.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontCampaignSalesV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_campaign_sales_v12_p11c';
  if (!shouldRun(id, 'v12', 'phase11', 'storefront', 'sales', 'campaigns', 'security')) return results;

  const name = 'v12 phase 11c: a campaign page may name a sale not removed and take its items from it (no code then, also in the database), the site sees only the live sale\'s percent and last day, the sale\'s items on the site in its order, and none once the sale is removed, and a page keeps a removed sale while only its texts change';
  const tStart = Date.now();
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  const saleIds: number[] = [];
  const campaignIds: number[] = [];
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
    const wrong: string[] = [];
    const keys = (value: unknown) => Object.keys(value ?? {}).sort().join(',');

    // the site on, with a key and a retail list
    const retailList = `تکی صفحهٔ حراج ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = [...('titles' in current ? current.titles : []), retailList];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify(strategies) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify(strategies) } });
    invalidateSettingsCache();
    const base = (await erp.get('/api/storefront/settings')).body.data;
    const on = await erp.put('/api/storefront/settings', {
      cardNumber: '', cardHolder: '', bankName: '', iban: '', freeShippingThreshold: '', reservationHours: 24, retailPriceList: retailList,
      wholesalePriceList: '', lowStockThreshold: 3, stockDisplay: 'status', warehouseCode: '', whatsappNumber: '', whatsappEnabled: false,
      enabled: true, ordersEnabled: false, treasuryAccountId: 0, openOrdersPerPhone: 3, version: base.version,
    });
    if (on.status !== 200) throw new Error(`turning the site on: ${on.status} ${JSON.stringify(on.body)}`);
    const made = await erp.post('/api/storefront/api-key');
    const apiKey = String(made.body.data?.apiKey ?? '');
    const site = (url: string) => request(app).get(url).set('Authorization', `Bearer ${apiKey}`);

    // three items on the site (two of a collection) and a fourth of the collection that is not
    const collection = `حراج صفحه ${tag}`;
    const slugs: string[] = [];
    for (const n of [1, 2, 3, 4]) {
      const item = await createTestItem({ name: `دستبند صفحهٔ حراج ${n} ${tag}`, code: `SCS-${n}-${tag}`, collections: n === 3 ? [] : [collection] });
      itemIds.push(item.id);
      await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money(String(n * 1_000_000)), currency: 'IRR' });
      const slug = `sale-page-${n}-${tag}`;
      slugs.push(slug);
      if (n === 4) continue;
      const pub = await erp.put(`/api/storefront/products/${item.id}`, { published: true, slug, seoTitle: '', seoDescription: '', sortOrder: n, version: 0 });
      if (pub.status !== 200) throw new Error(`publish: ${pub.status} ${JSON.stringify(pub.body)}`);
    }

    // the sales: 20% on chosen items (the third, the fourth, the first, in that order), 30% on the collection, one off, one removed
    const today = await businessTodayIsoDate();
    const ends = new Date(Date.parse(`${today}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
    const saleTitle = `نام درونی حراج صفحه ${tag}`;
    const insertSale = async (values: Partial<typeof storefrontSales.$inferInsert>) => {
      const [row] = await orm.insert(storefrontSales).values({
        title: saleTitle, percent: 20, scope: 'items', itemIds: [itemIds[2], itemIds[3], itemIds[0]], category: '', collection: '', groupIds: [],
        startsOn: today, endsOn: ends, isActive: 1, ...values,
      }).returning({ id: storefrontSales.id });
      saleIds.push(row.id);
      return row.id;
    };
    const chosenSale = await insertSale({});
    const collectionSale = await insertSale({ percent: 30, scope: 'collection', itemIds: [], collection });
    const offSale = await insertSale({ percent: 40, isActive: 0 });
    const removedSale = await insertSale({ percent: 50, isActive: 0, isDeleted: 1 });
    forgetOnSale();

    // 1) what the ERP offers and refuses
    const view = await erp.get('/api/storefront/campaigns');
    const offered = (view.body.data?.sales ?? []) as Body[];
    const offeredOf = (saleId: number) => offered.find(s => s.id === saleId);
    if (view.status !== 200 || offeredOf(chosenSale)?.status !== 'live' || offeredOf(offSale)?.status !== 'off' || offeredOf(removedSale)
      || keys(offeredOf(chosenSale)) !== 'endsOn,id,percent,status,title') {
      wrong.push(`the sales a page may take: ${view.status} ${JSON.stringify(offered.filter(s => saleIds.includes(Number(s.id))))}`);
    }
    const page: Body = {
      slug: `sale-page-${tag}`, title: 'حراج زمستان', summary: 'کالاهای حراج', body: '', heroAssetId: null, source: 'sale', collection: '', itemIds: [],
      saleId: chosenSale, discountCode: '', startsOn: '', endsOn: '', homeBanner: true, isActive: true, countdown: false, facts: [], partsPageId: null, partsFirst: false, listTitle: '',
    };
    const refusals: Array<[string, Body, string]> = [
      ['a page of a sale without one', { saleId: null }, 'STOREFRONT_CAMPAIGN_SALE_INVALID'],
      ['a page of a sale with a code', { discountCode: 'ANY' }, 'STOREFRONT_CAMPAIGN_CODE_ON_SALE'],
      ['an unknown sale', { saleId: 2_000_000_000 }, 'STOREFRONT_CAMPAIGN_SALE_INVALID'],
      ['a removed sale', { saleId: removedSale }, 'STOREFRONT_CAMPAIGN_SALE_INVALID'],
    ];
    for (const [what, change, errorCode] of refusals) {
      const res = await erp.post('/api/storefront/campaigns', { ...page, ...change });
      if (res.status !== 422 || res.body.code !== errorCode) wrong.push(`${what}: ${res.status} ${res.body.code}`);
    }
    const notNumber = await erp.post('/api/storefront/campaigns', { ...page, saleId: 'one' });
    if (notNumber.status !== 400) wrong.push(`a sale that is not a number: ${notNumber.status} ${notNumber.body.code}`);
    const { saleId: _left, ...withoutSale } = page;
    const unsaid = await erp.post('/api/storefront/campaigns', { ...withoutSale, source: 'collection', collection });
    if (unsaid.status !== 400) wrong.push(`a save that leaves the sale out (it would drop it unasked): ${unsaid.status} ${unsaid.body.code}`);
    let dbRefused = false;
    try {
      await orm.insert(storefrontCampaigns).values({ slug: `sale-db-${tag}`, title: 'بی حراج', source: 'sale', collection: '', itemIds: [], saleId: null, discountCode: '' });
    } catch {
      dbRefused = true;
    }
    if (!dbRefused) wrong.push('the database kept a page of a sale without one');

    // 2) the pages: one of the chosen sale's items, one of the collection's sale, one of a collection with a sale that is off
    const create = async (body: Body) => {
      const res = await erp.post('/api/storefront/campaigns', body);
      if (res.status !== 201) throw new Error(`create page: ${res.status} ${JSON.stringify(res.body)}`);
      campaignIds.push(Number(res.body.data.id));
      return res.body.data as Body;
    };
    const chosenPage = await create(page);
    if (chosenPage.saleId !== chosenSale || chosenPage.discountCode !== '') wrong.push(`the kept page: ${JSON.stringify(chosenPage)}`);
    await create({ ...page, slug: `sale-page-c-${tag}`, saleId: collectionSale, homeBanner: false });
    await create({ ...page, slug: `sale-page-o-${tag}`, source: 'collection', collection, saleId: offSale, homeBanner: false });

    const publicPage = async (slug: string) => {
      const res = await site(`/api/storefront/v1/campaigns/${slug}`);
      return { status: res.status, data: (res.body.data ?? {}) as Body, text: JSON.stringify(res.body) };
    };
    const slugsOf = (data: Body) => ((data.products ?? []) as Body[]).map(p => p.slug).join(',');
    const one = await publicPage(`sale-page-${tag}`);
    if (one.status !== 200 || keys(one.data.sale) !== 'endsOn,percent' || (one.data.sale as Body).percent !== 20 || (one.data.sale as Body).endsOn !== ends) {
      wrong.push(`the page's sale on the site: ${one.status} ${JSON.stringify(one.data.sale)}`);
    }
    if (slugsOf(one.data) !== [slugs[2], slugs[0]].join(',')) wrong.push(`the chosen sale's items on the site in its order: ${slugsOf(one.data)}`);
    if (one.text.includes(saleTitle) || one.text.includes('saleId') || one.text.includes('groupIds')) wrong.push(`the sale's name, id or groups reached the site: ${one.text}`);
    const listed = ((await site('/api/storefront/v1/campaigns')).body.data ?? []) as Body[];
    const banner = listed.find(c => c.slug === `sale-page-${tag}`);
    if ((banner?.sale as Body | undefined)?.percent !== 20 || JSON.stringify(listed).includes(saleTitle)) wrong.push(`the page's sale in the list: ${JSON.stringify(banner)}`);
    const byCollection = await publicPage(`sale-page-c-${tag}`);
    if ((byCollection.data.sale as Body | undefined)?.percent !== 30 || slugsOf(byCollection.data) !== [slugs[0], slugs[1]].join(',')) {
      wrong.push(`the collection sale's page: ${JSON.stringify(byCollection.data.sale)} ${slugsOf(byCollection.data)}`);
    }
    const offPage = await publicPage(`sale-page-o-${tag}`);
    if (offPage.status !== 200 || offPage.data.sale !== null || slugsOf(offPage.data) !== [slugs[0], slugs[1]].join(',')) {
      wrong.push(`a page whose sale is off: ${JSON.stringify(offPage.data.sale)} ${slugsOf(offPage.data)}`);
    }

    // 2b) site design piece 10: the countdown counts to the end of the sale's last Tehran day while the sale is on, else to the
    // page's own; off, it counts to nothing; and the page's «کارت خبر» go out as written, nothing else of them
    const endOfTehranDay = (day: string) => new Date(Date.parse(`${day}T00:00:00+03:30`) + 86_400_000).toISOString();
    const pageEnds = new Date(Date.parse(`${ends}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
    const facts = [{ icon: 'clock', title: 'آخرین روز سفارش', text: 'تا این روز می‌رسد' }, { icon: 'gift', title: 'آمادهٔ هدیه', text: '' }];
    const countdownRefusals: Array<[string, Body, number, string]> = [
      ['a countdown with no last day and no sale', { source: 'collection', collection, saleId: null, countdown: true }, 422, 'STOREFRONT_CAMPAIGN_COUNTDOWN_NO_END'],
      ['a fourth card', { facts: [...facts, ...facts] }, 422, 'STOREFRONT_CAMPAIGN_FACTS_INVALID'],
      ['a card of an unknown icon', { facts: [{ icon: 'rocket', title: 'x', text: '' }] }, 422, 'STOREFRONT_CAMPAIGN_FACTS_INVALID'],
      ['a card with a field of its own', { facts: [{ ...facts[0], href: '/x' }] }, 400, ''],
      ['a countdown that is not yes or no', { countdown: 1 }, 400, ''],
    ];
    for (const [what, change, status, errorCode] of countdownRefusals) {
      const res = await erp.post('/api/storefront/campaigns', { ...page, slug: `sale-page-cdx-${tag}`, homeBanner: false, ...change });
      if (res.status !== status || (errorCode && res.body.code !== errorCode)) wrong.push(`${what}: ${res.status} ${res.body.code}`);
    }
    // the database refuses them too, by its own checks (23514), whatever the server does
    const checkRefuses = async (what: string, values: Partial<typeof storefrontCampaigns.$inferInsert>) => {
      try {
        await orm.insert(storefrontCampaigns).values({ slug: `sale-db-cd-${tag}`, title: 'بررسی', source: 'collection', collection, itemIds: [], saleId: null, discountCode: '', ...values });
        wrong.push(`the database kept ${what}`);
      } catch (error) {
        const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
        if (code !== '23514') wrong.push(`${what}: refused for another reason (${String(code)})`);
      }
    };
    await checkRefuses('a countdown with no last day and no sale', { countdown: 1 });
    await checkRefuses('a countdown flag that is not 0 or 1', { countdown: 2, saleId: chosenSale });
    await checkRefuses('four cards', { facts: [...facts, ...facts] as never });
    await checkRefuses('cards that are no list', { facts: { icon: 'clock' } as never });
    const counting = await create({ ...page, slug: `sale-page-cd-${tag}`, homeBanner: false, endsOn: pageEnds, countdown: true, facts });
    if (counting.countdown !== true || JSON.stringify(counting.facts) !== JSON.stringify(facts)) wrong.push(`the kept countdown and cards: ${JSON.stringify(counting)}`);
    await create({ ...page, slug: `sale-page-cdo-${tag}`, source: 'collection', collection, saleId: offSale, homeBanner: false, endsOn: pageEnds, countdown: true });
    const countingPage = await publicPage(`sale-page-cd-${tag}`);
    if (countingPage.data.countdownTo !== endOfTehranDay(ends) || countingPage.data.pageCountdownTo !== endOfTehranDay(pageEnds)
      || JSON.stringify(countingPage.data.facts) !== JSON.stringify(facts)) {
      wrong.push(`a page counting to its sale's end: ${JSON.stringify([countingPage.data.countdownTo, countingPage.data.pageCountdownTo, countingPage.data.facts])}`);
    }
    const countingListed = ((await site('/api/storefront/v1/campaigns')).body.data ?? []) as Body[];
    const countingSummary = countingListed.find(c => c.slug === `sale-page-cd-${tag}`);
    if (countingSummary?.countdownTo !== endOfTehranDay(ends) || 'facts' in (countingSummary ?? {})) wrong.push(`the counting page in the list: ${JSON.stringify(countingSummary)}`);
    // a sale that ends after the page: the countdown stops at the page's own end, when the page leaves the site
    const soonEnds = new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
    await create({ ...page, slug: `sale-page-cds-${tag}`, homeBanner: false, endsOn: soonEnds, countdown: true });
    const capped = await publicPage(`sale-page-cds-${tag}`);
    if (capped.data.countdownTo !== endOfTehranDay(soonEnds) || capped.data.pageCountdownTo !== endOfTehranDay(soonEnds)) {
      wrong.push(`a page that ends before its sale: ${JSON.stringify([capped.data.countdownTo, capped.data.pageCountdownTo])}`);
    }
    const countingOff = await publicPage(`sale-page-cdo-${tag}`);
    if (countingOff.data.countdownTo !== endOfTehranDay(pageEnds) || countingOff.data.pageCountdownTo !== endOfTehranDay(pageEnds)) {
      wrong.push(`a page whose sale is off counts to its own end: ${JSON.stringify([countingOff.data.countdownTo, countingOff.data.pageCountdownTo])}`);
    }
    if (one.data.countdownTo !== null || one.data.pageCountdownTo !== null || JSON.stringify(one.data.facts) !== '[]') {
      wrong.push(`a page without a countdown or cards: ${JSON.stringify([one.data.countdownTo, one.data.pageCountdownTo, one.data.facts])}`);
    }

    // 3) the chosen sale switched off: the page keeps its items without the sale's line; then removed: no items
    await orm.update(storefrontSales).set({ isActive: 0 }).where(eq(storefrontSales.id, chosenSale));
    forgetOnSale();
    const switchedOff = await publicPage(`sale-page-${tag}`);
    if (switchedOff.data.sale !== null || slugsOf(switchedOff.data) !== [slugs[2], slugs[0]].join(',')) {
      wrong.push(`the page once its sale was off: ${JSON.stringify(switchedOff.data.sale)} ${slugsOf(switchedOff.data)}`);
    }
    await orm.update(storefrontSales).set({ isDeleted: 1 }).where(eq(storefrontSales.id, chosenSale));
    forgetOnSale();
    const gone = await publicPage(`sale-page-${tag}`);
    if (gone.status !== 200 || gone.data.sale !== null || slugsOf(gone.data) !== '') wrong.push(`the page once its sale was removed: ${gone.status} ${slugsOf(gone.data)}`);

    // 4) a page keeps a sale removed since while only its texts change, but cannot be moved to one
    const kept = await erp.put(`/api/storefront/campaigns/${Number(chosenPage.id)}`, { ...page, title: 'حراج زمستان امسال', version: 1 });
    if (kept.status !== 200 || kept.body.data?.saleId !== chosenSale) wrong.push(`a text edit of a page whose sale was removed: ${kept.status} ${JSON.stringify(kept.body)}`);
    const moved = await erp.put(`/api/storefront/campaigns/${campaignIds[2]}`, { ...page, slug: `sale-page-o-${tag}`, source: 'collection', collection, saleId: chosenSale, homeBanner: false, version: 1 });
    if (moved.status !== 422 || moved.body.code !== 'STOREFRONT_CAMPAIGN_SALE_INVALID') wrong.push(`a page moved to a removed sale: ${moved.status} ${moved.body.code}`);
    // a page that keeps a removed sale cannot start taking its items from it
    const keptOnCollection = await erp.put(`/api/storefront/campaigns/${campaignIds[2]}`, { ...page, slug: `sale-page-o-${tag}`, source: 'collection', collection, saleId: offSale, homeBanner: false, version: 1 });
    if (keptOnCollection.status !== 200) wrong.push(`a text edit of a page of a collection: ${keptOnCollection.status} ${JSON.stringify(keptOnCollection.body)}`);
    await orm.update(storefrontSales).set({ isDeleted: 1 }).where(eq(storefrontSales.id, offSale));
    const toItsItems = await erp.put(`/api/storefront/campaigns/${campaignIds[2]}`, { ...page, slug: `sale-page-o-${tag}`, saleId: offSale, homeBanner: false, version: 2 });
    if (toItsItems.status !== 422 || toItsItems.body.code !== 'STOREFRONT_CAMPAIGN_SALE_INVALID') wrong.push(`a page turned to the items of its removed sale: ${toItsItems.status} ${toItsItems.body.code}`);

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'the ERP offered the sales not removed with their status; a page of a sale without one, with a code, or with an unknown or removed sale was 422 (a sale that is not a number 400), and the database refused a page of a sale without one; the site got the live sale as only its percent and last day (no name, id or groups), the chosen sale\'s items on the site in its order and the collection sale\'s in the shop\'s order, no sale for a page whose sale was off, the items without the sale once it was switched off and none once it was removed; a text edit kept the removed sale, a move to it or turning a page to the items of a removed sale it kept was 422, and a save that left the sale out was 400',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? `${err.message} ${err.stack ?? ''}` : String(err),
    }));
  } finally {
    if (campaignIds.length > 0) await orm.delete(storefrontCampaigns).where(inArray(storefrontCampaigns.id, campaignIds)).catch(() => undefined);
    await orm.delete(storefrontCampaigns).where(eq(storefrontCampaigns.slug, `sale-db-${tag}`)).catch(() => undefined);
    if (saleIds.length > 0) await orm.delete(storefrontSales).where(inArray(storefrontSales.id, saleIds)).catch(() => undefined);
    forgetOnSale();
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
  }
  return results;
}
