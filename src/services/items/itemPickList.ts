import { and, asc, desc, eq, gt, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { items } from '../../db/schema.js';
import { foldedContains } from '../../lib/search/searchSql.js';
import type { ItemPick } from '../../lib/permissions/pickLists.js';
import type { ItemListSort, ItemListStats, ItemStockFilter } from '../../lib/items/itemListSort.js';
import { can } from '../../middleware/authorize.js';
import { ItemWarehouseStockService } from '../inventory/itemWarehouseStock.service.js';

/**
 * v9.0.138 (TD-888، تصمیم ت۱۰ الف مدل مجوز): فهرست انتخاب کالا (`GET /items/options`) برای فرم‌های بخش‌های دیگر (فاکتور و
 * حواله، رسید انبار، انبارگردانی، پروژه، خرید، ارتباط با مشتری، انتقال). فقط فیلدهای `ITEM_PICK_FIELDS` و موجودی هر انبار؛
 * میانگین بها فقط برای دارندگان `products.view`. فهرست کامل (`GET /items`، با نقطه سفارش، رزروها و نسخه رکورد) فقط با
 * مجوزهای بخش کالا باز است.
 */

/** The items under their reorder point, the same for the count on the page and its filter */
const atReorderPoint = (): SQL => and(gt(items.reorderPoint, 0), lte(items.currentStock, items.reorderPoint)) as SQL;

/** شرط نوع و جست‌وجوی کالا، مشترک فهرست کامل و فهرست انتخاب */
export function itemListConditions(
  type: string | undefined, search: string | undefined,
  options: { withCategory?: boolean; withImage?: boolean; category?: string; stock?: ItemStockFilter } = {},
): SQL {
  const conditions: SQL[] = [eq(items.isDeleted, 0)];
  if (type === 'product' || type === 'raw_material') conditions.push(eq(items.type, type));
  // v10.1.51 (OBS-R2-62): the gallery pages on the server, over items with a picture and of one category
  if (options.withImage) conditions.push(sql`(coalesce(${items.image}, '') <> '' OR coalesce(${items.thumbnail}, '') <> '')`);
  if (options.category) conditions.push(eq(items.category, options.category));
  if (options.stock === 'in_stock') conditions.push(gt(items.currentStock, 0));
  if (options.stock === 'out_of_stock') conditions.push(lte(items.currentStock, 0));
  if (options.stock === 'low_stock') conditions.push(atReorderPoint());
  // v10.0.218 (OBS-R1-74): فهرست کامل در دسته‌بندی هم جست‌وجو می‌کند، همان که جعبه جست‌وجوی صفحه کالاها می‌گوید
  // v11 phase 6.3p (U8): one search rule (`foldedContains`)
  const searched = foldedContains(options.withCategory ? [items.name, items.code, items.category] : [items.name, items.code], search);
  if (searched) conditions.push(searched);
  return and(...conditions) as SQL;
}

const SORT_COLUMNS = {
  category: items.category,
  code: items.code,
  name: items.name,
  reorder_point: items.reorderPoint,
  weighted_average_cost: items.weightedAverageCost,
  current_stock: items.currentStock,
} as const;

/** v10.0.218 (OBS-R1-74): ترتیب فهرست کامل؛ بی ستون تازه‌ترین کالا، و شناسه برای ترتیب پایدار میان صفحه‌ها */
export function itemListOrder(sort: ItemListSort | null): SQL[] {
  if (!sort) return [desc(items.id)];
  const column = SORT_COLUMNS[sort.key];
  return [sort.direction === 'desc' ? desc(column) : asc(column), desc(items.id)];
}

/** v10.0.218 (OBS-R1-74): آمار روی همه کالاهای پالایش، نه فقط ردیف‌های صفحه */
export async function itemListStats(where: SQL): Promise<ItemListStats> {
  const [row] = await orm.select({ lowStock: sql<number>`count(*)`.mapWith(Number) })
    .from(items)
    .where(and(where, atReorderPoint()));
  return { lowStock: Number(row?.lowStock) || 0 };
}

export interface ItemPickListQuery {
  type?: string;
  search?: string;
  /** بی سقف وقتی نیامده یا صفر است */
  limit?: number;
  /** only this item's row */
  id?: number;
  /** v11 phase 6.1ch (C13): only these items (`?ids=`), the chosen or stored ones a form's cut list lacks */
  ids?: number[];
}

export async function listItemPicks(user: { role?: string } | undefined, query: ItemPickListQuery): Promise<ItemPick[]> {
  const withCost = await can(user, 'products.view');
  const base = orm.select({
    id: items.id,
    type: items.type,
    name: items.name,
    code: items.code,
    unit: items.unit,
    secondUnit: items.secondUnit,
    secondUnitRatio: items.secondUnitRatio,
    category: items.category,
    image: items.image,
    thumbnail: items.thumbnail,
    color: items.color,
    weight: items.weight,
    material: items.material,
    size: items.size,
    currentStock: items.currentStock,
    weightedAverageCost: items.weightedAverageCost,
  }).from(items)
    .where(and(
      itemListConditions(query.type, query.search),
      query.id ? eq(items.id, query.id) : undefined,
      query.ids ? inArray(items.id, query.ids) : undefined,
    ))
    .orderBy(desc(items.id))
    .$dynamic();
  const rows = query.limit && query.limit > 0 ? await base.limit(query.limit) : await base;
  const stockMap = await ItemWarehouseStockService.getStocksForItems(orm, rows.map(r => r.id));

  return rows.map(({ weightedAverageCost, ...row }) => {
    const stocks: Record<string, number> = stockMap.get(row.id)?.byCode ?? {};
    const currentStock = Number(row.currentStock || 0);
    const pick: Record<string, unknown> = { ...row, currentStock, current_stock: currentStock, stocks };
    if (withCost) {
      pick.weightedAverageCost = weightedAverageCost;
      pick.weighted_average_cost = weightedAverageCost;
    }
    for (const [code, qty] of Object.entries(stocks)) pick[`stock_${code}`] = Number(qty || 0);
    return pick as unknown as ItemPick;
  });
}
