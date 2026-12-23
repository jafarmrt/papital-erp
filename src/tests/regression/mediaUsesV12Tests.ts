import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import sharp from 'sharp';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { TestCaseResult } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  activityLogs, appSettings, mediaAssets, mediaSections, storefrontCampaigns, storefrontCollections, storefrontContentAssets, storefrontNews, storefrontNotices,
  storefrontPages, storefrontProducts,
} from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import type { MediaUse } from '../../lib/media/mediaUses.js';
import type { Harness, Session, ShouldRun } from '../security/workflowTestHarness.js';
import { createTestItem } from '../fixtures/factories.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * Full review fixes, package 6 piece 4: the media library says where the site uses a file, and a delete or a replacement
 * of such a file needs the user's confirmation, on real Express routes and PostgreSQL. Before, both went through at once.
 */
export async function runMediaUsesV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_media_uses_v12',
      'v12: the media library lists every place of the site that uses a file (drafts by name only to site users), and refuses to delete or replace such a file without the confirm flag',
      ['v12', 'package6', 'media', 'storefront', 'permissions'], usesCase],
  ]);
}

async function usesCase(h: Harness, wrong: string[]): Promise<string> {
  const tag = `${h.tag}7`;
  const savedDir = process.env.MEDIA_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-media-uses-'));
  process.env.MEDIA_DIR = dir;
  const made = { assets: [] as number[], pages: [] as number[], news: [] as number[], collections: [] as number[], campaigns: [] as number[], notices: [] as number[], product: 0, section: 0 };
  const [newsSwitch] = await orm.select().from(appSettings).where(eq(appSettings.key, 'sf_news_enabled'));
  const [homeBefore] = await orm.select().from(storefrontPages).where(eq(storefrontPages.kind, 'home'));
  try {
    const uploader = await h.sessionWith(['media.view', 'media.upload']);
    const manager = await h.sessionWith(['media.view', 'media.manage']);
    const siteManager = await h.sessionWith(['media.view', 'media.manage', 'site_content.view']);
    const reader = await h.sessionWith(['media.view']);
    const jpeg = () => sharp(crypto.randomBytes(300 * 200 * 3), { raw: { width: 300, height: 200, channels: 3 } }).jpeg().toBuffer();
    const app = h.app as Parameters<typeof request>[0];
    const as = (s: Session) => ({
      uses: async (id: number) => {
        const res = await request(app).get(`/api/media/assets/${id}/uses`).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken);
        return { status: res.status, data: (res.body.data ?? []) as MediaUse[] };
      },
      remove: (id: number, query = '') => request(app).delete(`/api/media/assets/${id}${query}`).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken),
      replace: async (id: number, query = '') => request(app).put(`/api/media/assets/${id}/content${query}`).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken)
        .set('Content-Type', 'image/jpeg').set('X-File-Name', 'new.jpg').send(await jpeg()),
    });
    const [section] = await orm.insert(mediaSections).values({ kind: 'custom', title: `جای عکس ${tag}` }).returning({ id: mediaSections.id });
    made.section = section.id;
    const file = async (over: Partial<typeof mediaAssets.$inferInsert> = {}) => {
      const [row] = await orm.insert(mediaAssets).values({
        sectionId: section.id, kind: 'image', title: '', originalName: `a-${tag}.jpg`, mimeType: 'image/jpeg', sizeBytes: 100,
        sha256: crypto.randomBytes(32).toString('hex'), width: 300, height: 200, lightBytes: 10, thumbBytes: 10, createdByUserId: null, ...over,
      }).returning({ id: mediaAssets.id });
      made.assets.push(row.id);
      return row.id;
    };
    const told = (uses: MediaUse[]) => uses.map(use => `${use.kind}:${use.title}:${use.onSite ? 'on' : 'off'}`).join('|');
    const usesAre = async (what: string, id: number, expected: string, session = siteManager) => {
      const answer = await as(session).uses(id);
      if (answer.status !== 200 || told(answer.data) !== expected) wrong.push(`${what}: ${answer.status} ${told(answer.data)}, not ${expected}`);
    };

    // 1) a file no part of the site names: no uses, deleted at once as before
    const free = await file();
    await usesAre('an unused file', free, '');
    const freeGone = await as(manager).remove(free);
    if (freeGone.status !== 200) wrong.push(`deleting an unused file: ${freeGone.status}`);

    // 2) pages: a draft (its name only for a site user), the copy on the site after the draft dropped it, the home page
    const gallery = (...ids: number[]) => ({ kind: 'gallery' as const, background: 'white' as const, title: '', images: ids.map(assetId => ({ assetId, alt: 'عکس' })) });
    const page = async (title: string, over: Partial<typeof storefrontPages.$inferInsert>) => {
      const [row] = await orm.insert(storefrontPages).values({ slug: `uses-${made.pages.length}-${tag}`, title, kind: 'custom', ...over }).returning();
      made.pages.push(row.id);
      return row;
    };
    const copyOf = (title: string, sections: ReturnType<typeof gallery>[]) => ({
      published: { title, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections } as unknown as (typeof storefrontPages.$inferInsert)['published'],
      publishedAt: '2026-01-01T00:00:00Z',
    });
    const name = (contentKind: 'page' | 'news', contentId: number, assetId: number) => orm.insert(storefrontContentAssets).values({ contentKind, contentId, assetId });
    const drafted = await file();
    // a number inside a longer number is not the file
    await page(`پیش‌نویس ${tag}`, { sections: [gallery(drafted)] });
    await page(`شمارهٔ بلندتر ${tag}`, { sections: [gallery(Number(`${drafted}7`))] });
    await usesAre('a draft, for a site user', drafted, `page:پیش‌نویس ${tag}:off`);
    await usesAre('a draft, for a library manager', drafted, 'page::off', manager);
    const shownFile = await file();
    const shown = await page(`نام تازهٔ پیش‌نویس ${tag}`, { sections: [], ...copyOf(`صفحهٔ روی سایت ${tag}`, [gallery(shownFile)]) });
    await name('page', shown.id, shownFile);
    await usesAre('the copy on the site', shownFile, `page:صفحهٔ روی سایت ${tag}:on`, manager);
    const shared = await file();
    await page(`عکس اشتراک ${tag}`, { sections: [], shareImageAssetId: shared });
    await usesAre('a share image', shared, `page:عکس اشتراک ${tag}:off`);

    // 3) the news: on the site only while the news are on and its day has come
    const newsFile = await file();
    const newsRow = async (title: string, day: string) => {
      const [row] = await orm.insert(storefrontNews).values({
        slug: `uses-${made.news.length}-${tag}`, title, coverAssetId: newsFile, sections: [],
        published: { title, summary: '', coverAssetId: newsFile, newsDate: day, seoTitle: '', seoDescription: '', sections: [] } as unknown as (typeof storefrontNews.$inferInsert)['published'],
        publishedAt: '2026-01-01T00:00:00Z', publishedDate: day,
      }).returning({ id: storefrontNews.id });
      made.news.push(row.id);
      await name('news', row.id, newsFile);
    };
    await newsRow(`خبر امروز ${tag}`, '2020-01-01');
    await newsRow(`خبر آینده ${tag}`, '2099-01-01');
    const news = async (value: string) => {
      await orm.insert(appSettings).values({ key: 'sf_news_enabled', value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
      invalidateSettingsCache();
    };
    await news('1');
    await usesAre('the news', newsFile, `news:خبر امروز ${tag}:on|news:خبر آینده ${tag}:off`);
    await news('0');
    await usesAre('the news switched off', newsFile, `news:خبر امروز ${tag}:off|news:خبر آینده ${tag}:off`);

    // 4) a «بستهٔ بخش‌ها» is on the site only where a campaign page or a collection there draws it; the collection's three
    //    images, a campaign's hero, a notice's image
    const blockFile = await file();
    const block = await page(`بسته ${tag}`, { kind: 'block', sections: [gallery(blockFile)], ...copyOf(`بسته ${tag}`, [gallery(blockFile)]) });
    await name('page', block.id, blockFile);
    await usesAre('a block no page draws', blockFile, `block:بسته ${tag}:off`);
    const parts = await file();
    const [collection] = await orm.insert(storefrontCollections).values({ name: `کالکشن ${tag}`, gridImageAssetId: parts, partsPageId: block.id }).returning({ id: storefrontCollections.id });
    made.collections.push(collection.id);
    const [hidden] = await orm.insert(storefrontCollections).values({ name: `کالکشن پنهان ${tag}`, mobileImageAssetId: parts, showOnSite: 0 }).returning({ id: storefrontCollections.id });
    made.collections.push(hidden.id);
    const [campaign] = await orm.insert(storefrontCampaigns).values({ slug: `uses-${tag}`, title: `ویژه ${tag}`, source: 'collection', collection: `کالکشن ${tag}`, heroAssetId: parts, isActive: 0 }).returning({ id: storefrontCampaigns.id });
    made.campaigns.push(campaign.id);
    const [notice] = await orm.insert(storefrontNotices).values({ kind: 'popup', title: `اعلان ${tag}`, body: 'متن', imageAssetId: parts, enabled: 1 }).returning({ id: storefrontNotices.id });
    made.notices.push(notice.id);
    await usesAre('a block of a collection on the site', blockFile, `block:بسته ${tag}:on`);
    await usesAre('collections, a campaign and a notice', parts,
      `collection:کالکشن ${tag}:on|collection:کالکشن پنهان ${tag}:off|campaign:ویژه ${tag}:off|notice:اعلان ${tag}:on`);
    await orm.update(storefrontCampaigns).set({ isActive: 1 }).where(eq(storefrontCampaigns.id, campaign.id));
    await orm.update(storefrontNotices).set({ startsOn: '2099-01-01' }).where(eq(storefrontNotices.id, notice.id));
    await usesAre('an open campaign and a notice before its days', parts,
      `collection:کالکشن ${tag}:on|collection:کالکشن پنهان ${tag}:off|campaign:ویژه ${tag}:on|notice:اعلان ${tag}:off`);

    // 5) the image of a published product
    const item = await createTestItem({ type: 'product' });
    made.product = item.id;
    const photo = await file({ itemId: item.id });
    await usesAre('a product that is not on the site', photo, '');
    await orm.insert(storefrontProducts).values({ itemId: item.id, slug: `uses-${tag}`, isPublished: 1 });
    const [photoUse] = (await as(siteManager).uses(photo)).data;
    if (photoUse?.kind !== 'product' || photoUse.onSite !== true || !photoUse.title) wrong.push(`the image of a published product: ${JSON.stringify(photoUse)}`);

    // 6) delete and replace: refused with the places named, nothing changed; the flag goes on; the audit row keeps the places
    const stored = async (id: number) => (await orm.select().from(mediaAssets).where(eq(mediaAssets.id, id)))[0];
    const before = await stored(shownFile);
    const refused = [await as(manager).remove(shownFile), await as(manager).replace(shownFile)];
    for (const res of refused) {
      const body = res.body as { code?: string; message?: string; details?: { uses?: MediaUse[] } };
      if (res.status !== 409 || body.code !== 'MEDIA_IN_USE' || !body.message?.includes(`صفحهٔ روی سایت ${tag}`) || body.details?.uses?.length !== 1) {
        wrong.push(`an unconfirmed change: ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
      }
    }
    if (JSON.stringify(await stored(shownFile)) !== JSON.stringify(before)) wrong.push('a refused change wrote something');
    const hiddenName = await as(manager).remove(drafted);
    if (hiddenName.status !== 409 || JSON.stringify(hiddenName.body).includes(`پیش‌نویس ${tag}`)) wrong.push(`the refusal told a draft's name: ${hiddenName.status}`);
    const badFlag = await as(manager).remove(shownFile, '?confirmUse=yes');
    if (badFlag.status !== 400) wrong.push(`an unknown confirm value: ${badFlag.status}`);
    const replaced = await as(manager).replace(shownFile, '?confirmUse=1');
    const afterReplace = await stored(shownFile);
    if (replaced.status !== 200 || afterReplace.sha256 === before.sha256 || afterReplace.isDeleted !== 0) wrong.push(`a confirmed replacement: ${replaced.status} ${JSON.stringify(replaced.body).slice(0, 200)}`);
    const gone = await as(manager).remove(shownFile, '?confirmUse=1');
    if (gone.status !== 200 || (await stored(shownFile)).isDeleted !== 1) wrong.push(`a confirmed delete: ${gone.status}`);
    const audits = await orm.select().from(activityLogs).where(and(eq(activityLogs.entity, 'کتابخانه تصاویر'), eq(activityLogs.entityId, String(shownFile)))).orderBy(desc(activityLogs.id));
    if (audits.length !== 2 || audits.some(row => !JSON.stringify(row).includes(`صفحهٔ روی سایت ${tag}`))) wrong.push(`the audit rows keep the places: ${audits.length}`);
    if ((await as(siteManager).uses(shownFile)).status !== 404) wrong.push('the uses of a deleted file are not 404');

    // 7) rights: the uses are read by who may change a file, and the flag gives no right over another user's file
    if ((await as(reader).uses(parts)).status !== 403) wrong.push('a reader of the library may ask for the uses');
    const notOwn = [await as(uploader).remove(parts, '?confirmUse=1'), await as(uploader).replace(parts, '?confirmUse=1')];
    if (notOwn.some(res => res.status !== 403)) wrong.push(`the flag over another user's file: ${notOwn.map(res => res.status).join(', ')}`);

    // 8) the home page, by its own row
    if (homeBefore) {
      const homeFile = await file();
      await orm.update(storefrontPages).set({ shareImageAssetId: homeFile }).where(eq(storefrontPages.id, homeBefore.id));
      const homeUses = (await as(manager).uses(homeFile)).data;
      if (homeUses.length !== 1 || homeUses[0].kind !== 'home' || homeUses[0].onSite) wrong.push(`the home page's draft: ${JSON.stringify(homeUses)}`);
    } else {
      wrong.push('setup: no home page row');
    }
    return 'drafts, copies, news, blocks, collections, campaigns, notices and products were named; unconfirmed changes refused';
  } finally {
    if (homeBefore) await orm.update(storefrontPages).set({ shareImageAssetId: homeBefore.shareImageAssetId }).where(eq(storefrontPages.id, homeBefore.id));
    if (made.collections.length) await orm.delete(storefrontCollections).where(inArray(storefrontCollections.id, made.collections));
    if (made.campaigns.length) await orm.delete(storefrontCampaigns).where(inArray(storefrontCampaigns.id, made.campaigns));
    if (made.notices.length) await orm.delete(storefrontNotices).where(inArray(storefrontNotices.id, made.notices));
    if (made.assets.length) await orm.delete(storefrontContentAssets).where(inArray(storefrontContentAssets.assetId, made.assets));
    if (made.pages.length) await orm.delete(storefrontPages).where(inArray(storefrontPages.id, made.pages));
    if (made.news.length) await orm.delete(storefrontNews).where(inArray(storefrontNews.id, made.news));
    if (made.product) await orm.delete(storefrontProducts).where(eq(storefrontProducts.itemId, made.product));
    if (made.assets.length) await orm.delete(mediaAssets).where(inArray(mediaAssets.id, made.assets));
    if (made.section) await orm.delete(mediaSections).where(eq(mediaSections.id, made.section));
    if (newsSwitch) await orm.update(appSettings).set({ value: newsSwitch.value }).where(eq(appSettings.key, 'sf_news_enabled'));
    else await orm.delete(appSettings).where(eq(appSettings.key, 'sf_news_enabled'));
    invalidateSettingsCache();
    if (savedDir === undefined) delete process.env.MEDIA_DIR; else process.env.MEDIA_DIR = savedDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
