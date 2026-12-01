import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { appSettings, itemPrices, items, mediaAssets, mediaSections, storefrontContentAssets, storefrontPages, storefrontProducts } from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';

/**
 * Site design piece 13 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.9, `AGENTS.md` §1.9c), on real Express routes and
 * PostgreSQL: «خرید از روی عکس». A save refuses a product the ERP does not have, a place off the photo and the same
 * product twice; a publish refuses a part with no spot. The site gets the photo by file key and each spot's place with
 * the card of its product, only while that product is on the site, never an id of the library or of an item; a part
 * whose photo left the library is not sent.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontShopPhotoV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_shop_photo_v12_design13';
  if (!shouldRun(id, 'v12', 'storefront', 'pages', 'security')) return results;

  const name = 'site design piece 13: shop-the-photo is checked on save and publish, and the site gets the photo by file key and each spot with its product card while the product is on the site, without ids';
  const tStart = Date.now();
  const pageIds: number[] = [];
  const assetIds: number[] = [];
  const itemIds: number[] = [];
  const files: string[] = [];
  let sectionId = 0;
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
    const keys = (value: unknown) => Object.keys((value ?? {}) as Body).sort().join(',');

    // the site on, with a key and a retail list
    const retailList = `تکی عکس ${tag}`;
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

    // a photo of the library with its files, two items on the site and one that is not
    const [section] = await orm.insert(mediaSections).values({ kind: 'custom', title: `عکس ${tag}` }).returning({ id: mediaSections.id });
    sectionId = section.id;
    const sha256 = `66666666${tag}`.padEnd(64, 'e').slice(0, 64);
    const [asset] = await orm.insert(mediaAssets).values({
      sectionId, kind: 'image', title: `میز ${tag}`, originalName: 'table.jpg', mimeType: 'image/jpeg', sizeBytes: 1000, sha256, width: 1200, height: 1500, lightBytes: 12, thumbBytes: 12,
    }).returning({ id: mediaAssets.id });
    assetIds.push(asset.id);
    for (const variant of ['light', 'thumb'] as const) {
      const file = mediaFilePath(sha256, variant, 'webp');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, `webp-${variant}`);
      files.push(file);
    }
    const plate = await createTestItem({ name: `بشقاب ${tag}`, code: `SP-P1-${tag}` });
    const bowl = await createTestItem({ name: `کاسه ${tag}`, code: `SP-P2-${tag}` });
    const hidden = await createTestItem({ name: `پنهان ${tag}`, code: `SP-P3-${tag}` });
    itemIds.push(plate.id, bowl.id, hidden.id);
    for (const item of [plate, bowl, hidden]) await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money('2400000'), currency: 'IRR' });
    const slugOf = (item: { id: number }) => `spot-${item.id}-${tag}`;
    for (const item of [plate, bowl]) {
      const pub = await erp.put(`/api/storefront/products/${item.id}`, { published: true, slug: slugOf(item), seoTitle: '', seoDescription: '', sortOrder: 1, version: 0 });
      if (pub.status !== 200) throw new Error(`publishing an item: ${pub.status} ${JSON.stringify(pub.body)}`);
    }

    const slug = `shop-photo-${tag}`;
    const created = await erp.post('/api/storefront/pages', { title: `عکس ${tag}`, slug, template: null });
    if (created.status !== 201) throw new Error(`a new page: ${created.status} ${JSON.stringify(created.body)}`);
    const pageId = Number(created.body.data.id);
    pageIds.push(pageId);
    const spot = (itemId: number, x = 30, y = 60) => ({ itemId, x, y });
    const photo = (spots: unknown[]) => ({
      kind: 'shopPhoto', background: 'white', title: 'یک میز چیده', text: 'هر چه روی میز است', imageAssetId: asset.id, imageAlt: 'میز چیده', imageSide: 'left',
      spots, buttonLabel: 'همهٔ ظرف‌ها', buttonHref: '/products',
    });
    let version = 1;
    const save = async (list: unknown[]) => {
      const res = await erp.put(`/api/storefront/pages/${pageId}`, { title: `عکس ${tag}`, slug, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections: list, version });
      if (res.status === 200) version = Number(res.body.data.version);
      return res;
    };

    // 1) what a save refuses
    const refusals: Array<[string, unknown[], string]> = [
      ['an unknown product', [photo([spot(2_000_000_000)])], 'STOREFRONT_PAGE_PRODUCT_UNKNOWN'],
      ['a place off the photo', [photo([spot(plate.id, 120)])], 'STOREFRONT_PAGE_FIELD_INVALID'],
      ['the same product twice', [photo([spot(plate.id), spot(plate.id, 10, 10)])], 'STOREFRONT_PAGE_SECTION_INVALID'],
      ['an unknown field', [photo([{ ...spot(plate.id), slug: 'x' }])], 'STOREFRONT_PAGE_FIELD_UNKNOWN'],
      ['six spots', [photo(Array.from({ length: 6 }, (_, i) => spot(plate.id, i, i)))], 'STOREFRONT_PAGE_TOO_MANY'],
    ];
    for (const [what, list, code] of refusals) {
      const res = await save(list);
      if (res.status < 400 || res.status >= 500 || res.body.code !== code) wrong.push(`${what}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    // 2) a draft may hold no spot; a publish may not
    const empty = await save([photo([])]);
    const early = await erp.post(`/api/storefront/pages/${pageId}/publish`, { version });
    if (empty.status !== 200 || early.status !== 422 || early.body.code !== 'STOREFRONT_PAGE_UNFINISHED') wrong.push(`publishing with no spot: ${empty.status} ${early.status} ${JSON.stringify(early.body)}`);

    // 3) published: the photo by file key, each spot with its card while its product is on the site, no id anywhere
    const full = await save([photo([spot(plate.id, 30, 60), spot(hidden.id, 50, 50), spot(bowl.id, 0, 100)])]);
    const published = await erp.post(`/api/storefront/pages/${pageId}/publish`, { version });
    if (full.status !== 200 || published.status !== 200) throw new Error(`publishing: ${full.status} ${published.status} ${JSON.stringify(published.body)}`);
    const read = await site(`/pages/${slug}`);
    const [got] = ((read.body.data ?? {}).sections ?? []) as Body[];
    if (read.status !== 200 || keys(got) !== 'background,buttonHref,buttonLabel,image,imageSide,kind,spots,text,title' || got.imageSide !== 'left') wrong.push(`the part's fields: ${read.status} ${JSON.stringify(got)}`);
    if ((got?.image as Body)?.sha256 !== sha256 || (got?.image as Body)?.alt !== 'میز چیده') wrong.push(`the photo: ${JSON.stringify(got?.image)}`);
    const spots = (got?.spots ?? []) as Body[];
    const placed = spots.map(s => [s.x, s.y, (s.product as Body)?.slug]);
    if (JSON.stringify(placed) !== JSON.stringify([[30, 60, slugOf(plate)], [0, 100, slugOf(bowl)]]) || spots.some(s => keys(s) !== 'product,x,y')) wrong.push(`the spots: ${JSON.stringify(spots)}`);
    if ((spots[0]?.product as Body)?.retailPrice === undefined) wrong.push(`a spot's card has no price: ${JSON.stringify(spots[0])}`);
    const text = JSON.stringify(read.body);
    for (const leak of ['assetId', 'imageAssetId', 'itemId', '"id"', 'version', 'updatedBy', 'cost', 'wholesale']) {
      if (text.includes(leak)) wrong.push(`the answer carries «${leak}»`);
    }
    if ((await site(`/media/${sha256}.webp`)).status !== 200) wrong.push('the photo was not served');

    // 4) a product taken off the site takes its spot with it; with none left, or with the photo gone, the part is not sent
    await orm.update(storefrontProducts).set({ isPublished: 0 }).where(eq(storefrontProducts.itemId, plate.id));
    const fewer = ((((await site(`/pages/${slug}`)).body.data?.sections ?? []) as Body[])[0]?.spots ?? []) as Body[];
    if (JSON.stringify(fewer.map(s => (s.product as Body)?.slug)) !== JSON.stringify([slugOf(bowl)])) wrong.push(`after a product left the site: ${JSON.stringify(fewer)}`);
    await orm.update(mediaAssets).set({ isDeleted: 1 }).where(eq(mediaAssets.id, asset.id));
    const gone = ((await site(`/pages/${slug}`)).body.data?.sections ?? []) as Body[];
    if (gone.length !== 0) wrong.push(`after the photo left the library: ${JSON.stringify(gone)}`);

    if (wrong.length > 0) throw new Error(wrong.join(' | '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'a save refused an unknown product, a place off the photo, the same product twice, an unknown field and a sixth spot; a publish refused a part with no spot; the site got the photo by file key and each spot with its place and the card of its product, a product off the site left out, and no id of the library or of an item; a product taken off the site took its spot with it and a photo that left the library took the part',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? err.message : String(err),
    }));
  } finally {
    for (const file of files) {
      await fs.rm(file, { force: true }).catch(() => undefined);
      await fs.rmdir(path.dirname(file)).catch(() => undefined);
    }
    if (pageIds.length > 0) {
      await orm.delete(storefrontContentAssets).where(and(eq(storefrontContentAssets.contentKind, 'page'), inArray(storefrontContentAssets.contentId, pageIds))).catch(() => undefined);
      await orm.delete(storefrontPages).where(inArray(storefrontPages.id, pageIds)).catch(() => undefined);
    }
    if (itemIds.length) {
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
    if (assetIds.length > 0) await orm.delete(mediaAssets).where(inArray(mediaAssets.id, assetIds)).catch(() => undefined);
    if (sectionId) await orm.delete(mediaSections).where(eq(mediaSections.id, sectionId)).catch(() => undefined);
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
