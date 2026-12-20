import type { Request } from 'express';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import {
  items, storefrontBuyerGroups, storefrontCampaigns, storefrontCollections, storefrontMenuItems, storefrontMenus, storefrontPages, storefrontSales,
} from '../../db/schema.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { nextVersion } from '../../lib/occHelper.js';
import { forgetOnSale } from './storefrontOnSaleCache.js';
import type { CollectionRenamePlan, CollectionRenameResult } from '../../lib/storefront/storefrontCollectionContracts.js';
import { collectionNameOf, renameCollectionOnItems } from '../media/collectionMembers.service.js';
import { collectionAddressKey, lockRedirects, redirectRenamedCollection } from './storefrontRedirects.service.js';

/**
 * Collections in bulk, piece 12-2 (owner's approval of 10 Azar 1405, V12_SITE_NEXT_START_PLAN.md §12.3): a collection
 * renamed, or merged into one that already exists. In one transaction: every live product carrying the old name carries
 * the new one (`renameCollectionOnItems`), and so do the sales of that collection, the «صفحه‌های ویژه» that show it, the
 * buyer groups limited to it and the menu links to it (each row's version advances and writes its own audit row, a menu
 * place's version too); the collection's words go with it unless the new name already has its own (then both rows are
 * kept and the old one is listed with no product); and the old address of the collection leads to the new one. The
 * sections of «صفحه‌های سایت» and «صفحهٔ اصلی» are only listed, for the owner to change (their drafts and published
 * copies are the owner's text). `GET …/rename-plan` says all this before the rename; both need `site_content.manage`
 * and one of the product card's keys. The sales, «صفحه‌های ویژه» and buyer groups that already name the new name come to
 * cover the old name's products (any rename), and in a merge the old name's come to cover the other's, so then the rename
 * needs the shop's own key (`storefront.manage`, the key of those screens) too; their titles are shown only to a holder
 * of `storefront.view`.
 *
 * Locks follow the other writers' order: the redirects' lock, the menu places, then the «صفحه‌های ویژه» (a page's save
 * locks it, then its sale, then items), the sales (a sale's save: the sale, then its items, then its groups), the items,
 * the buyer groups and the collection's words. A sale, page or group saved onto the old name while a rename runs is not
 * held back (its save reads the name without a lock); it is then left naming a collection with no product, as when a
 * collection's last product leaves it.
 */
const SITE_ENTITY = 'فروشگاه سایت';
const MENU_ENTITY = 'منوی سایت';
const COLLECTION_ENTITY = 'کالکشن سایت';
const LISTED_MAX = 50;
const actorOf = (req: Request) => String((req.user as { username?: string } | undefined)?.username ?? '');
const liveProduct = and(eq(items.isDeleted, 0), eq(items.type, 'product'))!;

/** What the caller holds of the shop's own keys (read by the route) */
export interface RenameCaller { seesShop: boolean; managesShop: boolean }

/** the old name exactly as the products carry it (an old name may predate the rules: two spaces, a space at its end) */
function oldName(raw: string): string {
  const name = raw;
  if (!name.trim()) throw new ValidationError('نام کالکشن کنونی را بنویسید.', { field: 'from' }, 'COLLECTION_NAME_REQUIRED');
  return name;
}

function namesOf(raw: { from: string; to: string }): { from: string; to: string } {
  const from = oldName(raw.from);
  let to: string;
  try {
    to = collectionNameOf(raw.to);
  } catch (error) {
    if (error instanceof ValidationError) throw new ValidationError(error.message, { field: 'to' }, error.code);
    throw error;
  }
  if (from === to) throw new ValidationError('نام تازه همان نام کنونی است.', { field: 'to' }, 'COLLECTION_RENAME_SAME');
  return { from, to };
}

/** Whether a page's sections (a draft or its published copy) hold the name as a value anywhere */
function mentions(value: unknown, name: string, depth = 0): boolean {
  if (depth > 12) return false;
  if (typeof value === 'string') return value === name;
  if (Array.isArray(value)) return value.some(v => mentions(v, name, depth + 1));
  if (value && typeof value === 'object') return Object.values(value).some(v => mentions(v, name, depth + 1));
  return false;
}

