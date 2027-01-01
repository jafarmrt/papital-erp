import { eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { items } from '../../db/schema.js';
import { computeAuditDiff, logActivity } from '../../lib/auditLogger.js';
import { formatPersianDate } from '../../utils/dateUtils.js';
import type { RowPriceChange } from './itemExcelRow.js';
import { pricesInForce } from './itemPriceTimeline.js';
import { ItemWarehouseStockService } from '../inventory/itemWarehouseStock.service.js';

/**
 * v9.0.158 (TD-655): ممیزی ورود اکسل کالا. هر کالای ساخته یا تغییرکرده یک ردیف ممیزی با مقدار قبل و بعد مشخصات،
 * موجودی هر انبار و قیمت هر فهرست می‌گیرد و یک ردیف جمع‌بندی برای کل فایل نوشته می‌شود، همه درون تراکنش ورود
 * (AGENTS §19). پیش‌تر فقط دو ردیف با شمارش‌ها و `details: {}` بیرون از تراکنش نوشته می‌شد.
 */
export type ItemAuditSnapshot = Record<string, unknown>;

/** تصویر یک کالا برای ممیزی: مشخصات، `موجودی <کد انبار>` و `قیمت <عنوان>` (مبلغ و ارز) */
export async function itemAuditSnapshot(tx: DbExecutor, itemId: number): Promise<ItemAuditSnapshot> {
  const [it] = await tx.select().from(items).where(eq(items.id, itemId));
  const stock = await ItemWarehouseStockService.getStockSnapshot(tx, itemId);
  const prices = await pricesInForce(tx, [itemId]);
  const snap: ItemAuditSnapshot = {
    name: it.name,
    code: it.code,
    type: it.type,
    unit: it.unit,
    category: it.category,
    reorderPoint: it.reorderPoint,
    weightedAverageCost: it.weightedAverageCost?.toNumber() ?? 0,
    color: it.color,
    size: it.size,
    weight: it.weight,
    material: it.material,
    image: it.image,
    collections: it.collections,
    designYear: it.designYear,
    transferCode: it.transferCode,
    productDescription: it.productDescription,
    technicalNotes: it.technicalNotes,
  };
  for (const [code, qty] of Object.entries(stock.byCode)) {
    if (qty !== 0) snap[`موجودی ${code}`] = qty;
  }
  for (const p of prices) snap[`قیمت ${p.title}`] = `${p.price.toString()} ${p.currency || 'IRR'}`;
  return snap;
}

/** v12 (request 25): the prices of a row with a start day of its own, which today's prices of the snapshot do not show */
export function datedPriceSnapshots(prices: readonly RowPriceChange[]): { before: ItemAuditSnapshot; after: ItemAuditSnapshot } {
  const dated = prices.filter(p => p.dated);
  const label = (p: RowPriceChange) => `قیمت ${p.title} از ${formatPersianDate(p.effectiveFrom)}`;
  return {
    before: Object.fromEntries(dated.map(p => [label(p), p.before ? `${p.before.price.toString()} ${p.before.currency || 'IRR'}` : null])),
    after: Object.fromEntries(dated.map(p => [label(p), `${p.price.price} ${p.price.currency}`])),
  };
}

export interface ItemImportAuditActor {
  id?: number;
  username?: string;
  full_name?: string;
  ipAddress?: string;
}

function actorFields(actor: ItemImportAuditActor) {
  return {
    userId: actor.id,
    username: actor.username || 'سیستم',
    userFullName: actor.full_name || '',
    ipAddress: actor.ipAddress,
  };
}

/** ردیف ممیزی یک کالای اکسل؛ کالای موجود بی تغییر ردیفی نمی‌گیرد */
export async function logItemImportChange(
  tx: DbExecutor,
  actor: ItemImportAuditActor,
  itemId: number,
  rowNum: number,
  before: ItemAuditSnapshot | null,
  after: ItemAuditSnapshot,
): Promise<void> {
  if (before === null) {
    await logActivity({
      ...actorFields(actor),
      tx,
      action: 'CREATE',
      entity: 'کالا',
      entityId: itemId,
      description: `تعریف کالای «${after.name}» با کد «${after.code}» از ورود اکسل (ردیف ${rowNum})`,
      details: { after, source: 'excel_import', row: rowNum },
    });
    return;
  }
  const { diff, hasChanges } = computeAuditDiff(before, after);
  if (!hasChanges) return;
  await logActivity({
    ...actorFields(actor),
    tx,
    action: 'UPDATE',
    entity: 'کالا',
    entityId: itemId,
    description: `ویرایش کالای «${after.name}» (کد ${after.code}) از ورود اکسل (ردیف ${rowNum}): ${Object.keys(diff).join('، ')}`,
    details: { before, after, changes: diff, source: 'excel_import', row: rowNum },
  });
}

export interface ItemImportSummary {
  rows: number;
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  pricesCount: number;
  errorCount: number;
  /** v12 (package 5): whether the user let the file change the stock of existing items */
  stockApplied: boolean;
  stockAdjustmentMovements: number;
  /** v9.0.206 (TD-663): سند افتتاحیه کل فایل و تعداد کالاهای آن */
  openingVoucherId?: number | null;
  openingItems?: number;
}

/** ردیف جمع‌بندی ورود، درون همان تراکنش */
export async function logItemImportSummary(tx: DbExecutor, actor: ItemImportAuditActor, summary: ItemImportSummary): Promise<void> {
  await logActivity({
    ...actorFields(actor),
    tx,
    action: 'IMPORT',
    entity: 'ورود اطلاعات اکسل',
    description: `ورود جامع اطلاعات از اکسل (${summary.rows} ردیف): ${summary.createdCount} کالای جدید، ${summary.updatedCount} کالای به‌روزرسانی شده، ${summary.unchangedCount} کالای بی‌تغییر، ${summary.pricesCount} قیمت و ${summary.errorCount} خطا.`,
    details: { ...summary },
  });
}
