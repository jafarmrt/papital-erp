import type { Request } from 'express';
import { and, asc, count, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { items, storefrontBuyerGroups, storefrontSales } from '../../db/schema.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { businessTodayIsoDate, systemNowUtcIso } from '../../lib/businessClock.js';
import { OptimisticLockError, nextVersion } from '../../lib/occHelper.js';
import {
  SALES_MAX, SALE_NAME_MAX, isSaleScope, normalizedSale, saleCovers, saleProblem, saleStatus, type LiveSale, type SaleValues,
} from '../../lib/storefront/storefrontSaleRules.js';
import type { SaleInput, SaleRow, SalesView } from '../../lib/storefront/storefrontSaleContracts.js';
import { catalogItems } from './storefrontCatalog.service.js';
import { forgetOnSale } from './storefrontOnSaleCache.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';

/**
 * v12 phase 11a (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.2): «حراج‌ها» of the «فروشگاه سایت» section. Reading needs
 * `storefront.view`, writing `storefront.manage` (like the discount codes, which also decide what a buyer pays). A sale is
 * rebuilt from its known fields (`normalizedSale`), its items must be live finished products, its category or collection
 * one that live products have, and its groups live buyer groups. A save runs under the sale's version (a stale form is
 * 409) with an audit row in the same transaction; removing a sale is a soft delete. A save forgets the site's kept list
 * of items, so a sale that starts or stops by a save shows on the site's next read.
 *
 * `liveSales` is what pricing reads (phase 11b): the sales that are on and inside their days today.
 */
type SaleRecord = typeof storefrontSales.$inferSelect;

const invalid = (message: string, field: string, code: string) => new ValidationError(message, { field }, code);
const actorOf = (req: Request) => String((req.user as { username?: string } | undefined)?.username ?? '');

function valuesOf(row: SaleRecord): SaleValues {
  return {
    title: row.title, percent: row.percent, scope: isSaleScope(row.scope) ? row.scope : 'items', itemIds: row.itemIds ?? [],
    category: row.category, collection: row.collection, groupIds: row.groupIds ?? [], startsOn: row.startsOn, endsOn: row.endsOn,
    isActive: row.isActive === 1,
  };
}

const columnsOf = (v: SaleValues) => ({
  title: v.title, percent: v.percent, scope: v.scope, itemIds: v.itemIds, category: v.category, collection: v.collection,
  groupIds: v.groupIds, startsOn: v.startsOn, endsOn: v.endsOn, isActive: v.isActive ? 1 : 0,
});

/** The categories and the collections of live finished products, the names a sale may take */
async function liveNames(executor: DbExecutor): Promise<{ categories: string[]; collections: string[] }> {
  const rows = await executor.select({ category: items.category, collections: items.collections }).from(items)
    .where(and(eq(items.isDeleted, 0), eq(items.type, 'product')));
  const categories = new Set<string>();
  const collections = new Set<string>();
  for (const r of rows) {
    if (r.category?.trim()) categories.add(r.category.trim());
    for (const c of r.collections ?? []) if (c.trim()) collections.add(c.trim());
  }
  // a name longer than a sale may keep is not offered (the table would refuse it)
  const sorted = (names: Set<string>) => [...names].filter(n => n.length <= SALE_NAME_MAX).sort((a, b) => a.localeCompare(b, 'fa'));
  return { categories: sorted(categories), collections: sorted(collections) };
}

/** Every sale kept (at most `SALES_MAX`, newest first), or only the one of `onlyId` */
export async function listSales(executor: DbExecutor, onlyId?: number): Promise<SalesView> {
  const rows = await executor.select().from(storefrontSales)
    .where(and(eq(storefrontSales.isDeleted, 0), ...(onlyId === undefined ? [] : [eq(storefrontSales.id, onlyId)])))
    .orderBy(desc(storefrontSales.id)).limit(SALES_MAX);
  const itemIds = [...new Set(rows.flatMap(r => r.itemIds ?? []))];
  const itemRows = itemIds.length === 0 ? [] : await executor.select({ id: items.id, code: items.code, name: items.name, isDeleted: items.isDeleted })
    .from(items).where(inArray(items.id, itemIds));
  const itemById = new Map(itemRows.map(i => [i.id, i]));
  const onSite = await catalogItems(executor, await storefrontSettingValues(executor));
  const onSiteIds = new Set(onSite.map(i => i.itemId));
  const today = await businessTodayIsoDate();
  const groups = await executor.select({ id: storefrontBuyerGroups.id, title: storefrontBuyerGroups.title }).from(storefrontBuyerGroups)
    .where(eq(storefrontBuyerGroups.isDeleted, 0)).orderBy(asc(storefrontBuyerGroups.sortOrder), asc(storefrontBuyerGroups.id));
  return {
    sales: rows.map((row): SaleRow => {
      const values = valuesOf(row);
      return {
        ...values, id: row.id, version: row.version, status: saleStatus(values, today),
        itemsOnSite: onSite.filter(item => saleCovers(values, item)).length,
        items: values.itemIds.map(id => ({
          itemId: id, code: itemById.get(id)?.code ?? '', name: itemById.get(id)?.name ?? '', onSite: onSiteIds.has(id),
          removed: (itemById.get(id)?.isDeleted ?? 1) !== 0,
        })),
      };
    }),
    groups,
    ...(await liveNames(executor)),
  };
}

/** The sale as it is stored, or the first reason it cannot be (its items, names and groups are checked next) */
export function checkedSale(input: SaleInput): SaleValues {
  const values = normalizedSale(input);
  const problem = saleProblem(values);
  if (problem) throw invalid(problem.message, problem.field, problem.code);
  return values;
}

/**
 * What a save adds must exist: its new items (live finished products), a new category or collection (one that live
 * products have) and its new groups (live). What the sale already held is not checked again, so a sale whose item, name
 * or group was removed since can still be edited and turned off (a removed item is never on the site, and a removed
 * group has no buyer that signs in), and the colleague may take it off.
 */
async function checkReferences(tx: DbExecutor, v: SaleValues, before: SaleValues | null): Promise<void> {
  if (v.scope === 'items') {
    const added = v.itemIds.filter(id => !(before?.scope === 'items' && before.itemIds.includes(id)));
    if (added.length > 0) {
      const found = await tx.select({ id: items.id }).from(items)
        .where(and(inArray(items.id, added), eq(items.isDeleted, 0), eq(items.type, 'product'))).for('share');
      if (found.length !== added.length) throw invalid('یکی از کالاهای تازه انتخاب‌شده پیدا نشد یا حذف شده است.', 'itemIds', 'STOREFRONT_SALE_ITEMS_REQUIRED');
    }
  } else if ((v.scope === 'category' || v.scope === 'collection') && !(before?.scope === v.scope && before.category === v.category && before.collection === v.collection)) {
    const names = await liveNames(tx);
    if (v.scope === 'category' && !names.categories.includes(v.category)) {
      throw invalid(`دستهٔ «${v.category}» در کالاهای ERP نیست.`, 'category', 'STOREFRONT_SALE_CATEGORY_UNKNOWN');
    }
    if (v.scope === 'collection' && !names.collections.includes(v.collection)) {
      throw invalid(`کالکشن «${v.collection}» در کالاهای ERP نیست.`, 'collection', 'STOREFRONT_SALE_COLLECTION_UNKNOWN');
    }
  }
  const addedGroups = v.groupIds.filter(id => !(before?.groupIds.includes(id)));
  if (addedGroups.length > 0) {
    const groups = await tx.select({ id: storefrontBuyerGroups.id }).from(storefrontBuyerGroups)
      .where(and(inArray(storefrontBuyerGroups.id, addedGroups), eq(storefrontBuyerGroups.isDeleted, 0))).for('share');
    if (groups.length !== addedGroups.length) throw invalid('گروه خریدار انتخاب‌شده پیدا نشد.', 'groupIds', 'STOREFRONT_SALE_GROUP_INVALID');
  }
}

/** Two saves at once never both pass the cap: the count is read under one lock for all sales (as notices, forms, pages) */
async function refuseTooMany(tx: DbExecutor): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'storefront_sales'}))`);
  const [{ n }] = await tx.select({ n: count() }).from(storefrontSales).where(eq(storefrontSales.isDeleted, 0));
  if (Number(n) >= SALES_MAX) {
    throw invalid(`حداکثر ${SALES_MAX.toLocaleString('fa-IR')} حراج نگه داشته می‌شود؛ نخست حراج‌های پایان‌یافته را حذف کنید.`, 'title', 'STOREFRONT_SALES_TOO_MANY');
  }
}

export async function createSale(req: Request, input: SaleInput): Promise<SaleRow> {
  const values = checkedSale(input);
  const id = await orm.transaction(async (tx) => {
    await refuseTooMany(tx);
    await checkReferences(tx, values, null);
    const [created] = await tx.insert(storefrontSales).values({ ...columnsOf(values), createdBy: actorOf(req), updatedBy: actorOf(req) })
      .returning({ id: storefrontSales.id });
    await logActivity({
      req, tx, action: 'CREATE', entity: 'فروشگاه سایت', entityId: `sale-${created.id}`,
      description: `حراج «${values.title}» ساخته شد`, details: { after: values },
    });
    return created.id;
  });
  forgetOnSale();
  return saleById(orm, id);
}

async function lockedSale(tx: DbExecutor, id: number, expectedVersion: number): Promise<SaleRecord> {
  const [sale] = await tx.select().from(storefrontSales).where(and(eq(storefrontSales.id, id), eq(storefrontSales.isDeleted, 0))).for('update');
  if (!sale) throw new NotFoundError('حراج پیدا نشد.', undefined, 'STOREFRONT_SALE_NOT_FOUND');
  if (sale.version !== expectedVersion) {
    throw new OptimisticLockError({ entityType: 'StorefrontSale', entityId: id, expectedVersion, currentVersion: sale.version });
  }
  return sale;
}

export async function updateSale(req: Request, id: number, input: SaleInput & { version: number }): Promise<SaleRow> {
  const values = checkedSale(input);
  await orm.transaction(async (tx) => {
    const sale = await lockedSale(tx, id, input.version);
    await checkReferences(tx, values, valuesOf(sale));
    await tx.update(storefrontSales)
      .set({ ...columnsOf(values), updatedBy: actorOf(req), updatedAt: systemNowUtcIso(), version: nextVersion(sale.version) })
      .where(eq(storefrontSales.id, id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'فروشگاه سایت', entityId: `sale-${id}`,
      description: `حراج «${values.title}» ویرایش شد`, details: { before: valuesOf(sale), after: values },
    });
  });
  forgetOnSale();
  return saleById(orm, id);
}

export async function deleteSale(req: Request, id: number, version: number): Promise<void> {
  await orm.transaction(async (tx) => {
    const sale = await lockedSale(tx, id, version);
    await tx.update(storefrontSales)
      .set({ isDeleted: 1, isActive: 0, updatedBy: actorOf(req), updatedAt: systemNowUtcIso(), version: nextVersion(sale.version) })
      .where(eq(storefrontSales.id, id));
    await logActivity({
      req, tx, action: 'DELETE', entity: 'فروشگاه سایت', entityId: `sale-${id}`,
      description: `حراج «${sale.title}» حذف شد`, details: { before: valuesOf(sale) },
    });
  });
  forgetOnSale();
}

export async function saleById(executor: DbExecutor, id: number): Promise<SaleRow> {
  const row = (await listSales(executor, id)).sales.find(s => s.id === id);
  if (!row) throw new NotFoundError('حراج پیدا نشد.', undefined, 'STOREFRONT_SALE_NOT_FOUND');
  return row;
}

/** The sales that lower prices on a Tehran day (`YYYY-MM-DD`): on, not removed, and inside their days */
export async function liveSales(executor: DbExecutor, today: string): Promise<LiveSale[]> {
  const rows = await executor.select().from(storefrontSales).where(and(
    eq(storefrontSales.isDeleted, 0), eq(storefrontSales.isActive, 1), lte(storefrontSales.startsOn, today), gte(storefrontSales.endsOn, today),
  )).orderBy(asc(storefrontSales.id));
  return rows.flatMap((row) => {
    const v = valuesOf(row);
    return isSaleScope(row.scope)
      ? [{ id: row.id, percent: v.percent, scope: v.scope, itemIds: v.itemIds, category: v.category, collection: v.collection, groupIds: v.groupIds, endsOn: v.endsOn }]
      : [];
  });
}
