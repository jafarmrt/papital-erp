import { eq } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { items } from '../../db/schema.js';
import type { HealthCheckTestResult } from '../../types.js';
import { priceCurrencyOf } from '../../lib/items/priceInput.js';
import { pricesInForce, priceTimelines } from './itemPriceTimeline.js';

/**
 * v9.0.175 (TD-660، B05-14): چند قیمت فعال برای یک فهرست قیمت یک کالا. نوشتن قیمت اکنون زیر قفل ردیف کالاست و تکرار
 * تازه نمی‌سازد؛ تکرارهای پیشین (ذخیره‌های هم‌زمان پیش از این نسخه) دست نمی‌خورند و فقط این‌جا فهرست می‌شوند.
 * خواندن قیمت همچنان آخرین ردیف را نشان می‌دهد و نخستین ذخیره بعدی آن فهرست همه ردیف‌های فعالش را کنار می‌گذارد.
 */
export interface DuplicateActivePriceGroup {
  itemId: number;
  itemCode: string;
  itemName: string;
  title: string;
  priceIds: number[];
}

/** the codes and names of the live items */
async function liveItemsById(executor: DbExecutor) {
  const rows = await executor.select({ id: items.id, code: items.code, name: items.name }).from(items).where(eq(items.isDeleted, 0));
  return new Map(rows.map(i => [i.id, i]));
}

/** v12 (request 25): prices of one list that start on the same day; prices of other days are the list's history, not duplicates */
export async function findDuplicateActivePrices(executor: DbExecutor = orm): Promise<DuplicateActivePriceGroup[]> {
  const liveItems = await liveItemsById(executor);
  const groups: DuplicateActivePriceGroup[] = [];
  for (const list of (await priceTimelines(executor)).values()) {
    const item = liveItems.get(list[0].itemId);
    if (!item) continue;
    for (const rows of Map.groupBy(list, row => row.effectiveFrom).values()) {
      if (rows.length < 2) continue;
      groups.push({ itemId: item.id, itemCode: item.code, itemName: item.name, title: rows[0].title.trim(), priceIds: rows.map(r => r.id) });
    }
  }
  return groups.sort((x, y) => x.itemId - y.itemId);
}

export function buildDuplicateActivePriceHealthTest(groups: DuplicateActivePriceGroup[]): HealthCheckTestResult {
  return {
    id: 'item_price_duplicate_active',
    category: 'inventory',
    title: 'چند قیمت با یک روز شروع برای یک فهرست قیمت کالا',
    description: 'هر فهرست قیمت هر کالا باید برای هر روز شروع یک قیمت داشته باشد',
    status: groups.length > 0 ? 'warning' : 'healthy',
    scoreImpact: -Math.min(5, groups.length),
    count: groups.length,
    message: groups.length > 0
      ? `${groups.length} فهرست قیمت کالا برای یک روز شروع بیش از یک قیمت دارد. فاکتور آخرین قیمت را پیشنهاد می‌کند و ذخیره بعدی قیمت همان روز ردیف‌های اضافی را کنار می‌گذارد؛ خودکار پاک نمی‌شوند.`
      : 'هر فهرست قیمت کالا برای هر روز شروع یک قیمت دارد.',
    items: groups.map(g => ({
      id: g.itemId,
      code: g.itemCode,
      title: `${g.itemName} — «${g.title}»`,
      subtitle: `${g.priceIds.length} قیمت فعال`,
      details: `شناسه ردیف‌ها: ${g.priceIds.join('، ')} (TD-660)`,
    })),
    metrics: { duplicateGroups: groups.length },
  };
}

/**
 * v9.0.176 (TD-657 بخش قیمت، تصمیم ت۹ الف): قیمت فعال با مبلغ صفر یا منفی، یا ارزی بیرون از فهرست AGENTS §6. نوشتن تازه
 * چنین قیمتی را نمی‌پذیرد؛ ردیف‌های پیشین دست نمی‌خورند و فقط این‌جا فهرست می‌شوند (کشوی قیمت فاکتور قیمتی با ارز
 * ناشناخته را با ارز سند جور نمی‌کند و نشان نمی‌دهد).
 */
export interface InvalidActivePriceRow {
  priceId: number;
  itemId: number;
  itemCode: string;
  itemName: string;
  title: string;
  price: string;
  currency: string;
  reason: 'amount' | 'currency';
}

export async function findInvalidActivePrices(executor: DbExecutor = orm): Promise<InvalidActivePriceRow[]> {
  const liveItems = await liveItemsById(executor);
  const rows = (await pricesInForce(executor)).sort((x, y) => x.itemId - y.itemId || x.id - y.id);
  const invalid: InvalidActivePriceRow[] = [];
  for (const r of rows) {
    const item = liveItems.get(r.itemId);
    if (!item) continue;
    const reason = !r.price.isPositive() ? 'amount' : (priceCurrencyOf(r.currency) === null ? 'currency' : null);
    if (!reason) continue;
    invalid.push({ priceId: r.id, itemId: r.itemId, itemCode: item.code, itemName: item.name, title: r.title.trim(), price: r.price.toString(), currency: String(r.currency ?? ''), reason });
  }
  return invalid;
}

export function buildInvalidActivePriceHealthTest(rows: InvalidActivePriceRow[]): HealthCheckTestResult {
  const amounts = rows.filter(r => r.reason === 'amount').length;
  return {
    id: 'item_price_invalid_amount_currency',
    category: 'inventory',
    title: 'قیمت کالا با مبلغ نامعتبر یا ارز ناشناخته',
    description: 'هر قیمت فعال کالا باید بزرگ‌تر از صفر و به یکی از ارزهای ریال، دلار، یورو، درهم یا پوند باشد',
    status: rows.length > 0 ? 'warning' : 'healthy',
    scoreImpact: -Math.min(5, rows.length),
    count: rows.length,
    message: rows.length > 0
      ? `${rows.length} قیمت فعال (${amounts} با مبلغ صفر یا منفی، ${rows.length - amounts} با ارز ناشناخته) هست. این قیمت‌ها خودکار تغییر نمی‌کنند؛ در صفحه قیمت‌گذاری اصلاح یا حذفشان کنید.`
      : 'همه قیمت‌های فعال کالا مبلغ مثبت و ارز پشتیبانی‌شده دارند.',
    items: rows.map(r => ({
      id: r.priceId,
      code: r.itemCode,
      title: `${r.itemName} — «${r.title}»`,
      subtitle: `${r.price} ${r.currency}`,
      details: r.reason === 'amount' ? 'مبلغ صفر یا منفی (TD-657)' : `ارز «${r.currency}» پشتیبانی نمی‌شود (TD-657)`,
    })),
    metrics: { invalidAmount: amounts, invalidCurrency: rows.length - amounts },
  };
}
