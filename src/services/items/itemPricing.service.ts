import { and, eq, inArray } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { appSettings, items } from '../../db/schema.js';
import { getStrategyCanonicalKey, formatStrategyDisplayTitle, normalizeStrategyTitle } from '../../utils.js';
import type { DecimalValue } from '../../lib/financialDecimal.js';
import { money, type Money } from '../../lib/money.js';
import { priceListMatcher } from '../../lib/items/excelPriceColumns.js';
import { lockStockItems } from '../inventory/stockItemLocks.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { ConflictError, NotFoundError } from '../../errors/customErrors.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { priceInForce } from '../../lib/items/priceTimeline.js';
import { formatPersianDate } from '../../utils/dateUtils.js';
import {
  closePriceRows, insertPriceRow, planPriceEntry, priceListKey, priceRowOf, priceTimelines, writePriceEntry, type PriceRow,
} from './itemPriceTimeline.js';

export interface PriceItemRecord {
  id?: number | string;
  itemId?: number | string;
  item_id?: number | string;
  title?: string;
  price?: DecimalValue;
  currency?: string | null;
  isDeleted?: number | null;
  is_deleted?: number | null;
  [key: string]: unknown;
}

/** یک نوشتن قیمت: تنظیم مبلغ یک فهرست قیمت، یا حذف صریح آن (`remove`) */
export interface ItemPriceWrite {
  itemId: number;
  title: string;
  price?: DecimalValue;
  currency?: string;
  remove?: boolean;
  /** v12 (request 25): the day it starts, past or future; today without it */
  effectiveFrom?: string;
  reason?: string;
}

export interface ItemPriceChange {
  itemId: number;
  itemCode: string;
  itemName: string;
  title: string;
  action: 'CREATED' | 'UPDATED' | 'DELETED';
  beforePrice: Money | null;
  beforeCurrency: string | null;
  afterPrice: number | null;
  currency: string | null;
  /** شناسه ردیف تازه (تنظیم) */
  priceId?: number;
  effectiveFrom: string;
  reason: string | null;
  /** whether today's price of the list is another one now; a past price behind a later one and a future price leave it */
  currentChanged: boolean;
}

export interface ItemPriceWriteResult {
  changes: ItemPriceChange[];
  /** کالاهایی که پیدا نشدند یا حذف شده‌اند؛ نوشتنشان نادیده گرفته شد */
  missingItemIds: number[];
  /** به ترتیب نوشتن‌ها: شناسه ردیف فعال فهرست پس از نوشتن (تازه یا بی‌تغییر)، یا null */
  priceIds: Array<number | null>;
}

export class ItemPricingService {
  /**
   * Retrieves active pricing strategy titles configured in system settings.
   * v9.0.175 (TD-660): درون تراکنش با همان `tx` خوانده می‌شود (AGENTS §19).
   */
  static async getPricingStrategies(executor: DbExecutor = orm): Promise<string[]> {
    // v10.0.201 (OBS-R1-72): خطای خواندن یا مقدار ناخوانا دیگر بلعیده نمی‌شود و به فهرست پیش‌فرض نمی‌رسد
    const [row] = await executor.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
    const read = readPricingStrategies(row?.value);
    if ('error' in read) throw new ConflictError(read.error, undefined, 'PRICING_STRATEGIES_UNREADABLE');
    return read.titles;
  }

  /**
   * Filters price records keeping only active prices and the latest price entry per canonical strategy for each item.
   * v9.0.152 (TD-647، ت۱ الف): با فهرست‌های فعال، فقط قیمت فهرست‌های تنظیم‌شده برمی‌گردد؛ پیش‌تر هر عنوانی (از جمله
   * «میانگین خرید (WAC)» و «موجودی کل» از ورود اکسل، یا فهرستی که از تنظیمات حذف شده) به کشوی قیمت فاکتور فروش می‌رفت.
   */
  static filterActivePrices(allPricesList: PriceItemRecord[], activeStrategies?: string[]): PriceItemRecord[] {
    const mapByItemAndTitle = new Map<string, PriceItemRecord>();
    const configured = activeStrategies ? priceListMatcher(activeStrategies) : null;

    for (const p of allPricesList) {
      if (p.isDeleted === 1 || p.is_deleted === 1) continue;
      const rawTitle = (p.title || '').trim();
      if (!rawTitle) continue;

      const canonicalKey = getStrategyCanonicalKey(rawTitle);
      if (!canonicalKey) continue;
      if (configured && !configured.match(rawTitle)) continue;

      const key = `${p.itemId || p.item_id}_${canonicalKey}`;
      const existing = mapByItemAndTitle.get(key);
      const cleanDisplayTitle = formatStrategyDisplayTitle(p.title);

      if (!existing) {
        mapByItemAndTitle.set(key, {
          ...p,
          title: cleanDisplayTitle
        });
      } else {
        const existingId = Number(existing.id) || 0;
        const currentId = Number(p.id) || 0;
        if (currentId > existingId) {
          mapByItemAndTitle.set(key, {
            ...p,
            title: cleanDisplayTitle
          });
        }
      }
    }

    return Array.from(mapByItemAndTitle.values());
  }

