import request from 'supertest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  activityLogs, categories, items, storefrontMenuItems, storefrontMenus, storefrontRedirects, storefrontSales,
} from '../../db/schema.js';
import { legacyPathKey } from '../../lib/storefront/storefrontSeoRules.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { fixture } from './documentEntryTests.js';
import { runReservationCases } from './stockReservationTests.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';
import { siteLinkResolver } from '../../services/storefront/storefrontSiteLinkTargets.js';
import { openedNow } from '../setup/openedRecord.js';

/**
 * Full review fixes, package 6 piece 3: renaming a product category takes the site along, as a collection's rename does
 * (`storefrontCategoryRename.service.ts`), on real Express routes and PostgreSQL. Before, only the items moved.
 */
export async function runCategoryRenameSiteV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_category_rename_site_v12',
      'v12: a category rename takes its sales, menu links and old site address along in one transaction, its plan says so first, and one that would widen a sale needs the shop key',
      ['v12', 'package6', 'category', 'rename', 'storefront', 'security'], renameCase],
  ]);
}

type Body = Record<string, unknown>;
const DAYS = { startsOn: '2020-01-01', endsOn: '2099-12-31' };

async function renameCase(h: Harness, wrong: string[]): Promise<string> {
  const { openSiteShop } = await import('../fixtures/siteShop.js');
  const { getTestApp, loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
  const { createTestRole, createTestUser } = await import('../fixtures/factories.js');
  const f = await fixture(h);
  const tag = `${h.tag}6`;
  const app = await getTestApp();
  const shop = await openSiteShop(tag, { warehouseCode: f.wh });
  const made = { categories: [] as number[], sales: [] as number[], menuItems: [] as number[] };
  const [menuBefore] = await orm.select().from(storefrontMenus).where(eq(storefrontMenus.location, 'header'));
  try {
    const userWith = async (permissions: string[]) => {
      const s = await loginTestUserWithSession(app, (await createTestUser({ role: (await createTestRole({ permissions })).code })).username);
      return {
        plan: (id: number, name: string) => request(app).get(`/api/categories/${id}/rename-plan?name=${encodeURIComponent(name)}`).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken),
        save: async (id: number, body: Body) => request(app).put(`/api/categories/${id}`).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(await openedNow(`/api/categories/${id}`, body)),
      };
    };
    const editor = await userWith(['products.edit']);
    const viewer = await userWith(['products.view', 'storefront.view']);
    const shopEditor = await userWith(['products.edit', 'storefront.manage']);

    const old = `گردنبند آزمون ${tag}`;
    const fresh = `گردن‌آویز آزمون ${tag}`;
    const category = async (name: string, type: 'product' | 'raw_material' = 'product') => {
      const [row] = await orm.insert(categories).values({ name, prefix: `C${tag.slice(-3)}`, type, defaultUnit: 'عدد' }).returning();
      made.categories.push(row.id);
      return row;
    };
    const item = async (name: string, slug: string | null) => {
      const id = await f.item(0, 1_000, { [f.wh]: 5 });
      await orm.update(items).set({ category: name, name: `کالای ${slug ?? `بی‌سایت ${id}`} ${tag}` }).where(eq(items.id, id));
      if (slug) await shop.publish(id, `${slug}-${tag}`, '10000000');
      return id;
    };
    const sale = async (name: string) => {
      const [row] = await orm.insert(storefrontSales).values({ title: `حراج ${name}`, percent: 20, scope: 'category', category: name, isActive: 1, ...DAYS }).returning();
      made.sales.push(row.id);
      return row;
    };
    const bodyOf = (name: string, type = 'product') => ({ name, prefix: `C${tag.slice(-3)}`, type, defaultUnit: 'عدد' });
    const itemRow = async (id: number) => (await orm.select().from(items).where(eq(items.id, id)))[0];
    const saleRow = async (id: number) => (await orm.select().from(storefrontSales).where(eq(storefrontSales.id, id)))[0];
    const priceOnSite = async (slug: string) => {
      forgetOnSale();
      const data = (await shop.site.get(`/api/storefront/v1/products/${slug}-${tag}`)).body.data as Body | undefined;
      return `${String(data?.category)}|${String(data?.retailPrice)}|${String(data?.discountPercent)}`;
    };
    const redirectsTo = async (path: string) => (await orm.select().from(storefrontRedirects)
      .where(and(eq(storefrontRedirects.fromPath, legacyPathKey(path) ?? ''), eq(storefrontRedirects.isDeleted, 0))))[0];
    const addressOf = (name: string) => `/categories/${encodeURIComponent(name)}`;

    const cat = await category(old);
    const onSite = await item(old, 'neck');
    const offSite = await item(old, null);
    const running = await sale(old);
    const [link] = await orm.insert(storefrontMenuItems).values({ location: 'header', label: `گردنبند ${tag}`.slice(0, 40), linkKind: 'category', target: old }).returning();
    made.menuItems.push(link.id);
    const [led] = await orm.insert(storefrontRedirects).values({ fromPath: `/product-category/necklace-${tag}`, targetKind: 'category', target: old }).returning();
    if (await priceOnSite('neck') !== `${old}|8000000|20`) wrong.push(`setup: the sale is not on: ${await priceOnSite('neck')}`);

    // 1) the plan says what the rename changes; a sale's title only to a holder of the shop's keys
    const expected = (title: string) => ({
      from: old, to: fresh, items: 2,
      site: { products: 1, sales: [{ id: running.id, title }], menus: ['header'], address: true, shopKeyNeeded: false, shopKeyMissing: false },
    });
    for (const [who, title] of [[editor, ''], [shopEditor, running.title]] as const) {
      const told = await who.plan(cat.id, `  ${fresh} `);
      if (told.status !== 200 || JSON.stringify(told.body.data) !== JSON.stringify(expected(title))) wrong.push(`the plan: ${told.status} ${JSON.stringify(told.body).slice(0, 500)}`);
    }
    const doors = [(await viewer.plan(cat.id, fresh)).status, (await viewer.save(cat.id, bodyOf(fresh))).status, (await editor.plan(2_000_000_000, fresh)).status, (await editor.plan(cat.id, '  ')).status].join(',');
    if (doors !== '403,403,404,400') wrong.push(`the doors: ${doors}`);
    if ((await itemRow(onSite)).category !== old) wrong.push('a plan or a refused rename changed an item');

    // 2) the rename: items, sale, menu link and address together
    const versions = [(await itemRow(onSite)).version, (await itemRow(offSite)).version];
    const done = await editor.save(cat.id, bodyOf(fresh));
    if (done.status !== 200) wrong.push(`the rename: ${done.status} ${JSON.stringify(done.body)}`);
    if (JSON.stringify(done.body.data) !== JSON.stringify({ movedItems: 2, site: { sales: 1, menus: ['header'], redirected: true } })) wrong.push(`the answer: ${JSON.stringify(done.body)}`);
    const moved = [await itemRow(onSite), await itemRow(offSite)];
    if (moved.some((r, i) => r.category !== fresh || r.version !== versions[i] + 1)) wrong.push(`the items: ${JSON.stringify(moved.map(r => [r.category, r.version]))}`);
    const sold = await saleRow(running.id);
    if (sold.category !== fresh || sold.version !== running.version + 1 || sold.isActive !== 1) wrong.push(`the sale: ${sold.category} v${sold.version}`);
    if (await priceOnSite('neck') !== `${fresh}|8000000|20`) wrong.push(`the site after the rename: ${await priceOnSite('neck')}`);
    const [link2] = await orm.select().from(storefrontMenuItems).where(eq(storefrontMenuItems.id, link.id));
    const [menu2] = await orm.select().from(storefrontMenus).where(eq(storefrontMenus.location, 'header'));
    if (link2.target !== fresh || link2.label !== link.label || menu2.version !== menuBefore.version + 1) wrong.push(`the menu: ${link2.target}, version ${menuBefore.version} -> ${menu2.version}`);
    const oldAddress = await redirectsTo(addressOf(old));
    if (oldAddress?.targetKind !== 'category' || oldAddress.target !== fresh || oldAddress.isActive !== 1) wrong.push(`the old address: ${JSON.stringify(oldAddress)}`);
    const [led2] = await orm.select().from(storefrontRedirects).where(eq(storefrontRedirects.id, led.id));
    if (led2.target !== fresh) wrong.push(`a redirect to the old name: ${led2.target}`);
    const audits = await orm.select({ entityId: activityLogs.entityId }).from(activityLogs).where(and(inArray(activityLogs.entity, ['فروشگاه سایت', 'منوی سایت', 'دسته‌بندی کالا']),
      like(activityLogs.description, `%${fresh}%`), inArray(activityLogs.entityId, [`sale-${running.id}`, 'header', `redirect-${led.id}`, `redirect-${oldAddress?.id ?? 0}`, String(cat.id)])));
    if (audits.length !== 5) wrong.push(`audit rows: ${audits.length} (${audits.map(r => r.entityId).join(',')})`);

    // 3) a link kept inside a page still names the old category; it follows the old address
    const ref = (target: string) => ({ kind: 'category', target, itemId: null, campaignId: null, pageId: null, newsId: null });
    forgetOnSale();
    const resolve = await siteLinkResolver([ref(old), ref(fresh), ref(`ناشناس ${tag}`)]);
    const links = [resolve(ref(old)), resolve(ref(fresh)), resolve(ref(`ناشناس ${tag}`))];
    if (JSON.stringify(links) !== JSON.stringify([addressOf(fresh), addressOf(fresh), null])) wrong.push(`links inside pages: ${JSON.stringify(links)}`);

    // 4) back to the name it left: no address leads away from the page it is
    const back = await editor.save(cat.id, bodyOf(old));
    const rows = [(await redirectsTo(addressOf(old)))?.target, (await redirectsTo(addressOf(fresh)))?.target];
    if (back.status !== 200 || rows.some(target => target !== old) || (await saleRow(running.id)).category !== old) wrong.push(`renamed back: ${back.status} ${JSON.stringify(rows)}`);

    // 5) a name another sale already holds: that sale would come to cover these items, so the shop's own key is needed
    const taken = `دستبند آزمون ${tag}`;
    const waiting = await sale(taken);
    const plain = await category(`بی‌حراج آزمون ${tag}`);
    const plainItem = await item(plain.name, null);
    const widening = (await editor.plan(plain.id, taken)).body.data as { site?: Body } | undefined;
    if (widening?.site?.shopKeyNeeded !== true || widening.site.shopKeyMissing !== true) wrong.push(`the plan of a widening rename: ${JSON.stringify(widening)}`);
    const held = await editor.save(plain.id, bodyOf(taken));
    const [plainRow] = await orm.select().from(categories).where(eq(categories.id, plain.id));
    if (held.status !== 403 || held.body.code !== 'CATEGORY_RENAME_NEEDS_SHOP_KEY' || plainRow.name !== plain.name || (await itemRow(plainItem)).category !== plain.name) {
      wrong.push(`a widening rename without the shop key: ${held.status} ${JSON.stringify(held.body)} ${plainRow.name}`);
    }
    const allowed = await shopEditor.save(plain.id, bodyOf(taken));
    if (allowed.status !== 200 || (await itemRow(plainItem)).category !== taken || (await saleRow(waiting.id)).version !== waiting.version) wrong.push(`the same rename with the shop key: ${allowed.status} ${JSON.stringify(allowed.body)}`);
    // items left on a name without a category: the category's own sale would come to cover them too
    const orphanName = `بی‌دسته آزمون ${tag}`;
    await item(orphanName, null);
    const joined = await editor.save(cat.id, bodyOf(orphanName));
    if (joined.status !== 403 || (await saleRow(running.id)).category !== old) wrong.push(`a rename onto other items' name: ${joined.status} ${JSON.stringify(joined.body)}`);

    // 6) a category nothing on the site knows gets no address, and an edit that keeps the name touches no site row
    const raw = await category(`نگین آزمون ${tag}`, 'raw_material');
    const rawDone = await editor.save(raw.id, bodyOf(`نگین تازه آزمون ${tag}`, 'raw_material'));
    if (rawDone.status !== 200 || await redirectsTo(addressOf(raw.name))) wrong.push(`a raw material category: ${rawDone.status}, or an address was kept for it`);
    const before = (await saleRow(running.id)).version;
    const same = await editor.save(cat.id, { ...bodyOf(old), defaultUnit: 'جفت' });
    if (same.status !== 200 || (await saleRow(running.id)).version !== before) wrong.push(`an edit without a rename: ${same.status}`);
    return 'plan, rename with sale, menu, address and page links, rename back, the shop key, a category off the site';
  } finally {
    if (made.menuItems.length > 0) await orm.delete(storefrontMenuItems).where(inArray(storefrontMenuItems.id, made.menuItems)).catch(() => undefined);
    if (made.sales.length > 0) await orm.delete(storefrontSales).where(inArray(storefrontSales.id, made.sales)).catch(() => undefined);
    await orm.delete(storefrontRedirects).where(like(storefrontRedirects.target, `%${tag}`)).catch(() => undefined);
    await shop.close();
    if (made.categories.length > 0) await orm.delete(categories).where(inArray(categories.id, made.categories)).catch(() => undefined);
  }
}
