import request from 'supertest';
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { and, desc, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, appSettings, mediaAssets, mediaSections, storefrontDiscountCodes, storefrontNotices, storefrontPages } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { NOTICES_MAX, NOTICE_STAMP } from '../../lib/storefront/storefrontNoticeRules.js';

/**
 * v12 phase 10g, part 1 (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): «اعلان‌های سایت» on real Express routes
 * and PostgreSQL. Before this phase the ERP had no notice bar and no pop-up, and the Storefront API no `GET /notices`.
 * A notice is read with `site_content.view` and changed only with `site_content.manage`; it is rebuilt from its known
 * fields, starts off, cannot be turned on with nothing to read, and every change is audited under its version. The
 * site reads, of each kind, only the one notice that is on and inside its days (the one whose days began last), and of
 * it only what a visitor sees: no row id, no days, no editor, nothing of a notice that is off, waiting, past or behind.
 * A pop-up that shows a discount code goes out only while a guest could use the code.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontNoticesV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_notices_v12_p10g';
  if (!shouldRun(id, 'v12', 'phase10', 'storefront', 'notices', 'security')) return results;

  const name = 'v12 phase 10g: a notice of the site is changed only with the content key under its version, starts off, and the site reads of each kind only the one that is on and inside its days, with only what a visitor sees';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const noticeIds: number[] = [];
  const codeIds: number[] = [];
  let assetId = 0;
  let sectionId = 0;
  let pageId = 0;
  let imageFile = '';
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  // the notices of a database that is not this run's own would stand in front of the ones made here
  const others = await orm.select({ id: storefrontNotices.id }).from(storefrontNotices).where(and(eq(storefrontNotices.isDeleted, 0), eq(storefrontNotices.enabled, 1)));
  try {
    if (others.length > 0) throw new Error('this database already has notices that are on; the test needs none');
    const { getTestApp, getAdminSession, loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestRole, createTestUser } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const admin: Session = await getAdminSession();
    const as = (s: Session) => ({
      get: (url: string) => request(app).get(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
      del: (url: string) => request(app).delete(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken),
    });
    const erp = as(admin);
    const userWith = async (...permissions: string[]) => {
      const user = await createTestUser({ role: (await createTestRole({ permissions })).code });
      return as(await loginTestUserWithSession(app, user.username));
    };
    const keys = (value: unknown) => Object.keys((value ?? {}) as Body).sort().join(',');

    // the site on, with its key
    const retailList = `تکی اعلان ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = 'titles' in current ? current.titles : [];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify([...strategies, retailList]) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify([...strategies, retailList]) } });
    invalidateSettingsCache();
    const shop = (enabled: boolean, version: number): Body => ({
      cardNumber: '', cardHolder: '', bankName: '', iban: '', freeShippingThreshold: '', reservationHours: 24, retailPriceList: retailList,
      wholesalePriceList: '', lowStockThreshold: 3, stockDisplay: 'status', warehouseCode: '', whatsappNumber: '', whatsappEnabled: false,
      enabled, ordersEnabled: false, treasuryAccountId: 0, openOrdersPerPhone: 3, version,
    });
    const on = await erp.put('/api/storefront/settings', shop(true, (await erp.get('/api/storefront/settings')).body.data.version));
    if (on.status !== 200) throw new Error(`turning the site on: ${on.status} ${JSON.stringify(on.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    const site = (url: string) => request(app).get(`/api/storefront/v1${url}`).set('Authorization', `Bearer ${apiKey}`);
    const onSite = async () => ((await site('/notices')).body.data ?? {}) as { bar?: Body | null; popup?: Body | null };

    const today = await businessTodayIsoDate();
    const dayFrom = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    const bar = (over: Body = {}): Body => ({ kind: 'bar', title: '', text: `ارسال رایگان ${tag}`, color: 'brand', link: null, linkLabel: '', imageAssetId: null, discountCode: '', scope: 'all', delaySeconds: 8, startsOn: '', endsOn: '', ...over });
    const popup = (over: Body = {}): Body => ({ kind: 'popup', title: `خوش آمدید ${tag}`, text: 'بند یک\n\nبند دو', color: 'brand', link: null, linkLabel: '', imageAssetId: null, discountCode: '', scope: 'all', delaySeconds: 8, startsOn: '', endsOn: '', ...over });
    /** one notice made, saved and (if asked) turned on; its id and the version it is at */
    const versions = new Map<number, number>();
    const make = async (kind: 'bar' | 'popup') => {
      const made = await erp.post('/api/storefront/notices', { kind });
      if (made.status !== 201) throw new Error(`making a ${kind}: ${made.status} ${JSON.stringify(made.body)}`);
      const noticeId = Number(made.body.data.id);
      noticeIds.push(noticeId);
      versions.set(noticeId, Number(made.body.data.version));
      return { noticeId, made };
    };
    const save = async (noticeId: number, body: Body) => {
      const res = await erp.put(`/api/storefront/notices/${noticeId}`, { ...body, version: versions.get(noticeId) });
      if (res.status === 200) versions.set(noticeId, Number(res.body.data.version));
      return res;
    };
    const turn = async (noticeId: number, enabled: boolean) => {
      const res = await erp.put(`/api/storefront/notices/${noticeId}/enabled`, { enabled, version: versions.get(noticeId) });
      if (res.status === 200) versions.set(noticeId, Number(res.body.data.version));
      return res;
    };

    // 1) who may read and who may change; a new notice is off and nothing is on the site
    const viewer = await userWith('site_content.view');
    const shopOnly = await userWith('storefront.view', 'storefront.manage', 'site_messages.view', 'site_messages.manage');
    const { noticeId: barId, made } = await make('bar');
    const first = made.body.data as Body;
    if (keys(first) !== 'codeLive,enabled,endsOn,id,imageTitle,imageUsable,kind,name,notice,startsOn,state,updatedAt,updatedBy,version' || first.enabled !== false || first.state !== 'off' || first.version !== 1
      || keys(first.notice) !== 'color,countdown,delaySeconds,discountCode,endsOn,imageAssetId,kind,link,linkLabel,scope,startsOn,text,title') {
      wrong.push(`a new notice: ${JSON.stringify(first).slice(0, 400)}`);
    }
    const access = [
      (await viewer.get('/api/storefront/notices')).status, (await viewer.get(`/api/storefront/notices/${barId}`)).status,
      (await viewer.post('/api/storefront/notices', { kind: 'bar' })).status, (await viewer.put(`/api/storefront/notices/${barId}`, { ...bar(), version: 1 })).status,
      (await viewer.put(`/api/storefront/notices/${barId}/enabled`, { enabled: true, version: 1 })).status, (await viewer.del(`/api/storefront/notices/${barId}?version=1`)).status,
      (await shopOnly.get('/api/storefront/notices')).status, (await shopOnly.get(`/api/storefront/notices/${barId}`)).status, (await shopOnly.post('/api/storefront/notices', { kind: 'bar' })).status,
      (await request(app).get('/api/storefront/notices')).status, (await request(app).get('/api/storefront/v1/notices')).status,
      (await request(app).get('/api/storefront/v1/notices').set('Authorization', 'Bearer wrong-key')).status,
    ].join('/');
    if (access !== '200/200/403/403/403/403/403/403/403/401/401/401') wrong.push(`access: ${access}`);
    const nothing = await site('/notices');
    if (nothing.status !== 200 || JSON.stringify(nothing.body.data) !== '{"bar":null,"popup":null}') wrong.push(`the site before any notice is on: ${nothing.status} ${JSON.stringify(nothing.body)}`);

    // 2) a notice with nothing to read is not turned on; what a save refuses, each by its code
    const emptyOn = await turn(barId, true);
    if (emptyOn.status !== 422 || emptyOn.body.code !== 'STOREFRONT_NOTICE_EMPTY') wrong.push(`turning an empty bar on: ${emptyOn.status} ${String(emptyOn.body.code)}`);
    const { noticeId: popupId } = await make('popup');
    const refusals: Array<[string, number, Body, number, string]> = [
      ['a field nobody knows', barId, bar({ html: '<b>x</b>' }), 400, ''],
      ['a bar with a title', barId, bar({ title: 'عنوان' }), 422, 'STOREFRONT_NOTICE_INVALID'],
      ['a bar with an image', barId, bar({ imageAssetId: 1 }), 422, 'STOREFRONT_NOTICE_INVALID'],
      ['a bar with a code', barId, bar({ discountCode: 'YALDA' }), 422, 'STOREFRONT_NOTICE_INVALID'],
      ['a bar for the home page only', barId, bar({ scope: 'home' }), 422, 'STOREFRONT_NOTICE_INVALID'],
      ['a bar longer than its line', barId, bar({ text: 'ا'.repeat(121) }), 422, 'STOREFRONT_NOTICE_TOO_LONG'],
      ['a bar of two lines', barId, bar({ text: 'یک\nدو' }), 422, 'STOREFRONT_NOTICE_INVALID'],
      ['a bar that turns its line over', barId, bar({ text: `متن${String.fromCharCode(0x202e)}وارونه` }), 422, 'STOREFRONT_NOTICE_INVALID'],
      ['a colour outside the palette', barId, bar({ color: 'red' }), 422, 'STOREFRONT_NOTICE_INVALID'],
      ['words of a link without a link', barId, bar({ linkLabel: 'بیشتر' }), 422, 'STOREFRONT_NOTICE_LINK_INVALID'],
      ['a link with a field of its own', barId, bar({ link: { kind: 'path', target: '/products', onclick: 'x' } }), 422, 'STOREFRONT_NOTICE_LINK_INVALID'],
      ['a link of a script', barId, bar({ link: { kind: 'url', target: 'javascript:alert(1)' } }), 422, 'STOREFRONT_NOTICE_LINK_INVALID'],
      ['a link to a product nobody made', barId, bar({ link: { kind: 'product', itemId: 2_000_000_000 } }), 422, 'STOREFRONT_NOTICE_LINK_UNKNOWN'],
      ['a last day before the first', barId, bar({ startsOn: dayFrom(3), endsOn: dayFrom(1) }), 422, 'STOREFRONT_NOTICE_DATE_INVALID'],
      ['a day that is no day', barId, bar({ startsOn: '2026-02-31' }), 422, 'STOREFRONT_NOTICE_DATE_INVALID'],
      ['another kind than it was made as', barId, popup(), 422, 'STOREFRONT_NOTICE_KIND_FIXED'],
      ['a pop-up with a button and a code', popupId, popup({ link: { kind: 'path', target: '/products' }, linkLabel: 'دیدن', discountCode: 'YALDA' }), 422, 'STOREFRONT_NOTICE_ONE_ACTION'],
      ['a pop-up with a button without words', popupId, popup({ link: { kind: 'path', target: '/products' } }), 422, 'STOREFRONT_NOTICE_LINK_INVALID'],
      ['a pop-up with a code nobody made', popupId, popup({ discountCode: `NOCODE${tag}` }), 422, 'STOREFRONT_NOTICE_CODE_UNKNOWN'],
      ['a pop-up with a code of another shape', popupId, popup({ discountCode: 'a b' }), 422, 'STOREFRONT_NOTICE_CODE_INVALID'],
      ['a pop-up in the first seconds', popupId, popup({ delaySeconds: 4 }), 422, 'STOREFRONT_NOTICE_DELAY_INVALID'],
      ['a pop-up after minutes', popupId, popup({ delaySeconds: 121 }), 422, 'STOREFRONT_NOTICE_DELAY_INVALID'],
      ['a pop-up with an image that is not there', popupId, popup({ imageAssetId: 2_000_000_000 }), 422, 'STOREFRONT_NOTICE_IMAGE_UNKNOWN'],
      ['a pop-up with a text too long', popupId, popup({ text: 'ا'.repeat(401) }), 422, 'STOREFRONT_NOTICE_TOO_LONG'],
      // site design piece 10: a countdown is a bar's, and counts to its last day
      ['a bar counting down with no last day', barId, bar({ countdown: true }), 422, 'STOREFRONT_NOTICE_COUNTDOWN_INVALID'],
      ['a pop-up counting down', popupId, popup({ endsOn: dayFrom(2), countdown: true }), 422, 'STOREFRONT_NOTICE_COUNTDOWN_INVALID'],
    ];
    for (const [what, noticeId, body, status, code] of refusals) {
      const res = await save(noticeId, body);
      if (res.status !== status || (code && res.body.code !== code)) wrong.push(`${what}: ${res.status} ${String(res.body.code)}`);
    }
    const stillEmpty = (await erp.get(`/api/storefront/notices/${barId}`)).body.data;
    if (stillEmpty?.version !== 1 || stillEmpty?.notice?.text !== '') wrong.push(`a refused save changed the notice: ${JSON.stringify(stillEmpty).slice(0, 200)}`);

    // 3) saved and turned on, the bar is on the site with only what a visitor sees; a stale version is refused
    const MARKUP = `<img src=x onerror=alert(1)> ${tag}`;
    const saved = await save(barId, bar({ text: `  ${MARKUP}  `, color: 'dark', link: { kind: 'path', target: '/products' }, linkLabel: 'دیدن محصولات' }));
    const stale = await erp.put(`/api/storefront/notices/${barId}`, { ...bar(), version: 1 });
    const staleSwitch = await erp.put(`/api/storefront/notices/${barId}/enabled`, { enabled: true, version: 1 });
    const turnedOn = await turn(barId, true);
    const versionOn = versions.get(barId);
    const again = await turn(barId, true);
    if (saved.status !== 200 || saved.body.data?.notice?.text !== MARKUP || stale.status !== 409 || staleSwitch.status !== 409 || turnedOn.status !== 200 || turnedOn.body.data?.state !== 'live'
      || again.status !== 200 || again.body.data?.version !== versionOn) {
      wrong.push(`saving and turning on: save ${saved.status} ${JSON.stringify(saved.body.data?.notice?.text)}, stale ${stale.status}/${staleSwitch.status}, on ${turnedOn.status} ${String(turnedOn.body.data?.state)}, repeat ${again.status} v${String(again.body.data?.version)} (was ${String(versionOn)})`);
    }
    const shown = await site('/notices');
    const shownBar = (shown.body.data?.bar ?? {}) as Body;
    const sent = JSON.stringify(shown.body);
    if (keys(shown.body.data) !== 'bar,popup' || keys(shownBar) !== 'color,countdownTo,external,href,linkLabel,stamp,text' || shownBar.text !== MARKUP || shownBar.color !== 'dark' || shownBar.href !== '/products'
      || shownBar.external !== false || shownBar.linkLabel !== 'دیدن محصولات' || !NOTICE_STAMP.test(String(shownBar.stamp)) || shown.body.data?.popup !== null
      || /"id"|version|updatedBy|createdBy|startsOn|endsOn|enabled|isDeleted|admin/.test(sent)) {
      wrong.push(`the bar on the site: ${sent.slice(0, 500)}`);
    }
    // a notice that is on is not emptied, and its stamp moves with every change
    const emptied = await save(barId, bar({ text: '   ' }));
    const stampBefore = String(shownBar.stamp);
    const changed = await save(barId, bar({ text: `متن تازه ${tag}`, link: { kind: 'url', target: 'https://example.com/a?b=1' } }));
    const afterChange = (await onSite()).bar ?? {};
    if (emptied.status !== 422 || emptied.body.code !== 'STOREFRONT_NOTICE_EMPTY' || changed.status !== 200 || afterChange.text !== `متن تازه ${tag}` || afterChange.stamp === stampBefore
      || afterChange.href !== 'https://example.com/a?b=1' || afterChange.external !== true || afterChange.linkLabel !== '') {
      wrong.push(`changing a bar that is on: emptying ${emptied.status} ${String(emptied.body.code)}, change ${changed.status}, on the site ${JSON.stringify(afterChange)} (stamp was ${stampBefore})`);
    }

    // a save that changes nothing writes nothing: the version and the stamp stay (review of #515, L2)
    const sameAgain = await save(barId, bar({ text: `متن تازه ${tag}`, link: { kind: 'url', target: 'https://example.com/a?b=1' } }));
    if (sameAgain.status !== 200 || sameAgain.body.data?.version !== changed.body.data?.version || ((await onSite()).bar ?? {}).stamp !== afterChange.stamp) {
      wrong.push(`a save that changes nothing: ${sameAgain.status}, version ${String(changed.body.data?.version)} -> ${String(sameAgain.body.data?.version)}, stamp ${String(afterChange.stamp)} -> ${String(((await onSite()).bar ?? {}).stamp)}`);
    }

    // 4) its days: before the first and after the last it is not on the site, and the list says where it stands
    const stateOf = async (noticeId: number) => String(((await erp.get('/api/storefront/notices')).body.data as Body[]).find(row => row.id === noticeId)?.state);
    const windows: Array<[string, Body, string, boolean]> = [
      ['from tomorrow', { startsOn: dayFrom(1) }, 'waiting', false],
      ['until yesterday', { endsOn: dayFrom(-1) }, 'ended', false],
      ['today only', { startsOn: today, endsOn: today }, 'live', true],
      ['from yesterday to tomorrow', { startsOn: dayFrom(-1), endsOn: dayFrom(1) }, 'live', true],
    ];
    for (const [what, days, state, there] of windows) {
      const res = await save(barId, bar({ text: `متن تازه ${tag}`, ...days }));
      const now = (await onSite()).bar;
      if (res.status !== 200 || await stateOf(barId) !== state || Boolean(now) !== there) wrong.push(`a bar ${what}: ${res.status}, ${await stateOf(barId)}, on the site ${Boolean(now)}`);
    }

    // 4b) site design piece 10: a bar counting down goes out with the end of its last Tehran day; without it, with none
    const endOfTehranDay = (day: string) => new Date(Date.parse(`${day}T00:00:00+03:30`) + 86_400_000).toISOString();
    const countingBar = await save(barId, bar({ text: `متن تازه ${tag}`, endsOn: dayFrom(1), countdown: true }));
    const counting = (await onSite()).bar;
    const notCounting = await save(barId, bar({ text: `متن تازه ${tag}`, endsOn: dayFrom(1) }));
    const plain = (await onSite()).bar;
    if (countingBar.status !== 200 || countingBar.body.data?.notice?.countdown !== true || counting?.countdownTo !== endOfTehranDay(dayFrom(1))
      || notCounting.status !== 200 || plain?.countdownTo !== null || plain?.stamp === counting?.stamp) {
      wrong.push(`a bar counting down: ${countingBar.status} ${JSON.stringify(counting)}, then ${notCounting.status} ${JSON.stringify(plain)}`);
    }

    // the database keeps a countdown to a bar with a last day, by its own check
    let barCheck = '';
    try {
      await orm.update(storefrontNotices).set({ countdown: 1, endsOn: null }).where(eq(storefrontNotices.id, barId));
    } catch (error) {
      barCheck = String((error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code);
    }
    if (barCheck !== '23514') wrong.push(`a countdown with no last day in the database: ${barCheck || 'kept'}`);

    // 5) of two bars inside their days the site shows the one whose days began last; the other stands behind, and comes back
    await save(barId, bar({ text: `نوار همیشگی ${tag}` }));
    const { noticeId: frontId } = await make('bar');
    await save(frontId, bar({ text: `نوار چندروزه ${tag}`, startsOn: dayFrom(-2), endsOn: dayFrom(2) }));
    await turn(frontId, true);
    const front = (await onSite()).bar;
    const states = `${await stateOf(barId)}/${await stateOf(frontId)}`;
    await turn(frontId, false);
    const back = (await onSite()).bar;
    if (front?.text !== `نوار چندروزه ${tag}` || states !== 'behind/live' || back?.text !== `نوار همیشگی ${tag}` || await stateOf(frontId) !== 'off') {
      wrong.push(`two bars inside their days: the site ${JSON.stringify(front?.text)}, states ${states}, after the front one is off ${JSON.stringify(back?.text)}`);
    }

    // 6) a pop-up: its words, place, seconds and image go out; a button whose target is not on the site goes out as none
    const [section] = await orm.insert(mediaSections).values({ kind: 'custom', title: `عکس‌های اعلان ${tag}` }).returning({ id: mediaSections.id });
    sectionId = section.id;
    const sha256 = createHash('sha256').update(`notice-image-${tag}`).digest('hex');
    const [asset] = await orm.insert(mediaAssets).values({ sectionId, kind: 'image', title: 'عکس پاپ‌آپ', mimeType: 'image/jpeg', sizeBytes: 100, sha256, width: 800, height: 600, lightBytes: 4, thumbBytes: 4 }).returning({ id: mediaAssets.id });
    assetId = asset.id;
    imageFile = mediaFilePath(sha256, 'light', 'webp');
    await mkdir(path.dirname(imageFile), { recursive: true });
    await writeFile(imageFile, Buffer.from('RIFF'));
    const popupSaved = await save(popupId, popup({ imageAssetId: assetId, link: { kind: 'path', target: '/products' }, linkLabel: 'دیدن محصولات', scope: 'home', delaySeconds: 12 }));
    const imageWhileOff = await site(`/media/${sha256}.webp`);
    const popupOn = await turn(popupId, true);
    const both = await onSite();
    const imageWhileOn = await site(`/media/${sha256}.webp`);
    const shownPopup = (both.popup ?? {}) as Body & { image?: Body | null };
    if (popupSaved.status !== 200 || popupSaved.body.data?.imageTitle !== 'عکس پاپ‌آپ' || popupSaved.body.data?.imageUsable !== true || popupOn.status !== 200 || !both.bar
      || keys(shownPopup) !== 'buttonLabel,delaySeconds,discountCode,external,href,image,scope,stamp,text,title' || shownPopup.title !== `خوش آمدید ${tag}` || shownPopup.text !== 'بند یک\n\nبند دو'
      || shownPopup.buttonLabel !== 'دیدن محصولات' || shownPopup.href !== '/products' || shownPopup.discountCode !== '' || shownPopup.scope !== 'home' || shownPopup.delaySeconds !== 12
      || shownPopup.image?.sha256 !== sha256 || keys(shownPopup.image) !== 'alt,height,sha256,thumb,width' || !NOTICE_STAMP.test(String(shownPopup.stamp)) || shownPopup.stamp === both.bar?.stamp
      || imageWhileOff.status !== 404 || imageWhileOn.status !== 200 || imageWhileOn.headers['content-type'] !== 'image/webp') {
      wrong.push(`the pop-up on the site: save ${popupSaved.status}, on ${popupOn.status}, image while off ${imageWhileOff.status} and on ${imageWhileOn.status}, ${JSON.stringify(both.popup).slice(0, 500)}`);
    }
    // a page of «صفحه‌های سایت» that is still a draft: a link may name it, and the site has no address for it yet
    const draftPage = await erp.post('/api/storefront/pages', { title: `صفحهٔ پیش‌نویس ${tag}`, slug: `draft-${tag}`, template: null });
    pageId = Number(draftPage.body.data?.id ?? 0);
    // an image goes towards the site only by someone who may see the library; one that leaves the library leaves the site
    const noLibrary = await userWith('site_content.view', 'site_content.manage');
    const { noticeId: otherPopupId } = await make('popup');
    const forbidden = await noLibrary.put(`/api/storefront/notices/${otherPopupId}`, { ...popup({ imageAssetId: assetId }), version: versions.get(otherPopupId) });
    await orm.update(mediaAssets).set({ isDeleted: 1 }).where(eq(mediaAssets.id, assetId));
    const imageGone = await site(`/media/${sha256}.webp`);
    const popupImageGone = ((await onSite()).popup ?? {}).image;
    await orm.update(mediaAssets).set({ isDeleted: 0 }).where(eq(mediaAssets.id, assetId));
    if (forbidden.status !== 403 || forbidden.body.code !== 'STOREFRONT_NOTICE_IMAGE_FORBIDDEN' || imageGone.status !== 404 || popupImageGone !== null) {
      wrong.push(`an image without the library key: ${forbidden.status} ${String(forbidden.body.code)}; an image removed from the library: ${imageGone.status}, in the pop-up ${JSON.stringify(popupImageGone)}`);
    }
    const gonePage = await save(popupId, popup({ link: { kind: 'content', pageId }, linkLabel: 'دیدن' }));
    const noButton = (await onSite()).popup ?? {};
    if (gonePage.status !== 200 || noButton.href !== '' || noButton.buttonLabel !== '' || noButton.title !== `خوش آمدید ${tag}`) wrong.push(`a pop-up whose button leads nowhere today: ${gonePage.status} ${JSON.stringify(noButton).slice(0, 300)}`);

    // 7) a pop-up that shows a code is on the site only while a guest could use the code
    const codeText = `NOTICE${tag}`;
    const code = await erp.post('/api/storefront/discounts', {
      code: codeText, title: 'اعلان', kind: 'percent', percent: 10, amount: '0', maxDiscount: '0', minOrderAmount: '0', startsOn: '', endsOn: '',
      usageLimit: 0, perBuyerLimit: 0, forRetail: true, groupIds: [], accountsOnly: false, firstOrderOnly: false, isActive: true,
    });
    if (code.status !== 201) throw new Error(`making the code: ${code.status} ${JSON.stringify(code.body)}`);
    codeIds.push(Number(code.body.data.id));
    const withCode = await save(popupId, popup({ discountCode: codeText.toLowerCase(), imageAssetId: assetId }));
    const codeShown = (await onSite()).popup ?? {};
    await orm.update(storefrontDiscountCodes).set({ isActive: 0 }).where(eq(storefrontDiscountCodes.id, codeIds[0]));
    const codeOff = await onSite();
    const detailCodeOff = (await erp.get(`/api/storefront/notices/${popupId}`)).body.data;
    // the list says so, and the image is no more the site's than the pop-up is (review of #515, L1 and L3)
    const heldState = await stateOf(popupId);
    const imageHeld = await site(`/media/${sha256}.webp`);
    await orm.update(storefrontDiscountCodes).set({ isActive: 1, accountsOnly: 1 }).where(eq(storefrontDiscountCodes.id, codeIds[0]));
    const accountsOnly = (await onSite()).popup;
    await orm.update(storefrontDiscountCodes).set({ accountsOnly: 0 }).where(eq(storefrontDiscountCodes.id, codeIds[0]));
    if (heldState !== 'held' || imageHeld.status !== 404 || accountsOnly !== null || (await site(`/media/${sha256}.webp`)).status !== 200 || await stateOf(popupId) !== 'live') {
      wrong.push(`a pop-up held back by its code: list ${heldState}, image ${imageHeld.status}, with a code for accounts only ${JSON.stringify(accountsOnly)}, after the code is back ${await stateOf(popupId)}`);
    }
    if (withCode.status !== 200 || withCode.body.data?.notice?.discountCode !== codeText || withCode.body.data?.codeLive !== true || codeShown.discountCode !== codeText || codeShown.href !== ''
      || codeOff.popup !== null || !codeOff.bar || detailCodeOff?.codeLive !== false || detailCodeOff?.state !== 'held' || ((await onSite()).popup ?? {}).discountCode !== codeText) {
      wrong.push(`a pop-up with a code: save ${withCode.status} ${JSON.stringify(withCode.body.data?.notice?.discountCode)}, shown ${JSON.stringify(codeShown).slice(0, 200)}, with the code off ${JSON.stringify(codeOff.popup)} codeLive ${String(detailCodeOff?.codeLive)}`);
    }

    // 8) a row changed by hand into another shape is not sent
    await orm.update(storefrontNotices).set({ link: { kind: 'path', target: '/products', onclick: 'alert(1)' } as never }).where(eq(storefrontNotices.id, barId));
    const bent = (await onSite()).bar;
    await orm.update(storefrontNotices).set({ link: null }).where(eq(storefrontNotices.id, barId));
    if (bent !== null || !(await onSite()).bar) wrong.push(`a bar of another shape: ${JSON.stringify(bent)}`);

    // 9) the database itself keeps the shape
    const direct: Array<[string, Body]> = [
      ['a notice on with nothing to read', { kind: 'bar', body: '', enabled: 1 }],
      ['a pop-up on without a title', { kind: 'popup', body: 'متن', enabled: 1 }],
      ['a removed notice that is on', { kind: 'bar', body: 'متن', enabled: 1, isDeleted: 1 }],
      ['a bar with a title', { kind: 'bar', body: 'متن', title: 'عنوان' }],
      ['a bar of two lines', { kind: 'bar', body: 'یک\nدو' }],
      ['a kind nobody knows', { kind: 'banner', body: 'متن' }],
      ['a pop-up with a button and a code', { kind: 'popup', body: 'متن', title: 'عنوان', discountCode: 'YALDA', linkLabel: 'دیدن' }],
      ['a pop-up in the first seconds', { kind: 'popup', body: 'متن', title: 'عنوان', delaySeconds: 4 }],
      ['a last day before the first', { kind: 'bar', body: 'متن', startsOn: '2026-03-02', endsOn: '2026-03-01' }],
      ['a colour outside the palette', { kind: 'bar', body: 'متن', color: 'red' }],
    ];
    for (const [what, row] of direct) {
      const kept = await orm.insert(storefrontNotices).values(row as never).returning({ id: storefrontNotices.id }).then(rows => rows[0]?.id ?? 0, () => 0);
      if (kept) { noticeIds.push(kept); wrong.push(`the database kept ${what}`); }
    }

    // 10) removal is soft, takes the notice off the site, and every change left its audit row
    const removeStale = await erp.del(`/api/storefront/notices/${popupId}?version=1`);
    const removed = await erp.del(`/api/storefront/notices/${popupId}?version=${versions.get(popupId)}`);
    const [popupRow] = await orm.select().from(storefrontNotices).where(eq(storefrontNotices.id, popupId));
    const afterRemoval = await onSite();
    const listed = ((await erp.get('/api/storefront/notices')).body.data as Body[]).some(row => row.id === popupId);
    if (removeStale.status !== 409 || removed.status !== 200 || popupRow?.isDeleted !== 1 || popupRow.enabled !== 0 || afterRemoval.popup !== null || !afterRemoval.bar || listed
      || (await erp.get(`/api/storefront/notices/${popupId}`)).status !== 404 || (await site(`/media/${sha256}.webp`)).status !== 404) {
      wrong.push(`removing the pop-up: stale ${removeStale.status}, ${removed.status}, row ${JSON.stringify({ isDeleted: popupRow?.isDeleted, enabled: popupRow?.enabled })}, on the site ${JSON.stringify(afterRemoval.popup)}, listed ${listed}`);
    }
    // a removed notice is not there for any change
    const onRemoved = [
      (await erp.put(`/api/storefront/notices/${popupId}`, { ...popup(), version: popupRow?.version })).status,
      (await erp.put(`/api/storefront/notices/${popupId}/enabled`, { enabled: true, version: popupRow?.version })).status,
      (await erp.del(`/api/storefront/notices/${popupId}?version=${popupRow?.version}`)).status,
    ].join('/');
    if (onRemoved !== '404/404/404') wrong.push(`saving, turning on and removing a removed notice: ${onRemoved}`);
    const audits = await orm.select().from(activityLogs).where(and(eq(activityLogs.entity, 'اعلان سایت'), inArray(activityLogs.entityId, [`notice-${barId}`, `notice-${popupId}`]))).orderBy(desc(activityLogs.id));
    const actions = (entityId: string) => audits.filter(a => a.entityId === entityId).map(a => a.action).reverse().join(',');
    const popupActions = actions(`notice-${popupId}`);
    if (!popupActions.startsWith('CREATE,UPDATE') || !popupActions.endsWith('DELETE') || !actions(`notice-${barId}`).startsWith('CREATE,UPDATE,UPDATE')
      || !audits.some(a => a.entityId === `notice-${barId}` && String(a.description).includes('روشن شد')) || audits.some(a => !a.username) || !JSON.stringify(audits.find(a => a.action === 'DELETE')?.details ?? '').includes(codeText)) {
      wrong.push(`the audit rows: bar ${actions(`notice-${barId}`)}, pop-up ${popupActions}`);
    }

    // 10b) the image of a pop-up that is on but waiting for its first day is not the site's yet
    const { noticeId: laterId } = await make('popup');
    await save(laterId, popup({ title: `پاپ‌آپ فردا ${tag}`, imageAssetId: assetId, startsOn: dayFrom(1) }));
    await turn(laterId, true);
    // (another pop-up, without an image, is the one the site shows meanwhile)
    const { noticeId: standingId } = await make('popup');
    await save(standingId, popup({ title: `پاپ‌آپ همیشگی ${tag}` }));
    await turn(standingId, true);
    const imageWaiting = await site(`/media/${sha256}.webp`);
    await save(laterId, popup({ title: `پاپ‌آپ فردا ${tag}`, imageAssetId: assetId, startsOn: today }));
    const imageLive = await site(`/media/${sha256}.webp`);
    if (imageWaiting.status !== 404 || imageLive.status !== 200) wrong.push(`the image of a pop-up waiting for its day: ${imageWaiting.status}, once its day has come ${imageLive.status}`);

    // 10c) there are at most so many notices: one more is refused, and a removed one makes room
    const liveNow = (await orm.select({ id: storefrontNotices.id }).from(storefrontNotices).where(eq(storefrontNotices.isDeleted, 0))).length;
    const filler = await orm.insert(storefrontNotices).values(Array.from({ length: NOTICES_MAX - liveNow }, () => ({ kind: 'bar' as const, body: `پرکننده ${tag}` }))).returning({ id: storefrontNotices.id });
    noticeIds.push(...filler.map(row => row.id));
    const overCap = await erp.post('/api/storefront/notices', { kind: 'bar' });
    await orm.update(storefrontNotices).set({ isDeleted: 1 }).where(eq(storefrontNotices.id, filler[0].id));
    const withRoom = await erp.post('/api/storefront/notices', { kind: 'bar' });
    if (withRoom.status === 201) noticeIds.push(Number(withRoom.body.data.id));
    if (overCap.status !== 422 || overCap.body.code !== 'STOREFRONT_NOTICE_TOO_MANY' || withRoom.status !== 201) wrong.push(`one notice more than may be: ${overCap.status} ${String(overCap.body.code)}, after a removal ${withRoom.status}`);

    // 11) with the site off nothing is read
    const off = await erp.put('/api/storefront/settings', shop(false, (await erp.get('/api/storefront/settings')).body.data.version));
    const afterOff = await site('/notices');
    if (off.status !== 200 || afterOff.status !== 404 || (await site(`/media/${sha256}.webp`)).status !== 404) wrong.push(`the site off: ${off.status}, read after ${afterOff.status}`);

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: ((told: string) => (wrong.length > 0 && told !== wrong.join('; ') ? `${wrong.join('; ')}; ${told}` : told))(err instanceof Error ? err.message : String(err)),
    }));
  } finally {
    if (noticeIds.length > 0) await orm.delete(storefrontNotices).where(inArray(storefrontNotices.id, noticeIds)).catch(() => undefined);
    if (pageId) await orm.delete(storefrontPages).where(eq(storefrontPages.id, pageId)).catch(() => undefined);
    if (codeIds.length > 0) await orm.delete(storefrontDiscountCodes).where(inArray(storefrontDiscountCodes.id, codeIds)).catch(() => undefined);
    if (imageFile) await rm(imageFile, { force: true }).catch(() => undefined);
    if (assetId) await orm.delete(mediaAssets).where(eq(mediaAssets.id, assetId)).catch(() => undefined);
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
