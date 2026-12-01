import request from 'supertest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { eq, inArray, like, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { appSettings, itemPrices, items, mediaAssets, mediaSections, storefrontCollections, storefrontPages, storefrontProducts } from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';
import { money } from '../../lib/money.js';

/**
 * Site design piece 15 (migration 0052, docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.11): a collection's own page on
 * real Express routes and PostgreSQL. «کالکشن‌های سایت» keeps the shape of the head, a phone's crop of the image, «عکس میان
 * محصولات» with its line and «بخش‌های زیر محصولات» (a live «بستهٔ بخش‌ها»); a save from a caller made before the piece
 * changes none of them. `GET /api/storefront/v1/collections/:name` answers only for a collection with an item on the site
 * now, with only what a visitor sees: the block's published sections, up to four other collections with an image, and no
 * row or library id. The files of the new images are served only while such a collection names them; a block a collection
 * draws is not removed; the CHECKs of the migration hold against a direct write.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontCollectionPageV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_collection_page_v12_design15';
  if (!shouldRun(id, 'v12', 'design', 'storefront', 'collections', 'pages', 'migration', 'security')) return results;

  const name = 'site design piece 15: a collection page keeps its head, its photo among the products, its block of sections and the other collections, and the site reads only what a visitor sees';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  const assetIds: number[] = [];
  const pageIds: number[] = [];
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
      del: (url: string) => request(app).delete(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
    };
    const keys = (value: unknown) => Object.keys((value ?? {}) as Body).sort().join(',');

    const retailList = `تکی صفحهٔ کالکشن ${tag}`;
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
    const media = async (sha256: string) => `${(await site(`/media/${sha256}.webp`)).status}/${(await site(`/media/${sha256}-thumb.webp`)).status}`;
    const pageOf = (collection: string) => site(`/collections/${encodeURIComponent(collection)}`);

    // three collections with an item on the site, and one whose only item is not
    const [main, second, third, offSite] = [`کاشی صفحه ${tag}`, `فیروزه صفحه ${tag}`, `لاجورد صفحه ${tag}`, `بیرون صفحه ${tag}`];
    for (const [n, collection, live] of [[1, main, true], [2, second, true], [3, third, true], [4, offSite, false]] as const) {
      const item = await createTestItem({ name: `گوشوارهٔ صفحه ${n} ${tag}`, code: `SF-CP${n}-${tag}`, collections: [collection] });
      itemIds.push(item.id);
      await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money('3000000'), currency: 'IRR' });
      if (live) {
        const res = await erp.put(`/api/storefront/products/${item.id}`, { published: true, slug: `collection-page-${n}-${tag}`, seoTitle: '', seoDescription: '', sortOrder: 1, version: 0 });
        if (res.status !== 200) throw new Error(`putting item ${n} on the site: ${res.status} ${JSON.stringify(res.body)}`);
      }
    }

    // images of the library with their files on the disk (the last has left the library)
    const [section] = await orm.insert(mediaSections).values({ kind: 'custom', title: `عکس‌های صفحهٔ کالکشن ${tag}` }).returning({ id: mediaSections.id });
    sectionId = section.id;
    const image = async (n: number, isDeleted = 0) => {
      const sha256 = `${String(n).repeat(8)}${tag}`.padEnd(64, 'd').slice(0, 64);
      const [asset] = await orm.insert(mediaAssets).values({
        sectionId, kind: 'image', title: `عکس صفحهٔ کالکشن ${n} ${tag}`, originalName: `collection-page-${n}.jpg`, mimeType: 'image/jpeg', sizeBytes: 1000,
        sha256, width: 2000, height: 860, lightBytes: 12, thumbBytes: 12, isDeleted,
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
    const [head, phone, grid, otherImage, gone] = [await image(1), await image(2), await image(3), await image(4), await image(5, 1)];

    // a «بستهٔ بخش‌ها», published, and a page the shop made (not a block)
    const made = await erp.post('/api/storefront/pages', { title: `بستهٔ کالکشن ${tag}`, slug: 'ignored', template: null, kind: 'block' });
    const block = made.body.data as Body & { id: number; slug: string; version: number; draft: Body };
    pageIds.push(block.id);
    const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    const blockDraft = (text: string) => ({ title: block.draft.title, slug: block.slug, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections: [{ kind: 'text', background: 'cream', doc: doc(text) }] });
    const savedBlock = await erp.put(`/api/storefront/pages/${block.id}`, { ...blockDraft(`داستان منتشرشده ${tag}`), version: block.version });
    const publishedBlock = await erp.post(`/api/storefront/pages/${block.id}/publish`, { version: savedBlock.body.data?.version });
    // a draft after the published copy: the site must never see it
    const draftAfter = await erp.put(`/api/storefront/pages/${block.id}`, { ...blockDraft(`پیش‌نویس ${tag}`), version: publishedBlock.body.data?.version });
    if (savedBlock.status !== 200 || publishedBlock.status !== 200 || draftAfter.status !== 200) throw new Error(`the block: ${savedBlock.status} ${publishedBlock.status} ${draftAfter.status}`);
    const plain = await erp.post('/api/storefront/pages', { title: `صفحهٔ عادی ${tag}`, slug: `plain-collection-${tag}`, template: null });
    pageIds.push(Number(plain.body.data?.id));

    const words = (over: Body = {}): Body => ({ name: main, intro: 'بند نخست.\n\nبند دوم.', imageAssetId: head.id, imageAlt: 'کاشی', morePageId: null, version: 0, ...over });
    const listed = (await erp.get('/api/storefront/collections')).body as { blocks?: Body[] };
    const blockOption = (listed.blocks ?? []).find(b => b.id === block.id);
    if (!blockOption || keys(blockOption) !== 'id,published,title' || blockOption.published !== true || (listed.blocks ?? []).some(b => b.id === plain.body.data?.id)) {
      wrong.push(`the blocks the screen offers: ${JSON.stringify(listed.blocks)}`);
    }

    // 1) what is refused
    const refusals: Array<[string, Body, number, string, string]> = [
      ['a head nobody made', words({ headerStyle: 'huge' }), 422, 'STOREFRONT_COLLECTION_FIELD_INVALID', 'headerStyle'],
      ['a line past its length', words({ gridImageAssetId: grid.id, gridCaption: 'ب'.repeat(81) }), 422, 'STOREFRONT_COLLECTION_FIELD_INVALID', 'gridCaption'],
      ['a phone crop not in the library', words({ mobileImageAssetId: gone.id }), 422, 'STOREFRONT_COLLECTION_IMAGE_UNKNOWN', 'mobileImageAssetId'],
      ['a photo among the products not in the library', words({ gridImageAssetId: 2_000_000_000 }), 422, 'STOREFRONT_COLLECTION_IMAGE_UNKNOWN', 'gridImageAssetId'],
      ['a page that is not a block', words({ partsPageId: Number(plain.body.data?.id) }), 422, 'STOREFRONT_COLLECTION_PARTS_INVALID', 'partsPageId'],
      ['a block that is not there', words({ partsPageId: 2_000_000_000 }), 422, 'STOREFRONT_COLLECTION_PARTS_INVALID', 'partsPageId'],
      ['a block that is not a whole number', words({ partsPageId: 'x' }), 400, 'VALIDATION_ERROR', ''],
    ];
    for (const [what, body, status, code, field] of refusals) {
      const res = await erp.put('/api/storefront/collections', body);
      if (res.status !== status || res.body.code !== code || (field && res.body.details?.field !== field)) wrong.push(`${what}: ${res.status} ${res.body.code} ${JSON.stringify(res.body.details)}`);
    }

    // 2) the page's parts are saved, and a save without them (a caller made before the piece) changes none of them
    const full = await erp.put('/api/storefront/collections', words({
      headerStyle: 'large', mobileImageAssetId: phone.id, gridImageAssetId: grid.id, gridImageAlt: 'دست سازنده', gridCaption: '  هر قطعه با دست  ', partsPageId: block.id,
    }));
    const row = (full.body.data ?? {}) as Body;
    if (full.status !== 200 || row.headerStyle !== 'large' || row.mobileImageAssetId !== phone.id || row.gridImageAssetId !== grid.id || row.gridCaption !== 'هر قطعه با دست' || row.partsPageId !== block.id
      || row.mobileImageTitle !== `عکس صفحهٔ کالکشن 2 ${tag}` || row.gridImageUsable !== true) {
      wrong.push(`the full save: ${full.status} ${JSON.stringify(full.body).slice(0, 400)}`);
    }
    const old = await erp.put('/api/storefront/collections', { name: main, intro: 'بند نخست تازه.\n\nبند دوم.', imageAssetId: head.id, imageAlt: 'کاشی', morePageId: null, version: 1 });
    const [kept] = await orm.select().from(storefrontCollections).where(eq(storefrontCollections.name, main));
    if (old.status !== 200 || kept?.version !== 2 || kept.headerStyle !== 'large' || kept.mobileImageAssetId !== phone.id || kept.gridImageAssetId !== grid.id || kept.gridCaption !== 'هر قطعه با دست' || kept.partsPageId !== block.id) {
      wrong.push(`a save by a caller made before the piece: ${old.status} ${JSON.stringify(kept)}`);
    }
    // a block a collection draws is not removed, and its screen names the collection
    const blockDetail = (await erp.get(`/api/storefront/pages/${block.id}`)).body.data;
    const removeBlock = await erp.del(`/api/storefront/pages/${block.id}?version=${Number(blockDetail?.version)}`);
    if (removeBlock.status !== 422 || removeBlock.body.code !== 'STOREFRONT_PAGE_BLOCK_IN_USE' || !String(removeBlock.body.error ?? removeBlock.body.message ?? '').includes(`کالکشن ${main}`)
      || !JSON.stringify(blockDetail?.usedBy ?? []).includes(`کالکشن ${main}`)) {
      wrong.push(`removing a block a collection draws: ${removeBlock.status} ${removeBlock.body.code}, used by ${JSON.stringify(blockDetail?.usedBy)}`);
    }

    // the other collections: two with an image (one of them has nothing else), the off-site one with an image is not one
    await erp.put('/api/storefront/collections', { name: second, intro: '', imageAssetId: otherImage.id, imageAlt: '', morePageId: null, version: 0 });
    await erp.put('/api/storefront/collections', { name: offSite, intro: '', imageAssetId: otherImage.id, imageAlt: '', morePageId: null, version: 0 });

    // 3) the site: only what a visitor sees
    const answer = await pageOf(main);
    const page = (answer.body.data ?? {}) as Body & { parts?: Body[]; others?: Body[] };
    if (answer.status !== 200 || keys(page) !== 'gridCaption,gridImage,headerStyle,image,intro,mobileImage,moreHref,name,others,parts' || page.name !== main || page.headerStyle !== 'large'
      || (page.image as Body)?.sha256 !== head.sha256 || (page.mobileImage as Body)?.sha256 !== phone.sha256 || (page.gridImage as Body)?.sha256 !== grid.sha256
      || (page.gridImage as Body)?.alt !== 'دست سازنده' || page.gridCaption !== 'هر قطعه با دست' || keys(page.mobileImage) !== 'alt,height,sha256,thumb,width') {
      wrong.push(`the collection's page: ${answer.status} ${JSON.stringify(page).slice(0, 600)}`);
    }
    const partsText = JSON.stringify(page.parts ?? []);
    if ((page.parts ?? []).length !== 1 || !partsText.includes(`داستان منتشرشده ${tag}`) || partsText.includes(`پیش‌نویس ${tag}`)) wrong.push(`the block's sections: ${partsText.slice(0, 300)}`);
    const others = (page.others ?? []).map(o => `${String(o.name)}:${keys(o)}`);
    if (others.length !== 1 || others[0] !== `${second}:image,name`) wrong.push(`the other collections: ${JSON.stringify(page.others)}`);
    const whole = JSON.stringify(answer.body);
    if (/"id"|AssetId|PageId|version|updatedBy|createdBy/.test(whole)) wrong.push(`the page carries a field of the ERP: ${whole.slice(0, 300)}`);
    for (const [what, sha256] of [['the phone crop', phone.sha256], ['the photo among the products', grid.sha256]] as const) {
      if (await media(sha256) !== '200/200') wrong.push(`the file of ${what}: ${await media(sha256)}`);
    }
    // a collection with nothing written still has its page (the others); one not on the site, or no collection, has none
    const bare = await pageOf(third);
    const bareKeys = (bare.body.data ?? {}) as Body & { others?: Body[] };
    if (bare.status !== 200 || bareKeys.intro !== '' || bareKeys.image !== null || bareKeys.headerStyle !== 'large' || (bareKeys.others ?? []).map(o => o.name).join('|') !== [second, main].sort((a, b) => a.localeCompare(b, 'fa')).join('|')) {
      wrong.push(`a collection with nothing written: ${bare.status} ${JSON.stringify(bare.body).slice(0, 300)}`);
    }
    const closed = [(await pageOf(offSite)).status, (await pageOf(`هیچ ${tag}`)).status, (await pageOf('ب'.repeat(2001))).status, (await request(app).get(`/api/storefront/v1/collections/${encodeURIComponent(main)}`)).status].join(',');
    if (closed !== '404,404,400,401') wrong.push(`a collection off the site, none by the name, a name no address could carry, no key: ${closed}`);

    // 4) the phone's crop goes with the image it was cut from (even for a caller that does not send it) and with the simple
    // head; without its image the head is simple; the photo among the products taken out is no longer served; the block
    // taken off the site leaves no sections
    const swapped = await erp.put('/api/storefront/collections', { name: main, intro: 'بند نخست تازه.', imageAssetId: otherImage.id, imageAlt: '', morePageId: null, version: 2 });
    if (swapped.status !== 200 || swapped.body.data?.mobileImageAssetId !== null || swapped.body.data?.gridImageAssetId !== grid.id) wrong.push(`a new image by a caller made before the piece: ${swapped.status} ${JSON.stringify(swapped.body.data).slice(0, 300)}`);
    const simple = await erp.put('/api/storefront/collections', words({ imageAssetId: head.id, headerStyle: 'small', mobileImageAssetId: phone.id, gridImageAssetId: grid.id, gridCaption: 'هر قطعه با دست', partsPageId: block.id, version: 3 }));
    if (simple.status !== 200 || simple.body.data?.mobileImageAssetId !== null || ((await pageOf(main)).body.data as Body)?.mobileImage !== null) wrong.push(`the simple head keeps a phone crop: ${simple.status} ${JSON.stringify(simple.body.data).slice(0, 300)}`);
    const noImage = await erp.put('/api/storefront/collections', words({ imageAssetId: null, mobileImageAssetId: phone.id, gridImageAssetId: grid.id, gridCaption: 'هر قطعه با دست', partsPageId: block.id, version: 4 }));
    if (noImage.status !== 200 || noImage.body.data?.mobileImageAssetId !== null || noImage.body.data?.imageAlt !== '') wrong.push(`a save without the image: ${noImage.status} ${JSON.stringify(noImage.body.data).slice(0, 300)}`);
    const withoutImage = (await pageOf(main)).body.data as Body;
    if (withoutImage?.image !== null || withoutImage?.mobileImage !== null || await media(phone.sha256) !== '404/404') wrong.push(`the page without its image: ${JSON.stringify(withoutImage).slice(0, 300)}, phone file ${await media(phone.sha256)}`);
    const noGrid = await erp.put('/api/storefront/collections', words({ imageAssetId: null, gridImageAssetId: null, gridCaption: 'هر قطعه با دست', partsPageId: block.id, version: 5 }));
    if (noGrid.status !== 200 || noGrid.body.data?.gridCaption !== '' || await media(grid.sha256) !== '404/404') wrong.push(`the photo among the products taken out: ${noGrid.status}, file ${await media(grid.sha256)}`);
    const blockNow = (await erp.get(`/api/storefront/pages/${block.id}`)).body.data;
    const unpublished = await erp.post(`/api/storefront/pages/${block.id}/unpublish`, { version: Number(blockNow?.version) });
    if (unpublished.status !== 200 || JSON.stringify(((await pageOf(main)).body.data as Body)?.parts) !== '[]') wrong.push(`the block taken off the site: ${unpublished.status}`);

    // 5) the rules of migration 0052 hold against a direct write
    const direct: Array<[string, () => Promise<unknown>]> = [
      ['a head nobody made', () => orm.execute(sql`UPDATE storefront_collections SET header_style = 'huge' WHERE name = ${main}`)],
      ['a line past its length', () => orm.execute(sql`UPDATE storefront_collections SET grid_caption = ${'ب'.repeat(81)} WHERE name = ${main}`)],
      ['a line with a control character', () => orm.execute(sql`UPDATE storefront_collections SET grid_caption = ${`خط${String.fromCharCode(7)}`} WHERE name = ${main}`)],
      ['an alternative text past its length', () => orm.execute(sql`UPDATE storefront_collections SET grid_image_alt = ${'ب'.repeat(121)} WHERE name = ${main}`)],
      ['an image that does not exist', () => orm.execute(sql`UPDATE storefront_collections SET grid_image_asset_id = 2000000000 WHERE name = ${main}`)],
      ['a block that does not exist', () => orm.execute(sql`UPDATE storefront_collections SET parts_page_id = 2000000000 WHERE name = ${main}`)],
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
    for (const file of files) {
      await fs.rm(file, { force: true }).catch(() => undefined);
      await fs.rmdir(path.dirname(file)).catch(() => undefined);
    }
    await orm.delete(storefrontCollections).where(like(storefrontCollections.name, `%${tag}`)).catch(() => undefined);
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