  /**
   * v9.0.175 (TD-660، B05-14): همه نوشتن‌های قیمت فرم و صفحه قیمت‌گذاری (`POST /items/:id/prices` و `batch-update`) از این
   * تابع و درون تراکنش فراخوان می‌گذرند. کالاها پیش از خواندن قیمت‌های فعال به ترتیب صعودی شناسه با `lockStockItems`
   * (FOR NO KEY UPDATE) قفل می‌شوند، پس دو ذخیره هم‌زمان یک فهرست پشت هم اجرا می‌شوند و هر فهرست یک ردیف فعال دارد.
   * پیش‌تر `POST` بی تراکنش و قفل می‌خواند، نرم حذف و درج می‌کرد و پنج ذخیره هم‌زمان «عمده» چهار ردیف فعال ساخت؛ قفل
   * ردیف قیمت‌های موجود در `batch-update` هم جلوی درج هم‌زمان قیمت تازه را نمی‌گرفت.
   * قیمتی که تنها قیمت فعال فهرستش با همان مبلغ و ارز است دوباره نوشته نمی‌شود (همان قاعده ورود اکسل، TD-662).
   * v12 (request 25): a write starts on its `effectiveFrom` (today without it) and leaves the prices of other days alone
   * (`planPriceEntry`); `beforePrice` is the price the list had on that day.
   */
  static async applyPriceWrites(tx: DbExecutor, writes: ItemPriceWrite[], strategies: string[]): Promise<ItemPriceWriteResult> {
    const itemIds = [...new Set(writes.map(w => Number(w.itemId)).filter(id => Number.isInteger(id) && id > 0))];
    if (itemIds.length === 0) return { changes: [], missingItemIds: [], priceIds: writes.map(() => null) };
    await lockStockItems(tx, itemIds);
    const liveItems = await tx.select({ id: items.id, name: items.name, code: items.code }).from(items)
      .where(and(inArray(items.id, itemIds), eq(items.isDeleted, 0)));
    const itemById = new Map(liveItems.map(i => [i.id, i]));
    const timelines = await priceTimelines(tx, itemIds);
    const matcher = priceListMatcher(strategies);
    const today = await businessTodayIsoDate();
    const changes: ItemPriceChange[] = [];
    const priceIds: Array<number | null> = [];

    for (const w of writes) {
      const item = itemById.get(Number(w.itemId));
      if (!item) {
        priceIds.push(null);
        continue;
      }
      const title = matcher.match(String(w.title)) ?? normalizeStrategyTitle(String(w.title));
      const key = priceListKey({ itemId: item.id, title });
      const list = timelines.get(key) ?? [];
      const effectiveFrom = w.effectiveFrom || today;
      const currency = String(w.currency || 'IRR');
      const plan = planPriceEntry(list, { price: w.remove ? null : { amount: money(w.price ?? 0), currency }, effectiveFrom, reason: w.reason });
      if (!plan) {
        priceIds.push(w.remove ? null : priceInForce(list, effectiveFrom)?.id ?? null);
        continue;
      }
      const inserted = await writePriceEntry(tx, item.id, title, plan);
      const next = [...list.filter(row => !plan.replaces.includes(row)), ...(inserted ? [inserted] : [])];
      timelines.set(key, next);
      priceIds.push(w.remove ? null : inserted?.id ?? null);
      changes.push({
        itemId: item.id, itemCode: item.code, itemName: item.name, title,
        beforePrice: plan.before?.price ?? null, beforeCurrency: plan.before?.currency ?? null,
        action: w.remove ? 'DELETED' : plan.before ? 'UPDATED' : 'CREATED',
        afterPrice: w.remove ? null : money(w.price ?? 0).toNumber(),
        currency: w.remove ? null : currency,
        ...(w.remove || !inserted ? {} : { priceId: inserted.id }),
        effectiveFrom, reason: w.reason?.trim() || null,
        currentChanged: priceInForce(list, today)?.id !== priceInForce(next, today)?.id,
      });
    }
    return { changes, missingItemIds: itemIds.filter(id => !itemById.has(id)), priceIds };
  }
}