async function planOf(executor: DbExecutor, from: string, to: string, caller: RenameCaller): Promise<CollectionRenamePlan> {
  const carries = (name: string) => sql`${name} = ANY(${items.collections})`;
  const [{ products }] = await executor.select({ products: sql<number>`count(*)::int` }).from(items).where(and(liveProduct, carries(from)));
  const [{ taken }] = await executor.select({ taken: sql<number>`count(*)::int` }).from(items).where(and(liveProduct, carries(to)));
  const sales = await executor.select({ id: storefrontSales.id, title: storefrontSales.title }).from(storefrontSales)
    .where(and(eq(storefrontSales.isDeleted, 0), eq(storefrontSales.scope, 'collection'), eq(storefrontSales.collection, from))).orderBy(asc(storefrontSales.id));
  const campaigns = await executor.select({ id: storefrontCampaigns.id, title: storefrontCampaigns.title }).from(storefrontCampaigns)
    .where(and(eq(storefrontCampaigns.isDeleted, 0), eq(storefrontCampaigns.collection, from))).orderBy(asc(storefrontCampaigns.id));
  const groups = await executor.select({ id: storefrontBuyerGroups.id, title: storefrontBuyerGroups.title }).from(storefrontBuyerGroups)
    .where(and(eq(storefrontBuyerGroups.isDeleted, 0), sql`${from} = ANY(${storefrontBuyerGroups.collections})`)).orderBy(asc(storefrontBuyerGroups.id));
  const menuRows = await executor.selectDistinct({ location: storefrontMenuItems.location }).from(storefrontMenuItems)
    .where(and(eq(storefrontMenuItems.isDeleted, 0), eq(storefrontMenuItems.linkKind, 'collection'), eq(storefrontMenuItems.target, from)));
  const words = await executor.select({ name: storefrontCollections.name, showOnSite: storefrontCollections.showOnSite }).from(storefrontCollections)
    .where(inArray(storefrontCollections.name, [from, to]));
  const pageRows = await executor.select({ id: storefrontPages.id, title: storefrontPages.title, kind: storefrontPages.kind, sections: storefrontPages.sections, published: storefrontPages.published })
    .from(storefrontPages).where(eq(storefrontPages.isDeleted, 0)).orderBy(asc(storefrontPages.id));
  const hasWords = (name: string) => words.some(w => w.name === name);
  const merging = Number(taken) > 0 || hasWords(to);
  // a merge widens the old name's sales, pages and groups to the other's products; and the new name's own (even with no
  // product yet: a group may be limited to a collection to come) reach the old name's products, merge or not
  const counted = async (rows: Promise<Array<{ n: number }>>) => Number((await rows)[0]?.n ?? 0);
  const n = sql<number>`count(*)::int`;
  const shopRows = await counted(executor.select({ n }).from(storefrontSales)
    .where(and(eq(storefrontSales.isDeleted, 0), eq(storefrontSales.scope, 'collection'), eq(storefrontSales.collection, to))))
    + await counted(executor.select({ n }).from(storefrontCampaigns).where(and(eq(storefrontCampaigns.isDeleted, 0), eq(storefrontCampaigns.collection, to))))
    + await counted(executor.select({ n }).from(storefrontBuyerGroups).where(and(eq(storefrontBuyerGroups.isDeleted, 0), sql`${to} = ANY(${storefrontBuyerGroups.collections})`)));
  const shopKeyNeeded = shopRows > 0 || (merging && sales.length + campaigns.length + groups.length > 0);
  const shown = (rows: Array<{ id: number; title: string }>) => rows.slice(0, LISTED_MAX).map(r => (caller.seesShop ? r : { id: r.id, title: '' }));
  return {
    from, to, products: Number(products), merging,
    sales: shown(sales), campaigns: shown(campaigns), groups: shown(groups),
    menus: menuRows.map(r => r.location).sort(),
    words: !hasWords(from) ? 'none' : hasWords(to) ? 'keep-both' : 'move',
    // piece 12-3: a rename keeps the collection's place on the site; a merge keeps the place of the collection it joins
    fromHidden: words.some(w => w.name === from && w.showOnSite === 0), toHidden: words.some(w => w.name === to && w.showOnSite === 0),
    shopKeyNeeded, redirects: collectionAddressKey(from) !== null, shopKeyMissing: shopKeyNeeded && !caller.managesShop,
    pages: pageRows.filter(p => mentions(p.sections, from) || mentions(p.published, from)).slice(0, LISTED_MAX).map(p => ({ id: p.id, title: p.title, kind: p.kind })),
  };
}

