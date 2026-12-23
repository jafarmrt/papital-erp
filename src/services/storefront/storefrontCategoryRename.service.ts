import { and, asc, eq, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { items, storefrontMenuItems, storefrontProducts, storefrontRedirects, storefrontSales } from '../../db/schema.js';
import { ForbiddenError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { nextVersion } from '../../lib/occHelper.js';
import type { CategoryRenameSitePlan } from '../../lib/items/categoryRename.js';
import type { CategoryRename, CategoryRenameCaller, CategoryRenameHooks } from '../items/categoryRenameHooks.js';
import { lockMenuPlaces, renameMenuLinks } from './storefrontMenuLinkRename.js';
import { forgetOnSale } from './storefrontOnSaleCache.js';
import { lockRedirects, nameAddressKey, redirectRenamedName } from './storefrontRedirects.service.js';

/**
 * v12 (full review fixes, package 6 piece 3): a product category renamed in the ERP is renamed on the site too, as a
 * collection is (`storefrontCollectionRename.service.ts`), in the rename's own transaction: the sales of the category and
 * the menu links to it take the new name (each version advances, each row its audit row), redirects that led to the old
 * name lead to the new one, and the old address of the category's page goes to the new one. A link kept inside a page, a
 * notice or a slide follows the old address (`siteLinkResolver`), so no page changes by itself. Before, only the items
 * moved: a running sale stopped lowering prices, the menu link left the site and the old address was a 404.
 *
 * Names are matched as the items are (`lower(btrim(…))`, `itemCategoryIdentity.ts`). A rename that would make a sale cover
 * more products (a sale already names the new name, or other items carry it) also needs the shop's own key, as for a
 * collection. A sale saved onto the old name while a rename runs is not held back (its save reads the name without a
 * lock); it is then left naming a category without products, as when its last product leaves it.
 */
const SITE_ENTITY = 'فروشگاه سایت';
const sameName = (column: AnyColumn, name: string): SQL => sql`lower(btrim(${column})) = lower(btrim(${name}::text))`;
const liveProduct = and(eq(items.isDeleted, 0), eq(items.type, 'product'))!;

async function salesOf(executor: DbExecutor, name: string, lock = false) {
  const read = executor.select().from(storefrontSales)
    .where(and(eq(storefrontSales.isDeleted, 0), eq(storefrontSales.scope, 'category'), sameName(storefrontSales.category, name))).orderBy(asc(storefrontSales.id));
  return lock ? read.for('update') : read;
}

/** Each way the live products write the category's name, how many carry it and how many of them have ever been put on the site */
async function productsOf(executor: DbExecutor, name: string) {
  const rows = await executor.select({
    text: items.category, products: sql<number>`count(*)::int`, known: sql<number>`count(${storefrontProducts.itemId})::int`,
    onSite: sql<number>`(count(*) FILTER (WHERE ${storefrontProducts.isPublished} = 1))::int`,
  }).from(items).leftJoin(storefrontProducts, eq(storefrontProducts.itemId, items.id))
    .where(and(liveProduct, sameName(items.category, name))).groupBy(items.category);
  return rows.map(r => ({ text: r.text ?? '', products: Number(r.products), known: Number(r.known), onSite: Number(r.onSite) }));
}

async function planOf(executor: DbExecutor, { from, to }: CategoryRename, caller: CategoryRenameCaller): Promise<CategoryRenameSitePlan | null> {
  const written = await productsOf(executor, from);
  const sales = await salesOf(executor, from);
  const menus = await executor.selectDistinct({ location: storefrontMenuItems.location }).from(storefrontMenuItems)
    .where(and(eq(storefrontMenuItems.isDeleted, 0), eq(storefrontMenuItems.linkKind, 'category'), sameName(storefrontMenuItems.target, from)));
  const [{ sameKey }] = (await executor.execute(sql`SELECT lower(btrim(${from}::text)) = lower(btrim(${to}::text)) AS "sameKey"`)).rows as Array<{ sameKey: boolean }>;
  const joins = !sameKey && (await productsOf(executor, to)).length > 0;
  // a sale covers the items that write its category exactly so; after the rename every item of the category does
  const shopKeyNeeded = (!sameKey && (await salesOf(executor, to)).length > 0) || (sales.length > 0 && (joins || written.length > 1));
  const known = written.some(w => w.known > 0);
  if (!known && sales.length === 0 && menus.length === 0 && !shopKeyNeeded) return null;
  return {
    products: written.reduce((sum, w) => sum + w.onSite, 0),
    sales: sales.map(s => ({ id: s.id, title: caller.seesShop ? s.title : '' })),
    menus: menus.map(m => m.location).sort(),
    address: known && nameAddressKey('category', from) !== null,
    shopKeyNeeded, shopKeyMissing: shopKeyNeeded && !caller.managesShop,
  };
}

/** The old names whose address was a page of the site, and those a redirect still leads to */
async function oldNames(tx: DbExecutor, from: string): Promise<{ addresses: string[]; led: string[] }> {
  const known = (await productsOf(tx, from)).filter(w => w.known > 0);
  const targets = await tx.selectDistinct({ target: storefrontRedirects.target }).from(storefrontRedirects)
    .where(and(eq(storefrontRedirects.isDeleted, 0), eq(storefrontRedirects.targetKind, 'category'), sameName(storefrontRedirects.target, from)));
  return {
    addresses: known.length === 0 ? [] : [...new Set([from, ...known.map(w => w.text)].map(name => name.trim()))],
    led: targets.map(t => t.target),
  };
}

export const storefrontCategoryRenameHooks: CategoryRenameHooks = {
  plan: planOf,

  async follow(req, tx, rename, caller, moveItems) {
    const { from, to } = rename;
    const actor = String((req.user as { username?: string } | undefined)?.username ?? '');
    const at = systemNowUtcIso();
    const said = (what: string) => `${what}: دستهٔ «${from}» به «${to}» تغییر نام داد`;
    await lockRedirects(tx);
    await lockMenuPlaces(tx);
    const sales = await salesOf(tx, from, true);
    const plan = await planOf(tx, rename, caller);
    if (plan?.shopKeyMissing) {
      throw new ForbiddenError(
        `تغییر نام دستهٔ «${from}» به «${to}» حراجی را به محصولات بیشتری می‌کشاند و کلید «مدیریت فروشگاه سایت» را هم می‌خواهد.`,
        undefined, 'CATEGORY_RENAME_NEEDS_SHOP_KEY',
      );
    }
    const old = await oldNames(tx, from);
    await moveItems();
    if (!plan && old.led.length === 0) return null;

    for (const sale of sales) {
      await tx.update(storefrontSales).set({ category: to, version: nextVersion(sale.version), updatedBy: actor, updatedAt: at }).where(eq(storefrontSales.id, sale.id));
      await logActivity({ req, tx, action: 'UPDATE', entity: SITE_ENTITY, entityId: `sale-${sale.id}`, description: said(`حراج «${sale.title}»`), details: { before: { category: sale.category }, after: { category: to } } });
    }
    const menus = await renameMenuLinks(req, tx, {
      links: and(eq(storefrontMenuItems.linkKind, 'category'), sameName(storefrontMenuItems.target, from))!, from, to, said, at,
    });
    let redirected = false;
    for (const name of new Set([...old.led, ...old.addresses])) {
      if (await redirectRenamedName(req, tx, 'category', { from: name, to }, old.addresses.includes(name))) redirected = true;
    }
    return { sales: sales.length, menus, redirected };
  },

  // the site's kept list of items carries each one's category and price: the next read reads them afresh
  committed: forgetOnSale,
};
