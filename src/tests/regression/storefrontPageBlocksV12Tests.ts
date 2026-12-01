import request from 'supertest';
import { asc, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, appSettings, itemPrices, items, storefrontCampaigns, storefrontPages, storefrontProducts } from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';

/**
 * Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7; migration 0051), on real Express routes and
 * PostgreSQL: «بستهٔ بخش‌ها». A block is made, saved and published as a page, but its name is the server's, it takes no
 * address, search words or share image, and it is never a page of the site (not listed, `GET /pages/:slug` 404). A campaign
 * page may name a live block (not a page of another kind: 422); the Storefront API then sends the sections of the block's
 * copy on the site (never its draft), built as a page's are (cards, no ids), with `partsFirst` and `listTitle`, and none
 * while the block is off the site. A block a page names is not removed (422, the pages named), and the list says where it
 * is used. The database keeps the new flag and title in their bounds (23514).
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontPageBlocksV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_page_blocks_v12_d11';
  if (!shouldRun(id, 'v12', 'storefront', 'pages', 'campaigns', 'security')) return results;

  const name = 'site design piece 11: a block of sections has no address and no search words, a campaign page draws only its published sections (as cards, without ids) above or below its list, and a block a page names stays';
  const tStart = Date.now();
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  const pageIds: number[] = [];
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
      del: (url: string) => request(app).delete(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
    };
    const wrong: string[] = [];
    const keys = (value: unknown) => Object.keys(value ?? {}).sort().join(',');

    // the site on, with a key, a retail list and one item on the site
    const retailList = `تکی بستهٔ بخش‌ها ${tag}`;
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
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    // its own site-server address (`X-Forwarded-For` through the trusted loopback): the tests before it in a full run spend
    // the Storefront API's shared per-minute limit under 127.0.0.1, which answered 429 here (#569)
    const site = (url: string) => request(app).get(`/api/storefront/v1${url}`).set('X-Forwarded-For', '10.47.1.1').set('Authorization', `Bearer ${apiKey}`);
    const item = await createTestItem({ name: `گوشوارهٔ بسته ${tag}`, code: `SPB-${tag}`, collections: [] });
    itemIds.push(item.id);
    await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money('2000000'), currency: 'IRR' });
    const pub = await erp.put(`/api/storefront/products/${item.id}`, { published: true, slug: `block-item-${tag}`, seoTitle: '', seoDescription: '', sortOrder: 1, version: 0 });
    if (pub.status !== 200) throw new Error(`publish the item: ${pub.status} ${JSON.stringify(pub.body)}`);

    // 1) a block: the server names it, and it takes no address, search words or share image
    const made = await erp.post('/api/storefront/pages', { title: `بستهٔ یلدا ${tag}`, slug: 'ignored-slug', template: null, kind: 'block' });
    const block = made.body.data as Body & { id: number; slug: string; version: number; draft: Body };
    if (made.status !== 201 && made.status !== 200) throw new Error(`making a block: ${made.status} ${JSON.stringify(made.body)}`);
    pageIds.push(block.id);
    if (block.kind !== 'block' || !/^parts-[0-9a-f]{10}$/.test(block.slug) || JSON.stringify(block.usedBy) !== '[]') wrong.push(`the new block: ${JSON.stringify(block)}`);
    const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    const sections = [
      { kind: 'text', background: 'white', doc: doc(`آمادهٔ هدیه می‌رسد ${tag}`) },
      { kind: 'products', background: 'cream', title: 'ست‌های هدیه', source: 'items', itemIds: [item.id], collection: '' },
      { kind: 'faq', background: 'white', title: 'پرسش‌های پرتکرار', items: [{ question: 'کی می‌رسد؟', answer: `پاسخ منتشرشده ${tag}` }] },
    ];
    const draft = { title: block.draft.title, slug: block.slug, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections };
    const refusals: Array<[string, Body, string]> = [
      ['an address of its own', { slug: `my-block-${tag}` }, 'STOREFRONT_PAGE_SLUG_INVALID'],
      ['search words', { seoTitle: 'عنوان' }, 'STOREFRONT_PAGE_FIELD_INVALID'],
      ['kept out of search engines', { noindex: true }, 'STOREFRONT_PAGE_FIELD_INVALID'],
      ['a share image', { shareImageAssetId: 2_000_000_000 }, 'STOREFRONT_PAGE_FIELD_INVALID'],
      ['the shipping part', { sections: [{ kind: 'shippingMethods', background: 'white', title: 'ارسال' }] }, 'STOREFRONT_PAGE_SECTION_INVALID'],
    ];
    for (const [what, change, errorCode] of refusals) {
      const res = await erp.put(`/api/storefront/pages/${block.id}`, { ...draft, ...change, version: block.version });
      if (res.status !== 422 || res.body.code !== errorCode) wrong.push(`a block with ${what}: ${res.status} ${res.body.code}`);
    }
    const saved = await erp.put(`/api/storefront/pages/${block.id}`, { ...draft, version: block.version });
    if (saved.status !== 200) throw new Error(`saving the block: ${saved.status} ${JSON.stringify(saved.body)}`);
    const published = await erp.post(`/api/storefront/pages/${block.id}/publish`, { version: saved.body.data.version });
    if (published.status !== 200) throw new Error(`publishing the block: ${published.status} ${JSON.stringify(published.body)}`);
    const moved = await erp.post(`/api/storefront/pages/${block.id}/move`, { slug: `moved-block-${tag}`, version: published.body.data.version });
    if (moved.status !== 422) wrong.push(`moving a block: ${moved.status} ${moved.body.code}`);
    // never a page of the site, even when published
    const listed = await site('/pages');
    if (listed.status !== 200 || (listed.body.data as Body[]).some(p => p.slug === block.slug)) wrong.push(`the site's list of pages: ${listed.status}`);
    const direct = await site(`/pages/${block.slug}`);
    if (direct.status !== 404) wrong.push(`the block by its name: ${direct.status}`);
    // nor a page a menu, a collection or the home page may link to
    const linkable = ((await erp.get('/api/storefront/menus/link-options')).body.data?.pages ?? []) as Body[];
    if (linkable.some(p => p.id === block.id)) wrong.push('the block is offered as a link target');

    // 2) a campaign page names it; only a live block
    const custom = await erp.post('/api/storefront/pages', { title: `صفحهٔ عادی ${tag}`, slug: `plain-${tag}`, template: null });
    pageIds.push(custom.body.data.id);
    const page: Body = {
      slug: `block-page-${tag}`, title: `یلدای بسته ${tag}`, summary: '', body: '', heroAssetId: null, source: 'products', collection: '', itemIds: [item.id],
      saleId: null, discountCode: '', startsOn: '', endsOn: '', homeBanner: false, isActive: true, countdown: false, facts: [],
      partsPageId: block.id, partsFirst: true, listTitle: '  همهٔ هدیه‌ها ',
    };
    for (const [what, partsPageId] of [['a page that is not a block', custom.body.data.id], ['an unknown block', 2_000_000_000]] as const) {
      const res = await erp.post('/api/storefront/campaigns', { ...page, partsPageId });
      if (res.status !== 422 || res.body.code !== 'STOREFRONT_CAMPAIGN_PARTS_INVALID') wrong.push(`${what}: ${res.status} ${res.body.code}`);
    }
    const { partsPageId: _left, ...unsaid } = page;
    if ((await erp.post('/api/storefront/campaigns', unsaid)).status !== 400) wrong.push('a save that leaves the block out (it would drop it unasked)');
    const created = await erp.post('/api/storefront/campaigns', page);
    if (created.status !== 201) throw new Error(`the campaign page: ${created.status} ${JSON.stringify(created.body)}`);
    campaignIds.push(created.body.data.id);
    const keptTitle = 'همهٔ هدیه‌ها';
    if (created.body.data.listTitle !== keptTitle || created.body.data.partsFirst !== true) wrong.push(`the kept fields: ${JSON.stringify(created.body.data)}`);
    const offered = ((await erp.get('/api/storefront/campaigns')).body.data?.blocks ?? []) as Body[];
    const mine = offered.find(b => b.id === block.id);
    if (!mine || keys(mine) !== 'id,published,title' || mine.published !== true || offered.some(b => b.id === custom.body.data.id)) wrong.push(`the blocks offered: ${JSON.stringify(offered)}`);

    // 3) the site gets the published sections, built as a page's, and never the draft
    const read = async () => (await site(`/campaigns/block-page-${tag}`)).body.data as Body & { parts: Body[] };
    const one = await read();
    const text = JSON.stringify(one.parts);
    if (one.partsFirst !== true || one.listTitle !== 'همهٔ هدیه‌ها' || one.parts.map(p => p.kind).join(',') !== 'text,products,faq'
      || keys(one.parts[1]) !== 'background,badge,collection,kind,products,title' || (one.parts[1].products as Body[])[0]?.slug !== `block-item-${tag}`
      || /itemIds|assetId|"id"|createdBy|updatedBy|draft/.test(text) || !text.includes(`پاسخ منتشرشده ${tag}`)) {
      wrong.push(`the page's sections on the site: ${text}`);
    }
    const detail = (await erp.get(`/api/storefront/pages/${block.id}`)).body.data;
    const edited = await erp.put(`/api/storefront/pages/${block.id}`, {
      ...draft, sections: [sections[0], sections[1], { ...sections[2], items: [{ question: 'کی می‌رسد؟', answer: `پیش‌نویس ${tag}` }] }], version: detail.version,
    });
    if (edited.status !== 200) throw new Error(`editing the block: ${edited.status} ${JSON.stringify(edited.body)}`);
    const draftWords = `پیش‌نویس ${tag}`;
    if (JSON.stringify((await read()).parts).includes(draftWords)) wrong.push('the site was sent the block\'s draft');

    // 4) a block a page names stays, and says where it is used
    const row = ((await erp.get('/api/storefront/pages')).body.data as Body[]).find(p => p.id === block.id);
    const pageTitle = `یلدای بسته ${tag}`;
    if (JSON.stringify(row?.usedBy) !== JSON.stringify([pageTitle])) wrong.push(`where the block is used: ${JSON.stringify(row)}`);
    const refusedDelete = await erp.del(`/api/storefront/pages/${block.id}?version=${edited.body.data.version}`);
    if (refusedDelete.status !== 422 || refusedDelete.body.code !== 'STOREFRONT_PAGE_BLOCK_IN_USE' || !String(refusedDelete.body.error ?? refusedDelete.body.message ?? '').includes(`یلدای بسته ${tag}`)) {
      wrong.push(`removing a block in use: ${refusedDelete.status} ${JSON.stringify(refusedDelete.body)}`);
    }
    // a preview of the block, and its draft published again: the log says which pages that changed
    const previewed = await erp.post(`/api/storefront/pages/${block.id}/preview`, {});
    if (previewed.status !== 201) wrong.push(`a preview of the block: ${previewed.status} ${JSON.stringify(previewed.body)}`);
    const republished = await erp.post(`/api/storefront/pages/${block.id}/publish`, { version: edited.body.data.version });
    if (republished.status !== 200 || !JSON.stringify((await read()).parts).includes(draftWords)) wrong.push(`publishing the block again: ${republished.status}`);
    // off the site: the page draws none
    const off = await erp.post(`/api/storefront/pages/${block.id}/unpublish`, { version: republished.body.data.version });
    if (off.status !== 200 || (await read()).parts.length !== 0) wrong.push(`a block off the site: ${off.status}`);
    // the activity log names a block as one, and what unpublishing it took from (second review)
    const trail = await orm.select({ description: activityLogs.description, details: activityLogs.details }).from(activityLogs).where(eq(activityLogs.entityId, `page-${block.id}`)).orderBy(asc(activityLogs.id));
    const noun = 'بستهٔ بخش‌ها';
    const unpublished = trail.find(entry => String(entry.description).includes('از روی سایت برداشته شد'));
    const usedWhenOff = (unpublished?.details as { usedByCampaigns?: unknown } | undefined)?.usedByCampaigns;
    const lastPublish = trail.filter(entry => String(entry.description).includes('روی سایت منتشر شد')).at(-1);
    const usedWhenPublished = (lastPublish?.details as { usedByCampaigns?: unknown } | undefined)?.usedByCampaigns;
    if (JSON.stringify(usedWhenPublished) !== JSON.stringify([pageTitle])) wrong.push(`the pages publishing a block changed: ${JSON.stringify(usedWhenPublished)}`);
    if (trail.length < 7 || trail.some(entry => !String(entry.description).includes(noun)) || JSON.stringify(usedWhenOff) !== JSON.stringify([pageTitle])) {
      wrong.push(`the activity log of a block: ${JSON.stringify(trail.map(entry => entry.description))} ${JSON.stringify(usedWhenOff)}`);
    }
    // the page lets it go, and then it can be removed
    // a removed page that named it does not hold it either
    const [gone] = await orm.insert(storefrontCampaigns).values({
      slug: `block-gone-${tag}`, title: 'removed page', source: 'products', collection: '', itemIds: [item.id], discountCode: '', partsPageId: block.id, isDeleted: 1, isActive: 0,
    }).returning({ id: storefrontCampaigns.id });
    campaignIds.push(gone.id);
    const freed = await erp.put(`/api/storefront/campaigns/${created.body.data.id}`, { ...page, partsPageId: null, version: created.body.data.version });
    if (freed.status !== 200) wrong.push(`the page without its block: ${freed.status} ${JSON.stringify(freed.body)}`);
    const removed = await erp.del(`/api/storefront/pages/${block.id}?version=${off.body.data.version}`);
    if (removed.status !== 200) wrong.push(`removing a block no page names: ${removed.status} ${JSON.stringify(removed.body)}`);

    // 5) the database keeps its own bounds (23514), whatever the server does
    const checkRefuses = async (what: string, write: () => Promise<unknown>) => {
      try {
        await write();
        wrong.push(`the database kept ${what}`);
      } catch (error) {
        const code = (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code;
        if (code !== '23514') wrong.push(`${what}: refused for another reason (${String(code)})`);
      }
    };
    const insertCampaign = (values: Partial<typeof storefrontCampaigns.$inferInsert>) => orm.insert(storefrontCampaigns)
      .values({ slug: `block-db-${tag}`, title: 'بررسی', source: 'products', collection: '', itemIds: [item.id], discountCode: '', ...values });
    await checkRefuses('a parts-first flag that is not 0 or 1', () => insertCampaign({ partsFirst: 2 }));
    await checkRefuses('a list title past 80 letters', () => insertCampaign({ listTitle: 'x'.repeat(81) }));
    await checkRefuses('a page of an unknown kind', () => orm.insert(storefrontPages).values({ kind: 'other', slug: `other-${tag}`, title: 'unknown' }));

    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: wrong.length === 0, durationMs: Date.now() - tStart,
      error: wrong.length ? wrong.join(' | ') : undefined,
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? `${err.message} ${err.stack ?? ''}` : String(err),
    }));
  } finally {
    if (campaignIds.length > 0) await orm.delete(storefrontCampaigns).where(inArray(storefrontCampaigns.id, campaignIds)).catch(() => undefined);
    await orm.delete(storefrontCampaigns).where(eq(storefrontCampaigns.slug, `block-db-${tag}`)).catch(() => undefined);
    if (pageIds.length > 0) await orm.delete(storefrontPages).where(inArray(storefrontPages.id, pageIds)).catch(() => undefined);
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
