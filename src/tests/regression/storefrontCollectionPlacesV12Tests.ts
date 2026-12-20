import request from 'supertest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  activityLogs, appSettings, itemPrices, items, mediaAssets, mediaSections, storefrontCollections, storefrontPages, storefrontProducts, storefrontRedirects, storefrontSales,
} from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { keepOnSaleFor } from '../../services/storefront/storefrontOnSaleCache.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';
import { money } from '../../lib/money.js';

/**
 * Collections piece 12-3 (migration 0055, docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12.3) on real Express routes and
 * PostgreSQL: «نمایش در سایت» and «ترتیب نمایش» of «کالکشن‌های سایت». A collection kept off the site is never named to a
 * visitor (the facets, a list, its search and filters, a card, a product's page, the feed, the collection's words, its
 * page, its image, «کالکشن‌های دیگر», a link), while its products stay on the site and what is matched by the name (a
 * «صفحهٔ ویژه», a section of products) goes on; the site's lists of collections follow «ترتیب نمایش», then the name. A
 * save from a caller made before the piece keeps both; a change is audited; the CHECKs of the migration hold. A sale of
 * the hidden name still prices its items; a rename keeps the place, a merge keeps the place of the collection it joins; no
 * redirect leads to a hidden collection; a save is seen at once though the site's reads are kept a few seconds.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontCollectionPlacesV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_collection_places_v12_12_3';
  if (!shouldRun(id, 'v12', 'storefront', 'collections', 'migration', 'security')) return results;

  const name = 'collections piece 12-3: a collection kept off the site is never named to a visitor and the site lists the others by their order';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  const assetIds: number[] = [];
  const saleIds: number[] = [];
  const pageIds: number[] = [];
  const files: string[] = [];
  let sectionId = 0;
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem } = await import('../fixtures/factories.js');
    const { campaignCards } = await import('../../services/storefront/storefrontCatalog.service.js');
    const { siteLinkResolver } = await import('../../services/storefront/storefrontSiteLinkTargets.js');
    const app = await getTestApp();
    const admin: Session = await getAdminSession();
    const erp = {
      get: (url: string) => request(app).get(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
    };

    const retailList = `تکی جای کالکشن ${tag}`;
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
    const ours = (list: unknown) => (Array.isArray(list) ? list : []).map(f => String((f as Body).name)).filter(n => n.endsWith(tag));
    const facets = async () => ours((await site('/facets')).body.data?.collections);

    // four collections on the site; «پنهان» is carried by two items beside another collection of theirs
    const [kashi, firuze, lajvard, hidden] = [`کاشی جای ${tag}`, `فیروزه جای ${tag}`, `لاجورد جای ${tag}`, `پنهان جای ${tag}`];
    const plan: Array<[number, string[]]> = [[1, [kashi, hidden]], [2, [firuze]], [3, [lajvard, hidden]]];
    const slugs: string[] = [];
    for (const [n, collections] of plan) {
      const item = await createTestItem({ name: `گردنبند جای ${n} ${tag}`, code: `SF-PL${n}-${tag}`, collections });
      itemIds.push(item.id);
      await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money('2500000'), currency: 'IRR' });
      const slug = `collection-place-${n}-${tag}`;
      slugs.push(slug);
      const res = await erp.put(`/api/storefront/products/${item.id}`, { published: true, slug, seoTitle: '', seoDescription: '', sortOrder: n, version: 0 });
      if (res.status !== 200) throw new Error(`putting item ${n} on the site: ${res.status} ${JSON.stringify(res.body)}`);
    }

    // an image for each collection, so each may be one of «کالکشن‌های دیگر»
    const [section] = await orm.insert(mediaSections).values({ kind: 'custom', title: `عکس‌های جای کالکشن ${tag}` }).returning({ id: mediaSections.id });
    sectionId = section.id;
    const image = async (n: number) => {
      const sha256 = `${String(n).repeat(8)}${tag}`.padEnd(64, 'e').slice(0, 64);
      const [asset] = await orm.insert(mediaAssets).values({
        sectionId, kind: 'image', title: `عکس جای کالکشن ${n} ${tag}`, originalName: `collection-place-${n}.jpg`, mimeType: 'image/jpeg', sizeBytes: 1000,
        sha256, width: 2000, height: 860, lightBytes: 12, thumbBytes: 12,
      }).returning({ id: mediaAssets.id });
      assetIds.push(asset.id);
      for (const variant of ['light', 'thumb'] as const) {
        const file = mediaFilePath(sha256, variant, 'webp');
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, `webp-${variant}-${n}`);
        files.push(file);
      }
      return { id: asset.id, sha256 };
    };
    const images = [await image(1), await image(2), await image(3), await image(4)];
    const versions = new Map<string, number>();
    const save = async (collection: string, over: Body) => {
      const res = await erp.put('/api/storefront/collections', { name: collection, intro: '', imageAssetId: null, imageAlt: '', morePageId: null, version: versions.get(collection) ?? 0, ...over });
      if (res.status === 200) versions.set(collection, Number(res.body.data?.version ?? 0));
      return res;
    };
    for (const [i, collection] of [kashi, firuze, lajvard, hidden].entries()) {
      const res = await save(collection, { intro: `متن ${collection}`, imageAssetId: images[i].id });
      if (res.status !== 200) throw new Error(`the words of ${collection}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    const byName = (list: string[]) => [...list].sort((a, b) => a.localeCompare(b, 'fa'));

    // 0) before the piece is used: every collection, by name, and a saved collection is shown with no order
    const first = await facets();
    if (first.join('|') !== byName([kashi, firuze, lajvard, hidden]).join('|')) wrong.push(`the facets at first: ${first.join('|')}`);
    const listedFirst = ((await erp.get('/api/storefront/collections')).body.data as Body[]).find(r => r.name === hidden);
    if (listedFirst?.showOnSite !== true || listedFirst.sortOrder !== 0) wrong.push(`a collection as the screen lists it: ${JSON.stringify(listedFirst).slice(0, 200)}`);

    // 1) what is refused
    const refusals: Array<[string, Body, number, string]> = [
      ['an order below 0', { sortOrder: -1 }, 422, 'sortOrder'],
      ['an order past its highest', { sortOrder: 10000 }, 422, 'sortOrder'],
      ['an order that is not whole', { sortOrder: 1.5 }, 422, 'sortOrder'],
      ['a switch that is not a yes or no', { showOnSite: 'no' }, 400, ''],
    ];
    for (const [what, over, status, field] of refusals) {
      const res = await save(kashi, over);
      if (res.status !== status || (field && res.body.details?.field !== field)) wrong.push(`${what}: ${res.status} ${res.body.code} ${JSON.stringify(res.body.details)}`);
    }

    // 2) a collection kept off the site
    const hide = await save(hidden, { intro: `متن ${hidden}`, imageAssetId: images[3].id, showOnSite: false });
    if (hide.status !== 200 || hide.body.data?.showOnSite !== false) wrong.push(`hiding a collection: ${hide.status} ${JSON.stringify(hide.body).slice(0, 300)}`);
    const [auditRow] = await orm.select({ description: activityLogs.description }).from(activityLogs)
      .where(and(eq(activityLogs.entity, 'کالکشن سایت'), like(activityLogs.description, `%${hidden}%`))).orderBy(sql`${activityLogs.id} DESC`).limit(1);
    if (!auditRow?.description.includes('از سایت پنهان شد')) wrong.push(`the audit of hiding: ${auditRow?.description}`);
    const hiddenFacets = await facets();
    if (hiddenFacets.includes(hidden) || hiddenFacets.length !== 3) wrong.push(`the facets with one hidden: ${hiddenFacets.join('|')}`);
    const list = await site(`/products?collection=${encodeURIComponent(hidden)}&facets=1`);
    if (list.status !== 200 || list.body.total !== 0) wrong.push(`the list of a hidden collection: ${list.status} total ${list.body.total}`);
    const search = await site(`/products?q=${encodeURIComponent(`پنهان جای ${tag}`)}`);
    if (search.status !== 200 || search.body.total !== 0) wrong.push(`a search by a hidden name: ${search.status} total ${search.body.total}`);
    const all = await site(`/products?q=${encodeURIComponent(`جای ${tag}`)}&facets=1&limit=60`);
    const cards = (all.body.data ?? []) as Body[];
    const allText = JSON.stringify(all.body);
    if (all.status !== 200 || cards.length !== 3 || allText.includes(hidden)) wrong.push(`the items of a hidden collection, still on the site without its name: ${all.status} ${cards.length} ${allText.slice(0, 300)}`);
    const detail = await site(`/products/${slugs[0]}`);
    if (detail.status !== 200 || JSON.stringify(detail.body.data?.collections) !== JSON.stringify([kashi])) wrong.push(`a product's page: ${detail.status} ${JSON.stringify(detail.body.data?.collections)}`);
    const feed = ((await site('/feed')).body.data ?? []) as Body[];
    if (feed.filter(f => slugs.includes(String(f.slug))).length !== 3 || JSON.stringify(feed).includes(hidden)) wrong.push('the feed names a hidden collection');
    const texts = ours((await site('/collections')).body.data);
    if (texts.includes(hidden) || texts.length !== 3) wrong.push(`the words of the collections: ${texts.join('|')}`);
    const hiddenPage = await site(`/collections/${encodeURIComponent(hidden)}`);
    if (hiddenPage.status !== 404) wrong.push(`the page of a hidden collection: ${hiddenPage.status}`);
    const imageStatus = (await site(`/media/${images[3].sha256}.webp`)).status;
    if (imageStatus !== 404) wrong.push(`the image of a hidden collection: ${imageStatus}`);
    const othersOf = async (collection: string) => (((await site(`/collections/${encodeURIComponent(collection)}`)).body.data?.others ?? []) as Body[]).map(o => String(o.name));
    const othersHidden = await othersOf(kashi);
    if (othersHidden.includes(hidden) || othersHidden.join('|') !== byName([firuze, lajvard]).join('|')) wrong.push(`«کالکشن‌های دیگر» with one hidden: ${othersHidden.join('|')}`);
    const resolve = await siteLinkResolver([hidden, kashi].map(target => ({ kind: 'collection', target, itemId: null, campaignId: null, pageId: null, newsId: null })));
    const links = [hidden, kashi].map(target => resolve({ kind: 'collection', target, itemId: null, campaignId: null, pageId: null, newsId: null }));
    if (links[0] !== null || !links[1]) wrong.push(`a link to a hidden collection: ${JSON.stringify(links)}`);
    // what is matched by the name goes on: a «صفحهٔ ویژه» or a row of products of the collection still has its items
    const matched = await campaignCards({ collection: hidden }, 10);
    if (matched.length !== 2 || JSON.stringify(matched).includes(hidden)) wrong.push(`the items matched by a hidden name: ${matched.length} ${JSON.stringify(matched.map(c => c.collections))}`);
    // a sale of the hidden name still prices its items (2,500,000 at 40% = 1,500,000), and says nothing of the name
    const today = await businessTodayIsoDate();
    const sale = await erp.post('/api/storefront/sales', {
      title: `حراج پنهان ${tag}`, percent: 40, scope: 'collection', itemIds: [], category: '', collection: hidden, groupIds: [], startsOn: today, endsOn: today, isActive: true,
    });
    if (sale.status !== 201) throw new Error(`a sale of the hidden collection: ${sale.status} ${JSON.stringify(sale.body)}`);
    saleIds.push(Number(sale.body.data.id));
    const onSale = (await site(`/products?q=${encodeURIComponent(`جای ${tag}`)}&limit=60`)).body.data as Body[];
    const prices = slugs.map(slug => onSale.find(c => c.slug === slug)?.retailPrice).join(',');
    if (prices !== '1500000,2500000,1500000') wrong.push(`the prices under a sale of a hidden collection: ${prices}`);
    // a row of products of the hidden collection keeps its items and loses only «همهٔ محصولات کالکشن»
    const made = await erp.post('/api/storefront/pages', { title: `ردیف جای ${tag}`, slug: `collection-place-row-${tag}`, template: null });
    const pageId = Number(made.body.data?.id);
    pageIds.push(pageId);
    const rowOf = (collection: string) => ({ kind: 'products', background: 'white', title: '', source: 'collection', itemIds: [], collection });
    const draft = await erp.put(`/api/storefront/pages/${pageId}`, {
      title: `ردیف جای ${tag}`, slug: `collection-place-row-${tag}`, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null,
      sections: [rowOf(hidden), rowOf(kashi)], version: Number(made.body.data?.version ?? 1),
    });
    const published = await erp.post(`/api/storefront/pages/${pageId}/publish`, { version: draft.body.data?.version });
    if (draft.status !== 200 || published.status !== 200) throw new Error(`the page with rows: ${draft.status} ${published.status} ${JSON.stringify(draft.body).slice(0, 300)}`);
    const rows = ((await site(`/pages/collection-place-row-${tag}`)).body.data?.sections ?? []) as Array<Body & { products?: Body[] }>;
    const rowText = rows.map(r => `${String(r.collection)}:${(r.products ?? []).length}`).join('|');
    if (rowText !== `:2|${kashi}:1` || JSON.stringify(rows).includes(hidden)) wrong.push(`rows of products by collection: ${rowText}`);

    // 3) the order of the site's lists, and a save from a caller made before the piece keeps it
    for (const [collection, sortOrder] of [[lajvard, 1], [firuze, 2]] as const) {
      const res = await save(collection, { intro: `متن ${collection}`, imageAssetId: images[[kashi, firuze, lajvard].indexOf(collection)].id, sortOrder });
      if (res.status !== 200 || res.body.data?.sortOrder !== sortOrder) wrong.push(`the order of ${collection}: ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    }
    const ordered = await facets();
    if (ordered.join('|') !== [lajvard, firuze, kashi].join('|')) wrong.push(`the facets in their order: ${ordered.join('|')}`);
    const othersOrdered = await othersOf(kashi);
    if (othersOrdered.join('|') !== [lajvard, firuze].join('|')) wrong.push(`«کالکشن‌های دیگر» in their order: ${othersOrdered.join('|')}`);
    const filterOrder = ours((await site(`/products?q=${encodeURIComponent(`جای ${tag}`)}&facets=1`)).body.filters?.collections);
    if (filterOrder.join('|') !== [lajvard, firuze, kashi].join('|')) wrong.push(`the list's choice of collections: ${filterOrder.join('|')}`);
    const screen = ((await erp.get('/api/storefront/collections')).body.data as Body[]).map(r => String(r.name)).filter(n => n.endsWith(tag));
    if (screen.join('|') !== [lajvard, firuze, ...byName([kashi, hidden])].join('|')) wrong.push(`the screen's order: ${screen.join('|')}`);
    const old = await erp.put('/api/storefront/collections', { name: lajvard, intro: 'متن تازه', imageAssetId: images[2].id, imageAlt: '', morePageId: null, version: versions.get(lajvard) });
    const [keptRow] = await orm.select().from(storefrontCollections).where(eq(storefrontCollections.name, lajvard));
    if (old.status !== 200 || keptRow?.sortOrder !== 1 || keptRow.showOnSite !== 1 || keptRow.intro !== 'متن تازه') wrong.push(`a save by a caller made before the piece: ${old.status} ${JSON.stringify(keptRow).slice(0, 300)}`);
    if (old.status === 200) versions.set(lajvard, Number(old.body.data?.version));

    // 4) shown again, by name among those with no order; a place alone (nothing written) is kept as a row of its own
    const back = await save(hidden, { intro: `متن ${hidden}`, imageAssetId: images[3].id, showOnSite: true });
    const lastAudit = async (collection: string) => (await orm.select({ description: activityLogs.description }).from(activityLogs)
      .where(and(eq(activityLogs.entity, 'کالکشن سایت'), like(activityLogs.description, `%«${collection}»%`))).orderBy(sql`${activityLogs.id} DESC`).limit(1))[0]?.description ?? '';
    if (!(await lastAudit(hidden)).includes('روی سایت نمایش داده می‌شود')) wrong.push(`the audit of showing again: ${await lastAudit(hidden)}`);
    const again = await facets();
    if (back.status !== 200 || again.join('|') !== [lajvard, firuze, ...byName([kashi, hidden])].join('|')) wrong.push(`shown again: ${back.status} ${again.join('|')}`);
    const alone = `تنها جای ${tag}`;
    const loneItem = await createTestItem({ name: `دستبند جای ${tag}`, code: `SF-PL9-${tag}`, collections: [alone] });
    itemIds.push(loneItem.id);
    const onlyPlace = await save(alone, { showOnSite: false });
    const [loneRow] = await orm.select().from(storefrontCollections).where(eq(storefrontCollections.name, alone));
    if (onlyPlace.status !== 200 || onlyPlace.body.data?.version !== 1 || loneRow?.showOnSite !== 0) wrong.push(`a collection hidden with nothing written: ${onlyPlace.status} ${JSON.stringify(loneRow)}`);
    if (!(await lastAudit(alone)).includes('نوشته شد؛ از سایت پنهان شد')) wrong.push(`the audit of a first save that hides: ${await lastAudit(alone)}`);

    // 5) a rename keeps the place; a merge keeps the place of the collection it joins; no redirect leads to a hidden one
    const hiddenAgain = await save(hidden, { intro: `متن ${hidden}`, imageAssetId: images[3].id, showOnSite: false });
    if (hiddenAgain.status !== 200) wrong.push(`hiding again: ${hiddenAgain.status}`);
    const renamedName = `پنهان نو جای ${tag}`;
    const renamed = await erp.post('/api/storefront/collections/rename', { from: hidden, to: renamedName });
    const [renamedRow] = await orm.select().from(storefrontCollections).where(eq(storefrontCollections.name, renamedName));
    if (renamed.status !== 200 || renamedRow?.showOnSite !== 0 || (await facets()).includes(renamedName)) wrong.push(`a hidden collection renamed: ${renamed.status} ${JSON.stringify(renamedRow).slice(0, 200)}`);
    const redirectsNow = ((await site('/redirects')).body.data ?? []) as Body[];
    const writtenRedirect = await orm.select({ id: storefrontRedirects.id }).from(storefrontRedirects)
      .where(and(eq(storefrontRedirects.target, renamedName), eq(storefrontRedirects.isDeleted, 0), eq(storefrontRedirects.isActive, 1)));
    if (writtenRedirect.length === 0 || redirectsNow.some(r => r.target === renamedName)) wrong.push(`a redirect leads to a hidden collection (rows ${writtenRedirect.length})`);
    // the rows of products may still name it, marked, while no link may
    const options = (await erp.get('/api/storefront/menus/link-options')).body.data as { collections?: string[]; hiddenCollections?: string[] };
    if (!options?.hiddenCollections?.includes(renamedName) || options.collections?.includes(renamedName)) wrong.push(`the choices of a link and of a row: ${JSON.stringify(options).slice(0, 300)}`);
    // a collection with products and no words of its own: the merge keeps it shown, with no order
    const plainName = `ساده جای ${tag}`;
    const plainItem = await createTestItem({ name: `انگشتر جای ${tag}`, code: `SF-PL8-${tag}`, collections: [plainName] });
    itemIds.push(plainItem.id);
    await orm.insert(itemPrices).values({ itemId: plainItem.id, title: retailList, price: money('2500000'), currency: 'IRR' });
    await erp.put(`/api/storefront/products/${plainItem.id}`, { published: true, slug: `collection-place-8-${tag}`, seoTitle: '', seoDescription: '', sortOrder: 8, version: 0 });
    const planned = (await erp.get(`/api/storefront/collections/rename-plan?from=${encodeURIComponent(renamedName)}&to=${encodeURIComponent(plainName)}`)).body.data as Body;
    if (planned?.merging !== true || planned.fromHidden !== true || planned.toHidden !== false || planned.words !== 'move') wrong.push(`the plan of a merge: ${JSON.stringify(planned).slice(0, 300)}`);
    const merged = await erp.post('/api/storefront/collections/rename', { from: renamedName, to: plainName });
    const [mergedRow] = await orm.select().from(storefrontCollections).where(eq(storefrontCollections.name, plainName));
    if (merged.status !== 200 || mergedRow?.showOnSite !== 1 || mergedRow.sortOrder !== 0 || !(await facets()).includes(plainName)) wrong.push(`a hidden collection merged into a shown one: ${merged.status} ${JSON.stringify(mergedRow).slice(0, 200)}`);
    if (!((await site('/redirects')).body.data as Body[]).some(r => r.target === plainName)) wrong.push('the old address of a merged collection does not lead to the one it joined');

    if (mergedRow) versions.set(plainName, mergedRow.version);

    // 6) a save is seen at once though the site's public reads are kept a few seconds
    keepOnSaleFor(60_000);
    const keptBefore = await facets();
    const keptHide = await save(plainName, { intro: `متن ${plainName}`, showOnSite: false, sortOrder: 0 });
    const keptAfter = await facets();
    const keptOrder = await save(kashi, { intro: `متن ${kashi}`, imageAssetId: images[0].id, sortOrder: 1 });
    const keptOrdered = await facets();
    keepOnSaleFor(0);
    if (!keptBefore.includes(plainName) || keptHide.status !== 200 || keptAfter.includes(plainName) || keptOrder.status !== 200 || keptOrdered[0] !== kashi) {
      wrong.push(`a save under the kept reads (${keptHide.status}, ${keptOrder.status}): ${keptBefore.join('|')} → ${keptAfter.join('|')} → ${keptOrdered.join('|')}`);
    }

    // 7) the rules of migration 0055 hold against a direct write
    const direct: Array<[string, () => Promise<unknown>]> = [
      ['a switch of 2', () => orm.execute(sql`UPDATE storefront_collections SET show_on_site = 2 WHERE name = ${kashi}`)],
      ['an order below 0', () => orm.execute(sql`UPDATE storefront_collections SET sort_order = -1 WHERE name = ${kashi}`)],
      ['an order past its highest', () => orm.execute(sql`UPDATE storefront_collections SET sort_order = 10000 WHERE name = ${kashi}`)],
    ];
    for (const [what, write] of direct) {
      const refused = await write().then(() => false, () => true);
      if (!refused) wrong.push(`a direct write of ${what} was taken`);
    }

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: ((told: string) => (wrong.length > 0 && told !== wrong.join('; ') ? `${wrong.join('; ')}; ${told}` : told))(err instanceof Error ? err.message : String(err)),
    }));
  } finally {
    keepOnSaleFor(0);
    for (const file of files) {
      await fs.rm(file, { force: true }).catch(() => undefined);
      await fs.rmdir(path.dirname(file)).catch(() => undefined);
    }
    await orm.delete(storefrontCollections).where(like(storefrontCollections.name, `%${tag}`)).catch(() => undefined);
    await orm.delete(storefrontRedirects).where(like(storefrontRedirects.target, `%${tag}`)).catch(() => undefined);
    if (saleIds.length > 0) await orm.delete(storefrontSales).where(inArray(storefrontSales.id, saleIds)).catch(() => undefined);
    if (pageIds.length > 0) await orm.delete(storefrontPages).where(inArray(storefrontPages.id, pageIds)).catch(() => undefined);
    if (itemIds.length > 0) {
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
    if (assetIds.length > 0) await orm.delete(mediaAssets).where(inArray(mediaAssets.id, assetIds)).catch(() => undefined);
    if (sectionId) await orm.delete(mediaSections).where(eq(mediaSections.id, sectionId)).catch(() => undefined);
    for (const saved of savedSettings) await orm.insert(appSettings).values(saved).onConflictDoUpdate({ target: appSettings.key, set: { value: saved.value } }).catch(() => undefined);
    if (savedStrategies[0]) await orm.update(appSettings).set({ value: savedStrategies[0].value }).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    invalidateSettingsCache();
  }
  return results;
}