/**
 * v12 (request 25): the corrections of a price in «تاریخچه»: another start day, or withdrawing a price that should never have
 * been recorded. The old row stays in the history with the reason it left, and the audit row holds both.
 */
export interface PriceCorrection {
  itemCode: string;
  itemName: string;
  title: string;
  row: PriceRow;
  /** the row with the new start day; null when the price was withdrawn or already started on that day */
  replacement: PriceRow | null;
  /** whether today's price of the list is another one now */
  currentChanged: boolean;
}

/** The row under the lock of its item, with the other live rows of its list */
async function lockedRow(tx: DbExecutor, itemId: number, priceId: number) {
  await lockStockItems(tx, [itemId]);
  const [item] = await tx.select({ code: items.code, name: items.name }).from(items).where(and(eq(items.id, itemId), eq(items.isDeleted, 0)));
  if (!item) throw new NotFoundError('کالای مورد نظر یافت نشد یا حذف شده است');
  const row = await priceRowOf(tx, itemId, priceId);
  if (!row) throw new NotFoundError('این قیمت در تاریخچهٔ کالا پیدا نشد');
  if (row.isDeleted !== 0) {
    throw new ConflictError('این قیمت در این فاصله اصلاح، جایگزین یا برداشته شده است؛ تاریخچه را دوباره باز کنید.', undefined, 'OCC_CONFLICT');
  }
  const others = ((await priceTimelines(tx, [itemId])).get(priceListKey(row)) ?? []).filter(other => other.id !== row.id);
  return { item, row, others, title: formatStrategyDisplayTitle(row.title) };
}

export async function correctPriceStart(
  tx: DbExecutor,
  input: { itemId: number; priceId: number; effectiveFrom: string; reason?: string },
): Promise<PriceCorrection> {
  const { item, row, others, title } = await lockedRow(tx, input.itemId, input.priceId);
  const base = { itemCode: item.code, itemName: item.name, title, row };
  if (row.effectiveFrom === input.effectiveFrom) return { ...base, replacement: null, currentChanged: false };
  if (others.some(other => other.effectiveFrom === input.effectiveFrom)) {
    throw new ConflictError(
      `فهرست «${title}» برای ${formatPersianDate(input.effectiveFrom)} ردیف دیگری در تاریخچه دارد. اول آن را بردارید یا تاریخش را اصلاح کنید.`,
      undefined, 'PRICE_START_TAKEN',
    );
  }
  const today = await businessTodayIsoDate();
  await closePriceRows(tx, [row.id], 'corrected');
  const replacement = await insertPriceRow(tx, {
    itemId: row.itemId, title: row.title, price: row.price, currency: row.currency, isRemoval: row.isRemoval,
    effectiveFrom: input.effectiveFrom, reason: input.reason?.trim() || row.reason,
  });
  return {
    ...base, replacement,
    currentChanged: currentPriceText([...others, row], today) !== currentPriceText([...others, replacement], today),
  };
}

export async function withdrawPrice(tx: DbExecutor, input: { itemId: number; priceId: number }): Promise<PriceCorrection> {
  const { item, row, others, title } = await lockedRow(tx, input.itemId, input.priceId);
  const today = await businessTodayIsoDate();
  await closePriceRows(tx, [row.id], 'withdrawn');
  return {
    itemCode: item.code, itemName: item.name, title, row, replacement: null,
    currentChanged: currentPriceText([...others, row], today) !== currentPriceText(others, today),
  };
}

function currentPriceText(rows: readonly PriceRow[], today: string): string {
  const row = priceInForce(rows, today);
  return row ? `${row.price.toString()} ${row.currency || 'IRR'}` : '';
}