/** `GET /api/storefront/collections/rename-plan?from=&to=`: what a rename would change, and the pages left to the owner */
export async function collectionRenamePlan(executor: DbExecutor, raw: { from: string; to: string }, caller: RenameCaller): Promise<CollectionRenamePlan> {
  const { from, to } = namesOf(raw);
  const plan = await planOf(executor, from, to, caller);
  if (plan.products === 0) throw new NotFoundError(`هیچ محصولی کالکشن «${from}» را ندارد.`, undefined, 'COLLECTION_NOT_FOUND');
  return plan;
}

/** `POST /api/storefront/collections/rename`: the rename itself, in one transaction */
export async function renameCollection(req: Request, raw: { from: string; to: string }, caller: RenameCaller): Promise<CollectionRenameResult> {
  const { from, to } = namesOf(raw);
  const actor = actorOf(req);
  const done = await orm.transaction(async (tx) => {
    const at = systemNowUtcIso();
    const said = (what: string) => `${what}: کالکشن «${from}» به «${to}» تغییر نام داد`;
    await lockRedirects(tx);
    // a menu is saved whole under its place's version: every place is locked first (in order), so a save that adds a link
    // to the old name either lands before this read or waits, and the version advances so an editor open on it is told
    await tx.select({ location: storefrontMenus.location }).from(storefrontMenus).orderBy(asc(storefrontMenus.location)).for('update');
    const campaigns = await tx.select().from(storefrontCampaigns)
      .where(and(eq(storefrontCampaigns.isDeleted, 0), eq(storefrontCampaigns.collection, from))).orderBy(asc(storefrontCampaigns.id)).for('update');
    const sales = await tx.select().from(storefrontSales)
      .where(and(eq(storefrontSales.isDeleted, 0), eq(storefrontSales.scope, 'collection'), eq(storefrontSales.collection, from))).orderBy(asc(storefrontSales.id)).for('update');

    // read under those locks: whether the new name is already a collection, and the pages that name the old one (left untouched)
    const plan = await planOf(tx, from, to, caller);
    if (plan.shopKeyMissing) {
      throw new ForbiddenError(
        `تغییر «${from}» به «${to}» حراج، صفحهٔ ویژه یا گروه خریدارانی را به محصولات بیشتری می‌کشاند و کلید «مدیریت فروشگاه سایت» را هم می‌خواهد.`,
        undefined, 'COLLECTION_RENAME_NEEDS_SHOP_KEY',
      );
    }
    const products = await renameCollectionOnItems(tx, from, to, { req, userId: req.user?.id, username: actor });
    if (products.length === 0) throw new NotFoundError(`هیچ محصولی کالکشن «${from}» را ندارد.`, undefined, 'COLLECTION_NOT_FOUND');
    // a sale's save locks its items, then its groups: the groups come after the items here too
    const groups = await tx.select().from(storefrontBuyerGroups)
      .where(and(eq(storefrontBuyerGroups.isDeleted, 0), sql`${from} = ANY(${storefrontBuyerGroups.collections})`)).orderBy(asc(storefrontBuyerGroups.id)).for('update');

    for (const campaign of campaigns) {
      await tx.update(storefrontCampaigns).set({ collection: to, version: nextVersion(campaign.version), updatedBy: actor, updatedAt: at }).where(eq(storefrontCampaigns.id, campaign.id));
      await logActivity({ req, tx, action: 'UPDATE', entity: SITE_ENTITY, entityId: `campaign-${campaign.id}`, description: said(`صفحهٔ ویژهٔ «${campaign.title}»`), details: { before: { collection: from }, after: { collection: to } } });
    }
    for (const sale of sales) {
      await tx.update(storefrontSales).set({ collection: to, version: nextVersion(sale.version), updatedBy: actor, updatedAt: at }).where(eq(storefrontSales.id, sale.id));
      await logActivity({ req, tx, action: 'UPDATE', entity: SITE_ENTITY, entityId: `sale-${sale.id}`, description: said(`حراج «${sale.title}»`), details: { before: { collection: from }, after: { collection: to } } });
    }
    for (const group of groups) {
      const before = group.collections ?? [];
      const after = [...new Set(before.map(c => (c === from ? to : c)))];
      await tx.update(storefrontBuyerGroups).set({ collections: after, version: nextVersion(group.version), updatedAt: at }).where(eq(storefrontBuyerGroups.id, group.id));
      await logActivity({ req, tx, action: 'UPDATE', entity: SITE_ENTITY, entityId: `buyer-group-${group.id}`, description: said(`گروه خریداران «${group.title}»`), details: { before: { collections: before }, after: { collections: after } } });
    }

    const links = await tx.select({ id: storefrontMenuItems.id, location: storefrontMenuItems.location }).from(storefrontMenuItems)
      .where(and(eq(storefrontMenuItems.isDeleted, 0), eq(storefrontMenuItems.linkKind, 'collection'), eq(storefrontMenuItems.target, from)));
    const places = [...new Set(links.map(l => l.location))].sort();
    for (const location of places) {
      const [menu] = await tx.select().from(storefrontMenus).where(eq(storefrontMenus.location, location));
      const ids = links.filter(l => l.location === location).map(l => l.id);
      await tx.update(storefrontMenuItems).set({ target: to, updatedBy: actor, updatedAt: at }).where(inArray(storefrontMenuItems.id, ids));
      if (menu) await tx.update(storefrontMenus).set({ version: nextVersion(menu.version), updatedBy: actor, updatedAt: at }).where(eq(storefrontMenus.location, location));
      await logActivity({ req, tx, action: 'UPDATE', entity: MENU_ENTITY, entityId: location, description: said(`${ids.length.toLocaleString('fa-IR')} پیوند منو`), details: { menuItemIds: ids, before: { target: from }, after: { target: to } } });
    }

    const words = await tx.select().from(storefrontCollections).where(inArray(storefrontCollections.name, [from, to])).for('update');
    const oldWords = words.find(w => w.name === from);
    const newWords = words.find(w => w.name === to);
    let wordsMoved = false;
    if (oldWords && !newWords) {
      // piece 12-3: a rename takes the collection's place on the site («نمایش در سایت», «ترتیب نمایش») with its words; a merge
      // into a collection with no words of its own keeps that collection's place (shown, no order), never the old name's
      await tx.update(storefrontCollections).set({
        name: to, ...(plan.merging ? { showOnSite: 1, sortOrder: 0 } : {}), version: nextVersion(oldWords.version), updatedBy: actor, updatedAt: at,
      }).where(eq(storefrontCollections.id, oldWords.id));
      await logActivity({ req, tx, action: 'UPDATE', entity: COLLECTION_ENTITY, entityId: `collection-${oldWords.id}`, description: `متن و تصویر کالکشن «${from}» با نام تازهٔ «${to}» ماند${plan.merging && oldWords.showOnSite === 0 ? '؛ روی سایت نمایش داده می‌شود' : ''}`, details: plan.merging
        ? { before: { name: from, showOnSite: oldWords.showOnSite === 1, sortOrder: oldWords.sortOrder }, after: { name: to, showOnSite: true, sortOrder: 0 } }
        : { before: { name: from }, after: { name: to } } });
      wordsMoved = true;
    }
    const redirected = await redirectRenamedCollection(req, tx, { from, to });
    return {
      from, to, merged: plan.merging, products: products.length, sales: sales.length, campaigns: campaigns.length, groups: groups.length, menus: places,
      wordsMoved, wordsKeptApart: Boolean(oldWords && newWords), redirected,
      // the pages still naming the old name, left to the owner
      pages: plan.pages,
    };
  });
  // piece 12-3: the site's kept list of items carries the collections it may name: the new name is read afresh at once
  forgetOnSale();
  return done;
}
