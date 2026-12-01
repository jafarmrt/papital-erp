import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { appSettings, mediaAssets, mediaSections, storefrontContentAssets, storefrontPages } from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';

/**
 * Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13, `AGENTS.md` §1.9c), on real Express routes and
 * PostgreSQL: «فیلم کوتاه». A save refuses a video that does not fit the site (not mp4, over 30 MB or 60 seconds, not a
 * video, gone) and a field it does not know; a publish refuses a part with no poster. The site gets the video by file key
 * with its poster, never an id; `GET /videos/<key>.mp4` answers only a video a published page shows (a range of it with
 * 206), not one of a draft or of a part switched off; a preview reads its draft's video under its key alone; the builder's
 * list offers only the videos that fit.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontPageVideoV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_page_video_v12_design17';
  if (!shouldRun(id, 'v12', 'storefront', 'pages', 'security')) return results;

  const name = 'site design piece 17: a short video part is checked on save and publish, the site gets it by file key with its poster, and its file is served (with ranges) only while a published page shows it';
  const tStart = Date.now();
  const pageIds: number[] = [];
  const assetIds: number[] = [];
  const files: string[] = [];
  let sectionId = 0;
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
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

    const base = (await erp.get('/api/storefront/settings')).body.data;
    const on = await erp.put('/api/storefront/settings', {
      cardNumber: '', cardHolder: '', bankName: '', iban: '', freeShippingThreshold: '', reservationHours: 24, retailPriceList: '',
      wholesalePriceList: '', lowStockThreshold: 3, stockDisplay: 'status', warehouseCode: '', whatsappNumber: '', whatsappEnabled: false,
      enabled: true, ordersEnabled: false, treasuryAccountId: 0, openOrdersPerPhone: 3, version: base.version,
    });
    if (on.status !== 200) throw new Error(`turning the site on: ${on.status} ${JSON.stringify(on.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    const site = (url: string) => request(app).get(`/api/storefront/v1${url}`).set('Authorization', `Bearer ${apiKey}`);

    // a poster, a video that fits, one for a draft only, and four that do not fit
    const [section] = await orm.insert(mediaSections).values({ kind: 'custom', title: `فیلم ${tag}` }).returning({ id: mediaSections.id });
    sectionId = section.id;
    const shaOf = (n: number) => `${n}7${tag}`.padEnd(64, 'f').slice(0, 64);
    const write = async (file: string, body: string) => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, body);
      files.push(file);
    };
    const add = async (values: Partial<typeof mediaAssets.$inferInsert> & { sha256: string }) => {
      const [row] = await orm.insert(mediaAssets).values({
        sectionId, kind: 'video', title: `فیلم ${tag}`, originalName: 'clip.mp4', mimeType: 'video/mp4', sizeBytes: 2000, durationSeconds: 12, width: 1920, height: 1080, ...values,
      }).returning({ id: mediaAssets.id });
      assetIds.push(row.id);
      return row.id;
    };
    const poster = await add({ sha256: shaOf(1), kind: 'image', mimeType: 'image/jpeg', originalName: 'poster.jpg', durationSeconds: null, width: 1600, height: 900, lightBytes: 12, thumbBytes: 12 });
    for (const variant of ['light', 'thumb'] as const) await write(mediaFilePath(shaOf(1), variant, 'webp'), `webp-${variant}`);
    const clip = await add({ sha256: shaOf(2), thumbBytes: 10 });
    const clipBytes = '0123456789abcdefghijklmnopqrstuvwxyz';
    await write(mediaFilePath(shaOf(2), 'original', 'mp4'), clipBytes);
    const draftClip = await add({ sha256: shaOf(3), durationSeconds: null });
    await write(mediaFilePath(shaOf(3), 'original', 'mp4'), 'draft-video');
    const tooLarge = await add({ sha256: shaOf(4), sizeBytes: 31 * 1024 * 1024 });
    const tooLong = await add({ sha256: shaOf(5), durationSeconds: 75 });
    const webm = await add({ sha256: shaOf(6), mimeType: 'video/webm', originalName: 'clip.webm' });
    const gone = await add({ sha256: shaOf(7), isDeleted: 1 });
    // a video that fits and no copy of the page ever named
    const fresh = await add({ sha256: shaOf(8) });

    const slug = `video-${tag}`;
    const created = await erp.post('/api/storefront/pages', { title: `فیلم ${tag}`, slug, template: null });
    if (created.status !== 201) throw new Error(`a new page: ${created.status} ${JSON.stringify(created.body)}`);
    const pageId = Number(created.body.data.id);
    pageIds.push(pageId);
    const part = (over: Body = {}) => ({ kind: 'video', background: 'white', title: 'کارگاه', videoAssetId: clip, posterAssetId: poster, caption: 'ساختن یک کاسه', silentLoop: true, ...over });
    let version = 1;
    const save = async (list: unknown[]) => {
      const res = await erp.put(`/api/storefront/pages/${pageId}`, { title: `فیلم ${tag}`, slug, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections: list, version });
      if (res.status === 200) version = Number(res.body.data.version);
      return res;
    };
    const publish = () => erp.post(`/api/storefront/pages/${pageId}/publish`, { version }).then((res) => {
      if (res.status === 200) version = Number(res.body.data.version);
      return res;
    });

    // 1) what a save refuses
    const refusals: Array<[string, Body, string]> = [
      ['a video over 30 MB', part({ videoAssetId: tooLarge }), 'STOREFRONT_PAGE_VIDEO_UNFIT'],
      ['a video over 60 seconds', part({ videoAssetId: tooLong }), 'STOREFRONT_PAGE_VIDEO_UNFIT'],
      ['a video that is not mp4', part({ videoAssetId: webm }), 'STOREFRONT_PAGE_VIDEO_UNFIT'],
      ['a video gone from the library', part({ videoAssetId: gone }), 'STOREFRONT_PAGE_VIDEO_UNFIT'],
      ['an image as the video', part({ videoAssetId: poster }), 'STOREFRONT_PAGE_VIDEO_UNFIT'],
      ['a video the library never had', part({ videoAssetId: 2_000_000_000 }), 'STOREFRONT_PAGE_VIDEO_UNFIT'],
      ['a video as the poster', part({ posterAssetId: clip }), 'STOREFRONT_PAGE_IMAGE_UNKNOWN'],
      ['a video named by text', part({ videoAssetId: String(clip) }), 'STOREFRONT_PAGE_IMAGE_INVALID'],
      ['silent looping as text', part({ silentLoop: 'yes' }), 'STOREFRONT_PAGE_FIELD_INVALID'],
      ['an address of another site', part({ url: 'https://example.com/a.mp4' }), 'STOREFRONT_PAGE_FIELD_UNKNOWN'],
    ];
    for (const [what, entry, code] of refusals) {
      const res = await save([entry]);
      if (res.status < 400 || res.status >= 500 || res.body.code !== code) wrong.push(`${what}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    // 2) a draft may hold no poster; a publish may not, and the draft's video is not on the site
    const noPoster = await save([part({ posterAssetId: null })]);
    const early = await publish();
    if (noPoster.status !== 200 || early.status !== 422 || early.body.code !== 'STOREFRONT_PAGE_UNFINISHED') wrong.push(`publishing with no poster: ${noPoster.status} ${early.status} ${JSON.stringify(early.body)}`);
    if ((await site(`/videos/${shaOf(2)}.mp4`)).status !== 404) wrong.push('the video of a draft was served');
    const detail = await erp.get(`/api/storefront/pages/${pageId}`);
    if (JSON.stringify(detail.body.data?.videos) !== JSON.stringify([{ assetId: clip, title: `فیلم ${tag}`, problem: '' }])) wrong.push(`the builder's videos: ${JSON.stringify(detail.body.data?.videos)}`);

    // 3) published: the video by file key with its poster, no id anywhere; the file with a range of it
    const full = await save([part()]);
    const published = await publish();
    if (full.status !== 200 || published.status !== 200) throw new Error(`publishing: ${full.status} ${published.status} ${JSON.stringify(published.body)}`);
    const read = await site(`/pages/${slug}`);
    const [got] = ((read.body.data ?? {}).sections ?? []) as Body[];
    if (read.status !== 200 || keys(got) !== 'background,caption,kind,poster,silentLoop,title,video' || got.silentLoop !== true || got.caption !== 'ساختن یک کاسه') wrong.push(`the part's fields: ${read.status} ${JSON.stringify(got)}`);
    if (JSON.stringify(got?.video) !== JSON.stringify({ sha256: shaOf(2), width: 1920, height: 1080 }) || (got?.poster as Body)?.sha256 !== shaOf(1)) wrong.push(`the video and poster: ${JSON.stringify(got)}`);
    const text = JSON.stringify(read.body);
    for (const leak of ['assetId', 'videoAssetId', 'posterAssetId', '"id"', 'version', 'updatedBy', 'sizeBytes', 'duration']) {
      if (text.includes(leak)) wrong.push(`the answer carries «${leak}»`);
    }
    const whole = await site(`/videos/${shaOf(2)}.mp4`).buffer(true).parse((res, done) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => done(null, Buffer.concat(chunks))); });
    if (whole.status !== 200 || whole.headers['content-type'] !== 'video/mp4' || whole.headers['accept-ranges'] !== 'bytes' || whole.headers['x-content-type-options'] !== 'nosniff'
      || String(whole.body) !== clipBytes) wrong.push(`the whole video: ${whole.status} ${JSON.stringify(whole.headers)}`);
    const ranged = await site(`/videos/${shaOf(2)}.mp4`).set('Range', 'bytes=10-15');
    if (ranged.status !== 206 || ranged.headers['content-range'] !== `bytes 10-15/${clipBytes.length}` || ranged.headers['content-length'] !== '6') wrong.push(`a range of the video: ${ranged.status} ${JSON.stringify(ranged.headers)}`);
    const past = await site(`/videos/${shaOf(2)}.mp4`).set('Range', 'bytes=999999-');
    if (past.status !== 416 || past.headers['content-range'] !== `bytes */${clipBytes.length}`) wrong.push(`a range past the end: ${past.status} ${JSON.stringify(past.headers)}`);
    if ((await site(`/media/${shaOf(1)}.webp`)).status !== 200) wrong.push('the poster was not served');
    for (const file of [`${shaOf(3)}.mp4`, `${shaOf(2)}.webm`, `${shaOf(2)}`, `${shaOf(1)}.mp4`]) {
      if ((await site(`/videos/${file}`)).status !== 404) wrong.push(`${file} was served`);
    }

    // 4) a preview reads the draft's own video under its key alone
    await save([part({ videoAssetId: draftClip })]);
    const link = await erp.post(`/api/storefront/pages/${pageId}/preview`);
    const token = String(link.body.data?.path ?? '').replace('/preview/', '');
    const previewed = await site(`/page-preview/videos/${shaOf(3)}.mp4`).set('X-Preview-Key', token);
    if (link.status !== 201 || previewed.status !== 200 || previewed.headers['cache-control'] !== 'no-store') wrong.push(`the preview's video: ${link.status} ${previewed.status} ${JSON.stringify(previewed.headers)}`);
    if ((await site(`/page-preview/videos/${shaOf(3)}.mp4`).set('X-Preview-Key', 'A'.repeat(43))).status !== 404) wrong.push('a preview video under another key');
    if ((await site(`/videos/${shaOf(3)}.mp4`)).status !== 404) wrong.push('the draft\'s new video was served on the site');

    // 5) a colleague who may not see the media library keeps the page's video but adds no new one; an image the page
    // had is never kept as its video
    const { loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestRole, createTestUser } = await import('../fixtures/factories.js');
    const editorSession: Session = await loginTestUserWithSession(app, (await createTestUser({ role: (await createTestRole({ permissions: ['site_content.view', 'site_content.manage'] })).code })).username);
    const editorPut = (list: unknown[]) => request(app).put(`/api/storefront/pages/${pageId}`).set('Cookie', editorSession.cookie).set('x-csrf-token', editorSession.csrfToken)
      .send({ title: `فیلم ${tag}`, slug, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections: list, version });
    const keeps = await editorPut([part({ videoAssetId: draftClip, caption: 'نوشتهٔ تازه' })]);
    if (keeps.status === 200) version = Number(keeps.body.data.version);
    const adds = await editorPut([part({ videoAssetId: fresh })]);
    if (keeps.status !== 200 || adds.status !== 403 || adds.body.code !== 'STOREFRONT_PAGE_IMAGE_FORBIDDEN' || !String(adds.body.error ?? adds.body.message ?? '').includes('فیلم')) {
      wrong.push(`an editor without the library: keeps ${keeps.status}, adds ${adds.status} ${JSON.stringify(adds.body)}`);
    }
    const imageAsVideo = await save([part({ videoAssetId: poster })]);
    if (imageAsVideo.status !== 422 || imageAsVideo.body.code !== 'STOREFRONT_PAGE_VIDEO_UNFIT') wrong.push(`the page's own image as its video: ${imageAsVideo.status} ${imageAsVideo.body.code}`);

    // 6) the builder's list offers only the videos that fit
    const options = await erp.get(`/api/storefront/pages/video-options?q=${encodeURIComponent(`فیلم ${tag}`)}&limit=48`);
    const offered = ((options.body.data ?? []) as Body[]).map(row => Number(row.id)).sort((a, b) => a - b);
    if (options.status !== 200 || JSON.stringify(offered) !== JSON.stringify([clip, draftClip, fresh].sort((a, b) => a - b))) wrong.push(`the list of videos: ${options.status} ${JSON.stringify(options.body)}`);

    // 7) a part switched off, and a video gone from the library, are not on the site
    await save([part({ hidden: true })]);
    await publish();
    if ((await site(`/videos/${shaOf(2)}.mp4`)).status !== 404) wrong.push('the video of a part switched off was served');
    await save([part()]);
    await publish();
    await orm.update(mediaAssets).set({ isDeleted: 1 }).where(eq(mediaAssets.id, clip));
    const after = ((await site(`/pages/${slug}`)).body.data?.sections ?? []) as Body[];
    if (after.length !== 0 || (await site(`/videos/${shaOf(2)}.mp4`)).status !== 404) wrong.push(`after the video left the library: ${JSON.stringify(after)}`);

    if (wrong.length > 0) throw new Error(wrong.join(' | '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'a save refused a video over 30 MB or 60 seconds, not mp4, gone, an image, unknown, a video as the poster, an id as text, silent looping as text and an unknown field; a publish refused a part with no poster; the site got the video by file key with its poster and no id; the video was served whole and as a range (206) only while a published page showed it, not for a draft, a part switched off or a video gone; a preview read its draft video under its own key alone; the builder listed only the videos that fit',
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
    if (assetIds.length > 0) await orm.delete(mediaAssets).where(inArray(mediaAssets.id, assetIds)).catch(() => undefined);
    if (sectionId) await orm.delete(mediaSections).where(eq(mediaSections.id, sectionId)).catch(() => undefined);
    await orm.delete(appSettings).where(like(appSettings.key, 'sf\\_%')).catch(() => undefined);
    if (savedSettings.length > 0) await orm.insert(appSettings).values(savedSettings).catch(() => undefined);
    invalidateSettingsCache();
  }
  return results;
}
