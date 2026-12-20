import request from 'supertest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  activityLogs, items, storefrontBuyerGroups, storefrontCampaigns, storefrontCollections, storefrontMenuItems, storefrontMenus, storefrontPages,
  storefrontRedirects, storefrontSales,
} from '../../db/schema.js';
import { legacyPathKey } from '../../lib/storefront/storefrontSeoRules.js';
import type { PageSection } from '../../lib/storefront/storefrontPageParts.js';

/**
 * Collections in bulk, piece 12-2 (owner's approval of 10 Azar 1405, docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12.3) on
 * real Express routes and PostgreSQL. Renaming a collection needs `site_content.manage` and a product card key; its plan
 * says what will change before anything does. The rename moves, in one transaction, the products, the sales of the
 * collection, the «صفحه‌های ویژه», the buyer groups, the menu links (the menu place's version advances), the collection's
 * words (kept apart when the new name has its own) and the old address (a redirect to the new collection; a redirect that
 * led to the old one leads to the new one); pages are only listed and keep their text. A rename into an existing name
 * merges the two, and an Arabic «ي» spelling renamed to the Persian one is redirected too.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontCollectionRenameV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_collection_rename_v12_s12_2';
  if (!shouldRun(id, 'v12', 'storefront', 'collections', 'security')) return results;

  const name = 'collections in bulk 12-2: a collection is renamed or merged with its sales, pages of the shop, buyer groups, menus, words and old address, by who may, in one transaction';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  const made = { sales: [] as number[], campaigns: [] as number[], groups: [] as number[], menuItems: [] as number[], pages: [] as number[] };
  try {
    const { getTestApp, loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem, createTestRole, createTestUser } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const as = (s: Session) => ({
      get: (url: string) => request(app).get(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
    });
    const userWith = async (permissions: string[]) => as(await loginTestUserWithSession(app, (await createTestUser({ role: (await createTestRole({ permissions })).code })).username));

    const old = `لوتوس آزمون ${tag}`;
    const fresh = `نیلوفر آزمون ${tag}`;
    const other = `فیروزه آزمون ${tag}`;
    const make = async (n: string, collections: string[]) => {
      const item = await createTestItem({ name: `گردنبند تغییر نام ${n} ${tag}`, code: `SF-CR${n}-${tag}`, collections });
      itemIds.push(item.id);
      return item;
    };
    const a = await make('1', [old, other]);
    const b = await make('2', [old]);
    const c = await make('3', [other]);
    const [sale] = await orm.insert(storefrontSales).values({ title: `حراج لوتوس ${tag}`, percent: 10, scope: 'collection', collection: old, startsOn: '2026-01-01', endsOn: '2026-12-31' }).returning();
    made.sales.push(sale.id);
    const [campaign] = await orm.insert(storefrontCampaigns).values({ slug: `rename-${tag}`, title: `کمپین لوتوس ${tag}`, source: 'collection', collection: old }).returning();
    made.campaigns.push(campaign.id);
    const [group] = await orm.insert(storefrontBuyerGroups).values({ code: `rn${tag}`, title: `گروه لوتوس ${tag}`, catalogScope: 'collections', collections: [old, other] }).returning();
    made.groups.push(group.id);
    const [menuBefore] = await orm.select().from(storefrontMenus).where(eq(storefrontMenus.location, 'footer'));
    const [link] = await orm.insert(storefrontMenuItems).values({ location: 'footer', label: `لوتوس ${tag}`.slice(0, 40), linkKind: 'collection', target: old }).returning();
    made.menuItems.push(link.id);
    const sections = [{ kind: 'products', background: 'white', title: 'لوتوس', collection: old, products: [] }] as unknown as PageSection[];
    const [page] = await orm.insert(storefrontPages).values({ kind: 'custom', slug: `rename-page-${tag}`, title: `صفحهٔ لوتوس ${tag}`, sections }).returning();
    made.pages.push(page.id);
    const [words] = await orm.insert(storefrontCollections).values({ name: old, intro: 'متن لوتوس' }).returning();
    await orm.insert(storefrontCollections).values({ name: other, intro: 'متن فیروزه' });
    const [ledRedirect] = await orm.insert(storefrontRedirects).values({ fromPath: `/product-tag/lotus-${tag}`, targetKind: 'collection', target: old }).returning();

    const plan = (who: ReturnType<typeof as>, from: string, to: string) => who.get(`/api/storefront/collections/rename-plan?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const rename = (who: ReturnType<typeof as>, from: string, to: string) => who.post('/api/storefront/collections/rename', { from, to });
    const row = async (itemId: number) => (await orm.select().from(items).where(eq(items.id, itemId)))[0];

    // 1) who may: the site's words key and a product card key, both
    const viewer = await userWith(['site_content.view', 'products.edit']);
    const writer = await userWith(['site_content.manage']);
    const editor = await userWith(['products.edit']);
    const both = await userWith(['site_content.manage', 'products.edit']);
    const shop = await userWith(['site_content.manage', 'products.edit', 'storefront.manage']);
    const doors = [
      (await plan(viewer, old, fresh)).status, (await plan(writer, old, fresh)).status, (await plan(editor, old, fresh)).status, (await plan(both, old, fresh)).status,
      (await rename(viewer, old, fresh)).status, (await rename(writer, old, fresh)).status, (await rename(editor, old, fresh)).status,
    ].join(',');
    if (doors !== '403,403,403,200,403,403,403') wrong.push(`the doors: ${doors}`);
    if ((await row(a.id)).collections.join('|') !== `${old}|${other}`) wrong.push('a refused rename changed a product');

    // 2) the plan says what will change, and the pages left to the owner
    // the shop's own titles only to a holder of its key; a plain rename needs no shop key
    const expected = (titled: boolean) => ({
      from: old, to: fresh, products: 2, merging: false, sales: [{ id: sale.id, title: titled ? sale.title : '' }],
      campaigns: [{ id: campaign.id, title: titled ? campaign.title : '' }], groups: [{ id: group.id, title: titled ? group.title : '' }], menus: ['footer'],
      words: 'move', fromHidden: false, toHidden: false, shopKeyNeeded: false, redirects: true, shopKeyMissing: false, pages: [{ id: page.id, title: page.title, kind: 'custom' }],
    });
    const mineOnly = (told: Body) => ({ ...told, sales: (told.sales as Body[]).filter(s => s.id === sale.id), campaigns: (told.campaigns as Body[]).filter(s => s.id === campaign.id),
      groups: (told.groups as Body[]).filter(s => s.id === group.id), pages: (told.pages as Body[]).filter(s => s.id === page.id) });
    for (const [who, titled] of [[both, false], [shop, true]] as const) {
      const told = (await plan(who, old, fresh)).body.data as Body;
      if (JSON.stringify(mineOnly(told)) !== JSON.stringify(expected(titled))) wrong.push(`the plan (titled ${titled}): ${JSON.stringify(told).slice(0, 600)}`);
    }

    // 3) what is refused, and nothing changes for it
    const refusals: Array<[string, string, string, number, string]> = [
      ['the same name', old, `  ${old} `, 422, 'COLLECTION_RENAME_SAME'],
      ['two names in one', old, `الف، ب ${tag}`, 422, 'COLLECTION_NAME_INVALID'],
      ['a name of spaces', old, '   ', 422, 'COLLECTION_NAME_REQUIRED'],
      ['a name past its length', old, 'ب'.repeat(61), 422, 'COLLECTION_NAME_INVALID'],
      ['a collection no product has', `ناشناس ${tag}`, fresh, 404, 'COLLECTION_NOT_FOUND'],
    ];
    for (const [what, from, to, status, code] of refusals) {
      const res = await rename(both, from, to);
      if (res.status !== status || res.body.code !== code) wrong.push(`${what}: ${res.status} ${String(res.body.code)}`);
    }
    const extra = await both.post('/api/storefront/collections/rename', { from: old, to: fresh, merge: true });
    if (extra.status !== 400) wrong.push(`a field the request does not have: ${extra.status}`);

    // 4) the rename
    const done = await rename(both, old, fresh);
    const result = done.body.data as Body;
    if (done.status !== 200 || result.merged !== false || result.products !== 2 || result.sales !== 1 || result.campaigns !== 1 || result.groups !== 1
      || JSON.stringify(result.menus) !== '["footer"]' || result.wordsMoved !== true || result.wordsKeptApart !== false || result.redirected !== true
      || !(result.pages as Body[]).some(p => p.id === page.id)) {
      wrong.push(`the rename: ${done.status} ${JSON.stringify(done.body).slice(0, 500)}`);
    }
    const [ra, rb] = [await row(a.id), await row(b.id)];
    if (ra.collections.join('|') !== `${fresh}|${other}` || rb.collections.join('|') !== fresh || ra.version !== a.version + 1 || rb.version !== b.version + 1) {
      wrong.push(`the products: ${JSON.stringify(ra.collections)} v${ra.version}, ${JSON.stringify(rb.collections)} v${rb.version}`);
    }
    if ((await row(c.id)).version !== c.version) wrong.push('a product without the collection was changed');
    const [s2] = await orm.select().from(storefrontSales).where(eq(storefrontSales.id, sale.id));
    const [c2] = await orm.select().from(storefrontCampaigns).where(eq(storefrontCampaigns.id, campaign.id));
    const [g2] = await orm.select().from(storefrontBuyerGroups).where(eq(storefrontBuyerGroups.id, group.id));
    const [l2] = await orm.select().from(storefrontMenuItems).where(eq(storefrontMenuItems.id, link.id));
    const [m2] = await orm.select().from(storefrontMenus).where(eq(storefrontMenus.location, 'footer'));
    if (s2.collection !== fresh || s2.version !== sale.version + 1) wrong.push(`the sale: ${s2.collection} v${s2.version}`);
    if (c2.collection !== fresh || c2.version !== campaign.version + 1) wrong.push(`the page of the shop: ${c2.collection} v${c2.version}`);
    if ((g2.collections ?? []).join('|') !== `${fresh}|${other}` || g2.version !== group.version + 1) wrong.push(`the buyer group: ${JSON.stringify(g2.collections)} v${g2.version}`);
    if (l2.target !== fresh || m2.version !== menuBefore.version + 1) wrong.push(`the menu: ${l2.target}, version ${menuBefore.version} -> ${m2.version}`);
    const [w2] = await orm.select().from(storefrontCollections).where(eq(storefrontCollections.id, words.id));
    if (w2.name !== fresh || w2.intro !== 'متن لوتوس' || w2.version !== words.version + 1) wrong.push(`the words: ${w2.name} v${w2.version}`);
    const [p2] = await orm.select().from(storefrontPages).where(eq(storefrontPages.id, page.id));
    if (JSON.stringify(p2.sections) !== JSON.stringify(page.sections) || p2.version !== page.version) wrong.push('a page of the shop was changed');
    const [led2] = await orm.select().from(storefrontRedirects).where(eq(storefrontRedirects.id, ledRedirect.id));
    if (led2.target !== fresh) wrong.push(`a redirect to the old collection: ${led2.target}`);
    const oldKey = legacyPathKey(`/collections/${encodeURIComponent(old)}`) ?? '';
    const [moved] = await orm.select().from(storefrontRedirects).where(and(eq(storefrontRedirects.fromPath, oldKey), eq(storefrontRedirects.isDeleted, 0)));
    if (!moved || moved.targetKind !== 'collection' || moved.target !== fresh || moved.isActive !== 1) wrong.push(`the old address: ${JSON.stringify(moved)}`);
    const audits = await orm.select().from(activityLogs).where(and(inArray(activityLogs.entity, ['کالا', 'فروشگاه سایت', 'کالکشن سایت']), inArray(activityLogs.entityId, [
      String(a.id), String(b.id), `sale-${sale.id}`, `campaign-${campaign.id}`, `buyer-group-${group.id}`, `collection-${words.id}`, `redirect-${ledRedirect.id}`, `redirect-${moved?.id ?? 0}`,
    ])));
    if (audits.length !== 8) wrong.push(`audit rows: ${audits.length} (${audits.map(r => r.entityId).join(',')})`);

    // 5) a rename into a collection that exists merges the two; the words of both are kept apart. It widens the sale, the
    // «صفحهٔ ویژه» and the group to the other's products, so it needs the shop's own key too
    // the other way round too: a collection with none of them merged into one with a sale widens that sale
    const bare = `بی‌حراج آزمون ${tag}`;
    await make('5', [bare]);
    const widening = (await plan(both, bare, fresh)).body.data as Body;
    if (widening.merging !== true || widening.shopKeyNeeded !== true || widening.shopKeyMissing !== true) wrong.push(`a merge into a collection with a sale: ${JSON.stringify(widening).slice(0, 300)}`);
    // and a plain rename onto a name a buyer group is already limited to (no product yet) widens that group
    const future = `آینده آزمون ${tag}`;
    const [later] = await orm.insert(storefrontBuyerGroups).values({ code: `rf${tag}`, title: `گروه آینده ${tag}`, catalogScope: 'collections', collections: [future] }).returning();
    made.groups.push(later.id);
    const ontoGroup = (await plan(both, bare, future)).body.data as Body;
    if (ontoGroup.merging !== false || ontoGroup.shopKeyNeeded !== true || ontoGroup.shopKeyMissing !== true) wrong.push(`a rename onto a group's name: ${JSON.stringify(ontoGroup).slice(0, 300)}`);
    // a merge where only the old name has a sale: the sale comes to cover the other's products
    const saleOnly = `فقط حراج آزمون ${tag}`;
    const plainTarget = `بی‌همه‌چیز آزمون ${tag}`;
    await make('8', [saleOnly]);
    await make('9', [plainTarget]);
    const [onlySale] = await orm.insert(storefrontSales).values({ title: `حراج تنها ${tag}`, percent: 5, scope: 'collection', collection: saleOnly, startsOn: '2026-01-01', endsOn: '2026-12-31' }).returning();
    made.sales.push(onlySale.id);
    const oldSide = (await plan(both, saleOnly, plainTarget)).body.data as Body;
    const oldSideHeld = await rename(both, saleOnly, plainTarget);
    if (oldSide.merging !== true || oldSide.shopKeyNeeded !== true || oldSideHeld.status !== 403) wrong.push(`a merge with a sale on the old name only: ${JSON.stringify(oldSide).slice(0, 200)} ${oldSideHeld.status}`);
    const mergePlan = (await plan(both, fresh, other)).body.data as Body;
    if (mergePlan.merging !== true || mergePlan.shopKeyNeeded !== true || mergePlan.shopKeyMissing !== true) wrong.push(`the merge's plan: ${JSON.stringify(mergePlan).slice(0, 300)}`);
    const held = await rename(both, fresh, other);
    if (held.status !== 403 || held.body.code !== 'COLLECTION_RENAME_NEEDS_SHOP_KEY' || (await row(a.id)).collections.join('|') !== `${fresh}|${other}`) {
      wrong.push(`a merge without the shop key: ${held.status} ${JSON.stringify(held.body).slice(0, 200)}`);
    }
    const merge = await rename(shop, fresh, other);
    const merged = merge.body.data as Body;
    if (merge.status !== 200 || merged.merged !== true || merged.wordsMoved !== false || merged.wordsKeptApart !== true) wrong.push(`the merge: ${merge.status} ${JSON.stringify(merge.body).slice(0, 300)}`);
    const after = [await row(a.id), await row(b.id), await row(c.id)].map(r => r.collections.join('|')).join(' / ');
    if (after !== `${other} / ${other} / ${other}`) wrong.push(`the products after the merge: ${after}`);
    const kept = await orm.select({ name: storefrontCollections.name }).from(storefrontCollections).where(like(storefrontCollections.name, `%${tag}`));
    if (kept.map(k => k.name).sort().join('|') !== [fresh, other].sort().join('|')) wrong.push(`the words after the merge: ${JSON.stringify(kept)}`);

    // 6) an Arabic «ي» spelling renamed to the Persian one
    const arabic = `ايرانشهر ${tag}`;
    const persian = `ایرانشهر ${tag}`;
    const d = await make('4', [arabic]);
    const fixed = await rename(both, arabic, persian);
    const [arabicRedirect] = await orm.select().from(storefrontRedirects)
      .where(and(eq(storefrontRedirects.fromPath, legacyPathKey(`/collections/${encodeURIComponent(arabic)}`) ?? ''), eq(storefrontRedirects.isDeleted, 0)));
    if (fixed.status !== 200 || (await row(d.id)).collections.join('|') !== persian || arabicRedirect?.target !== persian) {
      wrong.push(`the Arabic spelling: ${fixed.status} ${JSON.stringify((await row(d.id)).collections)} ${JSON.stringify(arabicRedirect)}`);
    }

    // 7) renamed back to a name it left: the rows on both old addresses lead to it (the site never sends a page to itself)
    const back = await rename(both, other, old);
    const freshKey = legacyPathKey(`/collections/${encodeURIComponent(fresh)}`) ?? '';
    const liveRows = await orm.select().from(storefrontRedirects).where(and(inArray(storefrontRedirects.fromPath, [oldKey, freshKey]), eq(storefrontRedirects.isDeleted, 0)));
    const rows = liveRows.map(r => `${r.fromPath === oldKey ? 'old' : 'fresh'}>${r.target === old ? 'old' : r.target}`).sort().join(',');
    if (back.status !== 200 || rows !== 'fresh>old,old>old') wrong.push(`renamed back: ${back.status} ${rows} ${JSON.stringify(back.body).slice(0, 200)}`);

    // 8) a name kept from before the rules (two spaces) is found as written, and its spacing can be put right
    const spaced = `دو  فاصله آزمون ${tag}`;
    const e = await make('6', [spaced]);
    const tidy = await rename(both, spaced, spaced.replace(/\s+/g, ' '));
    if (tidy.status !== 200 || (await row(e.id)).collections.join('|') !== spaced.replace(/\s+/g, ' ')) wrong.push(`an old name with two spaces: ${tidy.status} ${JSON.stringify(tidy.body).slice(0, 200)}`);

    // 9) a name the address folding drops («amp») writes no row for the bare /collections address
    const amp = await make('7', ['amp']);
    const ampPlan = (await plan(both, 'amp', `آمپ دیگر ${tag}`)).body.data as Body;
    if (ampPlan.redirects !== false) wrong.push(`the plan for amp: ${JSON.stringify(ampPlan).slice(0, 200)}`);
    const fromAmp = await rename(both, 'amp', `آمپ آزمون ${tag}`);
    const bareRows = await orm.select().from(storefrontRedirects).where(and(eq(storefrontRedirects.fromPath, '/collections'), eq(storefrontRedirects.isDeleted, 0)));
    if (fromAmp.status !== 200 || (fromAmp.body.data as Body).redirected !== false || bareRows.length > 0 || (await row(amp.id)).collections[0] !== `آمپ آزمون ${tag}`) {
      wrong.push(`a collection named amp: ${fromAmp.status} ${JSON.stringify(fromAmp.body).slice(0, 200)} rows ${bareRows.length}`);
    }

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: ((told: string) => (wrong.length > 0 && told !== wrong.join('; ') ? `${wrong.join('; ')}; ${told}` : told))(err instanceof Error ? err.message : String(err)),
    }));
  } finally {
    if (made.menuItems.length > 0) await orm.delete(storefrontMenuItems).where(inArray(storefrontMenuItems.id, made.menuItems)).catch(() => undefined);
    if (made.sales.length > 0) await orm.delete(storefrontSales).where(inArray(storefrontSales.id, made.sales)).catch(() => undefined);
    if (made.campaigns.length > 0) await orm.delete(storefrontCampaigns).where(inArray(storefrontCampaigns.id, made.campaigns)).catch(() => undefined);
    if (made.groups.length > 0) await orm.delete(storefrontBuyerGroups).where(inArray(storefrontBuyerGroups.id, made.groups)).catch(() => undefined);
    if (made.pages.length > 0) await orm.delete(storefrontPages).where(inArray(storefrontPages.id, made.pages)).catch(() => undefined);
    await orm.delete(storefrontCollections).where(like(storefrontCollections.name, `%${tag}`)).catch(() => undefined);
    await orm.delete(storefrontRedirects).where(like(storefrontRedirects.target, `%${tag}`)).catch(() => undefined);
    if (itemIds.length > 0) await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
  }
  return results;
}
