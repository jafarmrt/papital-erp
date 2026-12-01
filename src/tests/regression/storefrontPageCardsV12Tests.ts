import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { appSettings, itemPrices, items, mediaAssets, mediaSections, storefrontContentAssets, storefrontNews, storefrontPages, storefrontProducts } from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';
import { HOME_PAGE_SLUG } from '../../lib/storefront/storefrontPageRules.js';

/**
 * Site design piece 12 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.8, `AGENTS.md` §1.9c), on real Express routes and
 * PostgreSQL: «کاشی‌های عکس‌دار» and «گام‌ها». A save refuses a link of another scheme, a product that is not in the ERP,
 * an unknown field and a seventh tile; a publish refuses a tile with no photo. The site gets each tile as its photo by
 * file key, its words and where its link leads now (a product off the site leads nowhere), never an id of the library,
 * of an item or of the link; a tile whose photo left the library is left out; a step's photo is optional.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontPageCardsV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_page_cards_v12_design12';
  if (!shouldRun(id, 'v12', 'storefront', 'pages', 'security')) return results;

  const name = 'site design piece 12: tiles and steps are checked on save and publish, and the site gets each tile by file key with where its link leads now, without ids';
  const tStart = Date.now();
  const pageIds: number[] = [];
  const newsIds: number[] = [];
  const assetIds: number[] = [];
  const itemIds: number[] = [];
  const files: string[] = [];
  let sectionId = 0;
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  const [savedHome] = await orm.select().from(storefrontPages).where(eq(storefrontPages.slug, HOME_PAGE_SLUG));
  const savedHomeAssets = savedHome
    ? await orm.select().from(storefrontContentAssets).where(and(eq(storefrontContentAssets.contentKind, 'page'), eq(storefrontContentAssets.contentId, savedHome.id)))
    : [];
  try {
    if (!savedHome) throw new Error('no home page row');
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
    const retailList = `تکی کاشی‌ها ${tag}`;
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

    // two images of the library with their files, an item on the site in a collection and one that is not on the site
    const [section] = await orm.insert(mediaSections).values({ kind: 'custom', title: `کاشی‌ها ${tag}` }).returning({ id: mediaSections.id });
    sectionId = section.id;
    const image = async (n: number) => {
      const sha256 = `${String(n).repeat(8)}${tag}`.padEnd(64, 'd').slice(0, 64);
      const [asset] = await orm.insert(mediaAssets).values({
        sectionId, kind: 'image', title: `کاشی ${n} ${tag}`, originalName: `tile-${n}.jpg`, mimeType: 'image/jpeg', sizeBytes: 1000,
        sha256, width: 1080, height: 1350, lightBytes: 12, thumbBytes: 12,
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
    const [first, second] = [await image(4), await image(5)];
    const collection = `کالکشن کاشی ${tag}`;
    const ring = await createTestItem({ name: `انگشتر کاشی ${tag}`, code: `TL-P1-${tag}` });
    const hidden = await createTestItem({ name: `پنهان کاشی ${tag}`, code: `TL-P2-${tag}` });
    itemIds.push(ring.id, hidden.id);
    await orm.update(items).set({ collections: [collection] }).where(inArray(items.id, itemIds));
    for (const item of [ring, hidden]) await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money('3100000'), currency: 'IRR' });
    const ringSlug = `tile-ring-${tag}`;
    const pub = await erp.put(`/api/storefront/products/${ring.id}`, { published: true, slug: ringSlug, seoTitle: '', seoDescription: '', sortOrder: 1, version: 0 });
    if (pub.status !== 200) throw new Error(`publishing an item: ${pub.status} ${JSON.stringify(pub.body)}`);

    // a page a tile leads to, on the site
    const targetSlug = `tile-target-${tag}`;
    const target = await erp.post('/api/storefront/pages', { title: `مقصد کاشی ${tag}`, slug: targetSlug, template: null });
    const targetId = Number(target.body.data?.id);
    pageIds.push(targetId);
    const targetSaved = await erp.put(`/api/storefront/pages/${targetId}`, {
      title: `مقصد کاشی ${tag}`, slug: targetSlug, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null,
      sections: [{ kind: 'button', background: 'white', label: 'محصولات', href: '/products' }], version: 1,
    });
    const targetOn = await erp.post(`/api/storefront/pages/${targetId}/publish`, { version: Number(targetSaved.body.data?.version) });
    if (targetOn.status !== 200) throw new Error(`publishing the target page: ${targetOn.status} ${JSON.stringify(targetOn.body)}`);

    const slug = `tiles-${tag}`;
    const created = await erp.post('/api/storefront/pages', { title: `کاشی‌ها ${tag}`, slug, template: null });
    if (created.status !== 201) throw new Error(`a new page: ${created.status} ${JSON.stringify(created.body)}`);
    const pageId = Number(created.body.data.id);
    pageIds.push(pageId);
    const link = (over: Body) => ({ kind: 'product', target: '', itemId: null, campaignId: null, pageId: null, newsId: null, ...over });
    const tile = (over: Body = {}) => ({ imageAssetId: first.id, imageAlt: 'کاشی', title: 'گوشواره', text: 'انتخاب سریع', link: null, ...over });
    const tiles = (list: unknown[]) => ({ kind: 'tiles', background: 'white', title: 'خرید سریع', buttonLabel: 'همهٔ محصولات', buttonHref: '/products', tiles: list });
    const steps = {
      kind: 'steps', background: 'dark', title: 'چطور ساخته می‌شود', buttonLabel: '', buttonHref: '',
      steps: [{ imageAssetId: second.id, imageAlt: 'رنگ', title: 'طرح و برش', text: 'با دست' }, { imageAssetId: null, imageAlt: '', title: 'رنگ و نقش', text: '' }],
    };
    let version = 1;
    const save = async (list: unknown[]) => {
      const res = await erp.put(`/api/storefront/pages/${pageId}`, { title: `کاشی‌ها ${tag}`, slug, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections: list, version });
      if (res.status === 200) version = Number(res.body.data.version);
      return res;
    };

    // 1) what a save refuses: a link of another scheme, a product the ERP does not have, an unknown field, a seventh tile
    const refusals: Array<[string, unknown[], string]> = [
      ['a javascript link', [tiles([tile({ link: link({ kind: 'url', target: 'javascript:alert(1)' }) })])], 'STOREFRONT_PAGE_LINK_INVALID'],
      ['an unknown product', [tiles([tile({ link: link({ itemId: 2_000_000_000 }) })])], 'STOREFRONT_PAGE_LINK_UNKNOWN'],
      ['an unknown field', [tiles([{ ...tile(), href: '/x' }])], 'STOREFRONT_PAGE_FIELD_UNKNOWN'],
      ['seven tiles', [tiles(Array.from({ length: 7 }, () => tile()))], 'STOREFRONT_PAGE_TOO_MANY'],
      ['five steps', [{ ...steps, steps: Array.from({ length: 5 }, () => steps.steps[1]) }], 'STOREFRONT_PAGE_TOO_MANY'],
    ];
    for (const [what, list, code] of refusals) {
      const res = await save(list);
      if (res.status < 400 || res.status >= 500 || res.body.code !== code) wrong.push(`${what}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    // 2) a draft may hold a tile with no photo; a publish may not
    const half = await save([tiles([tile(), tile({ imageAssetId: null })]), steps]);
    const early = await erp.post(`/api/storefront/pages/${pageId}/publish`, { version });
    if (half.status !== 200 || early.status !== 422 || early.body.code !== 'STOREFRONT_PAGE_UNFINISHED') wrong.push(`publishing a tile with no photo: ${half.status} ${early.status} ${JSON.stringify(early.body)}`);

    // 3) published: each tile by file key and where its link leads now, a path with its filter kept, no id anywhere
    const full = await save([
      tiles([
        tile({ link: link({ itemId: ring.id }) }), tile({ imageAssetId: second.id, title: 'هدیه ارزان', link: link({ kind: 'path', target: '/products?max=1000000' }) }),
        tile({ title: 'پنهان', link: link({ itemId: hidden.id }) }), tile({ title: 'کالکشن', text: '', link: link({ kind: 'collection', target: collection }) }),
        tile({ title: 'صفحه', text: '', link: link({ kind: 'content', pageId: targetId }) }),
      ]),
      steps,
    ]);
    const published = await erp.post(`/api/storefront/pages/${pageId}/publish`, { version });
    if (full.status !== 200 || published.status !== 200) throw new Error(`publishing: ${full.status} ${published.status} ${JSON.stringify(published.body)}`);
    const read = await site(`/pages/${slug}`);
    const [gotTiles, gotSteps] = ((read.body.data ?? {}).sections ?? []) as Body[];
    const cards = (gotTiles?.tiles ?? []) as Body[];
    if (read.status !== 200 || keys(gotTiles) !== 'background,buttonHref,buttonLabel,kind,tiles,title' || cards.some(card => keys(card) !== 'external,href,image,text,title')) {
      wrong.push(`the tiles' fields: ${read.status} ${JSON.stringify(gotTiles)}`);
    }
    const hrefs = cards.map(card => card.href);
    const wantHrefs = [`/p/${ringSlug}`, '/products?max=1000000', '', `/collections/${encodeURIComponent(collection)}`, `/pages/${targetSlug}`];
    if (JSON.stringify(hrefs) !== JSON.stringify(wantHrefs) || cards.some(card => card.external !== false)) wrong.push(`where the tiles lead: ${JSON.stringify(hrefs)}`);
    if ((cards[0]?.image as Body)?.sha256 !== first.sha256 || keys(cards[0]?.image) !== 'alt,height,sha256,thumb,width' || (cards[1]?.image as Body)?.sha256 !== second.sha256) wrong.push(`the tiles' photos: ${JSON.stringify(cards.map(card => card.image))}`);
    const stepCards = (gotSteps?.steps ?? []) as Body[];
    if (keys(gotSteps) !== 'background,buttonHref,buttonLabel,kind,steps,title' || stepCards.length !== 2 || stepCards.some(step => keys(step) !== 'image,text,title')
      || (stepCards[0].image as Body)?.sha256 !== second.sha256 || stepCards[1].image !== null) {
      wrong.push(`the steps: ${JSON.stringify(gotSteps)}`);
    }
    const text = JSON.stringify(read.body);
    for (const leak of ['assetId', 'imageAssetId', 'itemId', 'pageId', 'campaignId', '"link"', '"id"', 'version', 'updatedBy']) {
      if (text.includes(leak)) wrong.push(`the answer carries «${leak}»`);
    }
    for (const sha of [first.sha256, second.sha256]) {
      const served = await site(`/media/${sha}.webp`);
      if (served.status !== 200) wrong.push(`a tile's photo was not served: ${served.status}`);
    }

    // the page a tile leads to says so before it is removed or taken off the site; off the site, the tile leads nowhere
    const targetDetail = (await erp.get(`/api/storefront/pages/${targetId}`)).body.data as Body;
    if (JSON.stringify(targetDetail?.linkedFromPages) !== JSON.stringify([`صفحهٔ «کاشی‌ها ${tag}»`])) wrong.push(`the pages linking to the target: ${JSON.stringify(targetDetail?.linkedFromPages)}`);
    const targetOff = await erp.post(`/api/storefront/pages/${targetId}/unpublish`, { version: Number(targetDetail?.version) });
    const afterOff = ((((await site(`/pages/${slug}`)).body.data?.sections ?? []) as Body[])[0]?.tiles ?? []) as Body[];
    if (targetOff.status !== 200 || afterOff[4]?.href !== '') wrong.push(`a tile to a page taken off the site: ${targetOff.status} ${JSON.stringify(afterOff[4])}`);

    // the home page takes tiles too, its links read with its own
    const homeForm = (list: unknown[], homeVersion: number) => ({ title: 'صفحهٔ اصلی', slug: HOME_PAGE_SLUG, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections: list, version: homeVersion });
    const homeSaved = await erp.put(`/api/storefront/pages/${savedHome.id}`, homeForm([tiles([tile({ link: link({ itemId: ring.id }) }), tile({ imageAssetId: second.id, link: link({ kind: 'path', target: '/products?max=1000000' }) })])], savedHome.version));
    const homeOn = await erp.post(`/api/storefront/pages/${savedHome.id}/publish`, { version: Number(homeSaved.body.data?.version) });
    const homeTiles = ((((await site('/home')).body.data?.sections ?? []) as Body[])[0]?.tiles ?? []) as Body[];
    if (homeOn.status !== 200 || JSON.stringify(homeTiles.map(card => card.href)) !== JSON.stringify([`/p/${ringSlug}`, '/products?max=1000000'])) {
      wrong.push(`the home page's tiles: ${homeSaved.status} ${homeOn.status} ${JSON.stringify(homeTiles)}`);
    }

    // a news item a tile leads to names that page too, even while the tile waits in a draft
    const news = await erp.post('/api/storefront/news', { title: `خبر کاشی ${tag}`, slug: `tile-news-${tag}` });
    const newsId = Number(news.body.data?.id);
    newsIds.push(newsId);
    if (news.status !== 201) throw new Error(`a news item: ${news.status} ${JSON.stringify(news.body)}`);
    const targetNow = (await erp.get(`/api/storefront/pages/${targetId}`)).body.data as Body;
    const toNews = await erp.put(`/api/storefront/pages/${targetId}`, {
      title: `مقصد کاشی ${tag}`, slug: targetSlug, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null,
      sections: [tiles([tile({ link: link({ kind: 'news', newsId }) }), tile()])], version: Number(targetNow?.version),
    });
    const newsDetail = (await erp.get(`/api/storefront/news/${newsId}`)).body.data as Body;
    if (toNews.status !== 200 || JSON.stringify(newsDetail?.linkedFromPages) !== JSON.stringify([`صفحهٔ «مقصد کاشی ${tag}»`])) {
      wrong.push(`the pages linking to a news item: ${toNews.status} ${JSON.stringify(newsDetail?.linkedFromPages)}`);
    }

    // 4) a photo that left the library takes its tiles with it; the step without its photo stays
    await orm.update(mediaAssets).set({ isDeleted: 1 }).where(eq(mediaAssets.id, first.id));
    const later = ((await site(`/pages/${slug}`)).body.data?.sections ?? []) as Body[];
    if (JSON.stringify(((later[0]?.tiles ?? []) as Body[]).map(card => card.title)) !== JSON.stringify(['هدیه ارزان']) || ((later[1]?.steps ?? []) as Body[]).length !== 2) {
      wrong.push(`after a photo left the library: ${JSON.stringify(later)}`);
    }

    if (wrong.length > 0) throw new Error(wrong.join(' | '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'a save refused a javascript link, an unknown product, an unknown field, a seventh tile and a fifth step; a publish refused a tile with no photo; the site got each tile with its photo by file key and the address its link leads to now (a product, a path with its price filter, a collection; a product off the site led nowhere, a page led to its address until it was taken off the site, which the page detail announced), the tiles of the home page were resolved too, a news item named the page whose draft tile leads to it, the steps with and without a photo, and no id of the library, an item or a link; the photos were served; a photo that left the library took its tiles with it',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? err.message : String(err),
    }));
  } finally {
    if (savedHome) {
      // the home row as the test found it
      await orm.delete(storefrontContentAssets).where(and(eq(storefrontContentAssets.contentKind, 'page'), eq(storefrontContentAssets.contentId, savedHome.id))).catch(() => undefined);
      if (savedHomeAssets.length) await orm.insert(storefrontContentAssets).values(savedHomeAssets).catch(() => undefined);
      await orm.update(storefrontPages).set(savedHome).where(eq(storefrontPages.id, savedHome.id)).catch(() => undefined);
    }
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
    if (newsIds.length > 0) await orm.delete(storefrontNews).where(inArray(storefrontNews.id, newsIds)).catch(() => undefined);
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
