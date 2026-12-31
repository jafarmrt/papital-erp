import { terminateEntityWorkflows } from '../system/entityWorkflowPort.js';
import { eq, and, desc, ilike, asc } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { items, itemPrices, warehouses, itemCodeCounters, documentItems, projectBomAllocations } from '../../db/schema.js';
import { isDataUrl, uploadBase64ToStorage } from '../../lib/storage.js';
import { normalizeStrategyTitle, getStrategyCanonicalKey } from '../../utils.js';
import { ItemPricingService } from './itemPricing.service.js';
import { businessTodayIsoDate, systemNowUtcIso } from '../../lib/businessClock.js';
import { formatPersianDateTime } from '../../utils/dateUtils.js';
import { ValidationError, NotFoundError, ConflictError, BadRequestError } from '../../errors/customErrors.js';
import { DocumentService } from '../document.service.js';
import { getDefaultWarehouseCode } from '../inventory/warehouseResolver.js';
import { checkOccVersion, nextVersion, OptimisticLockError } from '../../lib/occHelper.js';
import { advanceItemCodeCounter } from './itemCodeCounter.js';
import { assertItemCodeAvailable, assertItemNameAvailable, guardItemIdentity } from './itemIdentity.js';
import { assertCodeUnchangedByEdit } from './itemCodeChange.js';
import { assertNoOpeningStockOnEdit, assertOpeningStockAllowed } from './itemOpeningStockRule.js';
import { ItemWarehouseStockService } from '../inventory/itemWarehouseStock.service.js';
import { openProjectsProducingItem } from './itemProjectProducts.js';
import { startsWithLikePattern } from '../../lib/sqlLike.js';
import { money } from '../../lib/money.js';
import { ITEM_WAC_COLUMN, priceExportCells } from '../../lib/items/excelPriceColumns.js';
import { ITEM_EXPORT_STAMP_COLUMN, ITEM_EXPORT_TIME_COLUMN, ITEM_REORDER_POINT_COLUMN, warehouseStockColumn } from '../../lib/items/itemExcelColumns.js';
import { PRODUCT_CARD_COLUMNS } from '../../lib/media/productCard.js';
import type { ItemImportPermissions } from '../../lib/items/itemImportPermissions.js';
import { importItemsFromExcel, type ItemImportActor, type ItemImportOptions, type ItemImportResult } from './itemExcelImport.js';
import { EXCEL_WAC_TOLERANCE } from './itemImportPlan.js';
import { itemExportStamp, pricesByList, shownPrice } from './itemExportStamp.js';
import { AVERAGE_COST_KEPT_HINT, averageCostKept } from './itemAverageCost.js';
import { secondUnitProblem } from '../../lib/units/secondUnit.js';
import { itemUnitChange, unitChangeUnconfirmed } from './itemUnitUse.js';
import { newItemProductCard, productCardValues } from '../media/productCardWrite.js';
import { idempotentTransaction, idempotentTransactionOn } from '../../middleware/idempotency.js';

// V10-2.1: تایپ کلاینت اتصال DB برای تراکنش‌های داخلی
type DbLike = DbExecutor;

/** v11 phase 3.2 (S3): what depends on an item from a package above the items core, read in the delete's transaction */
export interface ItemDeleteDependents {
  /** codes of the finalized projects whose stored reservation names the item */
  reservingProjects(tx: DbExecutor, itemId: number): Promise<string[]>;
}

export interface NextItemCodeInput {
  type?: string;
  year?: string;
  prefix?: string;
  transfer?: string;
}

export interface NextItemCodeResult {
  type: 'product' | 'raw_material';
  code: string;
  serial: string;
  year?: string;
  catPrefix?: string;
  transfer?: string;
  prefix?: string;
}

/**
 * بدنه ایجاد/ویرایش کالا (خروجی itemCreateUpdateSchema مسیر کالا با passthrough)؛
 * کلیدهای پویای stock_<کد انبار> نیز در همین شیء می‌آیند.
 */
export interface ItemWriteBody {
  [key: string]: unknown;
  type?: string;
  name: string;
  code: string;
  unit: string;
  category?: string;
  image?: string;
  thumbnail?: string;
  reorder_point?: string | number;
  weighted_average_cost?: string | number;
  initial_cost?: string | number;
  current_stock?: string | number;
  stocks?: Record<string, unknown>;
  color?: string;
  weight?: string | number | null;
  material?: string;
  size?: string;
  /** v10.0.25 (N-05): the media library product card; a missing key keeps the stored value */
  collections?: unknown;
  design_year?: unknown;
  transfer_code?: unknown;
  product_description?: unknown;
  technical_notes?: unknown;
  /** v12 (request 7): the second unit and its ratio; a missing key keeps the stored value, an empty one clears it */
  second_unit?: string | null;
  second_unit_ratio?: string | number | null;
  /** v12: the user confirmed that only the name of the unit was wrong (`ITEM_UNIT_CHANGE_UNCONFIRMED`) */
  confirm_unit_change?: boolean;
  /** v9.0.171 (TD-654): نسخه کالایی که فرم ویرایش از آن ساخته شده است؛ ویرایش بی آن رد می‌شود */
  version?: number | string;
}

/** The opening stock an item body sends: its `stocks` map, its `stock_<warehouse>` fields or `current_stock` */
function sentOpeningStock(body: ItemWriteBody): number {
  const values = body.stocks && typeof body.stocks === 'object'
    ? Object.values(body.stocks)
    : Object.keys(body).filter(k => k.startsWith('stock_')).map(k => body[k]);
  const sum = values.reduce<number>((acc, v) => acc + Math.max(0, Number(v) || 0), 0);
  return sum > 0 ? sum : Math.max(0, Number(body.current_stock) || 0);
}

/** v12 (request 7): the second unit of the item after this save, checked beside its main unit */
function secondUnitColumns(body: ItemWriteBody, mainUnit: string, before: { secondUnit: string | null; secondUnitRatio: number | null } | null) {
  const unit = (body.second_unit === undefined ? before?.secondUnit : body.second_unit)?.trim() ?? '';
  const ratio = (body.second_unit_ratio === undefined ? before?.secondUnitRatio : body.second_unit_ratio) || null;
  const problem = secondUnitProblem(mainUnit, unit, ratio);
  if (problem) throw new ValidationError(problem, undefined, 'ITEM_SECOND_UNIT');
  return { secondUnit: unit || null, secondUnitRatio: unit ? Number(ratio) : null };
}

function cleanSegment(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/^-+|-+$/g, '');
}

export class ItemCatalogService {
  /**
   * V10-2.1: نرمال‌سازی segmentهای کد محصول و ساخت الگوی پایه + کلید شمارنده
   */
  private static resolveProductContext(input: NextItemCodeInput) {
    const year = cleanSegment(input.year);
    const catPrefix = cleanSegment(input.prefix);
    const transfer = cleanSegment(input.transfer);

    if (!/^\d{4}$/.test(year)) {
      throw new ValidationError('سال طراحی باید عددی چهاررقمی باشد.');
    }
    if (!catPrefix) {
      throw new ValidationError('حرف کد دسته‌بندی الزامی است.');
    }
    if (!transfer) {
      throw new ValidationError('کد ترنسفر الزامی است.');
    }

    return {
      base: `${year}-${catPrefix}-${transfer}-`,
      counterKey: `${year}|${catPrefix}|${transfer}`,
      year,
      catPrefix,
      transfer,
      pad: 2 as const
    };
  }

  /**
   * V10-2.1: نرمال‌سازی پیشوند ماده اولیه (حذف dash انتهایی — رفع دوخط‌تیره B-H--101)
   */
  private static resolveRawContext(input: NextItemCodeInput) {
    const prefix = cleanSegment(input.prefix);
    if (!prefix || !/^[A-Z][A-Z0-9]*(-[A-Z0-9]+)*$/.test(prefix)) {
      throw new ValidationError(`پیشوند کد ماده اولیه نامعتبر است: «${prefix}»`);
    }
    return { prefix, counterKey: prefix, pad: 3 as const };
  }

  /**
   * Cold-start scan: حداکثر شماره سری موجود روی کدهای فعلی (فقط یک‌بار برای seed اولیه شمارنده)
   */
  private static async getMaxExistingSerial(db: DbLike, type: 'product' | 'raw_material', ctx: { base?: string; prefix?: string }): Promise<number> {
    let maxNum = 0;
    if (type === 'product') {
      const rows = await db
        .select({ code: items.code })
        .from(items)
        .where(ilike(items.code, startsWithLikePattern(String(ctx.base))));
      for (const r of rows) {
        const tail = String(r.code).slice(String(ctx.base).length).replace(/[^0-9].*$/, '');
        const n = parseInt(tail, 10);
        if (!isNaN(n) && n > maxNum) maxNum = n;
      }
    } else {
      const rows = await db
        .select({ code: items.code })
        .from(items)
        .where(ilike(items.code, startsWithLikePattern(String(ctx.prefix))));
      for (const r of rows) {
        // هم سازگار با داده قدیمی دوخط‌تیره (B-H--101) و هم قالب جدید تک‌خط (B-H-101)
        let tail = String(r.code).slice(String(ctx.prefix!).length).replace(/^-+/, '');
        tail = tail.replace(/[^0-9].*$/, '');
        const n = parseInt(tail, 10);
        if (!isNaN(n) && n > maxNum) maxNum = n;
      }
    }
    return maxNum;
  }

  private static assembleCode(type: 'product' | 'raw_material', ctx: { pad: number; base?: string; prefix?: string }, serialNum: number): string {
    const serial = String(serialNum).padStart(ctx.pad, '0');
    if (type === 'product') {
      return `${ctx.base}${serial}`;
    }
    return `${ctx.prefix}-${serial}`;
  }

  static async peekNextItemCode(input: NextItemCodeInput): Promise<NextItemCodeResult> {
    const itemType = input.type === 'raw_material' ? 'raw_material' : 'product';

    if (itemType === 'product') {
      const ctx = ItemCatalogService.resolveProductContext(input);
      const [counter] = await orm
        .select()
        .from(itemCodeCounters)
        .where(and(
          eq(itemCodeCounters.scope, itemType),
          eq(itemCodeCounters.prefixKey, ctx.counterKey)
        ));
      let nextNum: number;
      if (counter) {
        nextNum = Number(counter.lastNumber) + 1;
      } else {
        const maxNum = await ItemCatalogService.getMaxExistingSerial(orm, itemType, { base: ctx.base });
        nextNum = maxNum + 1;
      }
      return {
        type: itemType,
        code: ItemCatalogService.assembleCode(itemType, ctx, nextNum),
        serial: String(nextNum).padStart(ctx.pad, '0'),
        year: ctx.year, catPrefix: ctx.catPrefix, transfer: ctx.transfer
      };
    }

    const rawCtx = ItemCatalogService.resolveRawContext(input);
    const [counter] = await orm
      .select()
      .from(itemCodeCounters)
      .where(and(
        eq(itemCodeCounters.scope, itemType),
        eq(itemCodeCounters.prefixKey, rawCtx.counterKey)
      ));
    let nextNumRaw: number;
    if (counter) {
      nextNumRaw = Number(counter.lastNumber) + 1;
    } else {
      const maxNum = await ItemCatalogService.getMaxExistingSerial(orm, itemType, { prefix: rawCtx.prefix });
      nextNumRaw = maxNum + 1;
    }
    return {
      type: itemType,
      code: ItemCatalogService.assembleCode(itemType, rawCtx, nextNumRaw),
      serial: String(nextNumRaw).padStart(rawCtx.pad, '0'),
      prefix: rawCtx.prefix
    };
  }

  /**
   * V10-2.1: تخصیص اتمیک شماره سری بعدی — الگوی قفل سطر شمارنده + UPSERT RETURNING
   * (مشابه DocumentService.getNextRef؛ ورودی‌ها فقط فیلدهای غیرتناقض‌آمیز، بدون raw SQL bind)
   */
  static async consumeNextItemCode(
    input: NextItemCodeInput,
    onReserved?: (result: NextItemCodeResult, tx: DbLike) => Promise<void>
  ): Promise<NextItemCodeResult> {
    const itemType = input.type === 'raw_material' ? 'raw_material' : 'product';

    // نرمال‌سازی بیرون از tx تا خطاهای validation قبل از باز کردن تراکنش پرتاب شوند
    // v10.0.35 (TD-979، OBS-R1-73): ردیف ممیزی فراخواننده (`onReserved`) در همان تراکنش شمارنده نوشته می‌شود
    if (itemType === 'product') {
      const ctx = ItemCatalogService.resolveProductContext(input);
      return idempotentTransaction(async (tx: DbLike) => {
        const nextNum = await ItemCatalogService.consumeCounterRow(tx, itemType, ctx.counterKey, () =>
          ItemCatalogService.getMaxExistingSerial(tx, itemType, { base: ctx.base })
        );
        const result: NextItemCodeResult = {
          type: itemType,
          code: ItemCatalogService.assembleCode(itemType, ctx, nextNum),
          serial: String(nextNum).padStart(ctx.pad, '0'),
          year: ctx.year, catPrefix: ctx.catPrefix, transfer: ctx.transfer
        };
        if (onReserved) await onReserved(result, tx);
        return result;
      });
    }

    const rawCtx = ItemCatalogService.resolveRawContext(input);
    return idempotentTransaction(async (tx: DbLike) => {
      const nextNumRaw = await ItemCatalogService.consumeCounterRow(tx, itemType, rawCtx.counterKey, () =>
        ItemCatalogService.getMaxExistingSerial(tx, itemType, { prefix: rawCtx.prefix })
      );
      const result: NextItemCodeResult = {
        type: itemType,
        code: ItemCatalogService.assembleCode(itemType, rawCtx, nextNumRaw),
        serial: String(nextNumRaw).padStart(rawCtx.pad, '0'),
        prefix: rawCtx.prefix
      };
      if (onReserved) await onReserved(result, tx);
      return result;
    });
  }

  private static async consumeCounterRow(
    tx: DbLike,
    scope: 'product' | 'raw_material',
    counterKey: string,
    coldStartScan: () => Promise<number>
  ): Promise<number> {
    // Lock only the specific counter row for (scope, prefixKey)
    const [counter] = await tx
      .select()
      .from(itemCodeCounters)
      .where(and(
        eq(itemCodeCounters.scope, scope),
        eq(itemCodeCounters.prefixKey, counterKey)
      ))
      .for('update');

    if (counter) {
      const nextNum = Number(counter.lastNumber) + 1;
      await tx
        .update(itemCodeCounters)
        .set({ lastNumber: nextNum })
        .where(and(
          eq(itemCodeCounters.scope, scope),
          eq(itemCodeCounters.prefixKey, counterKey)
        ));
      return nextNum;
    }

    // Cold-start atomic seeding: INSERT ... ON CONFLICT DO NOTHING eliminates the MAX()+1 race
    const scanMax = await coldStartScan();
    const seedNum = Math.max(scanMax + 1, 1);

    const inserted = await tx
      .insert(itemCodeCounters)
      .values({ scope, prefixKey: counterKey, lastNumber: seedNum })
      .onConflictDoNothing({
        target: [itemCodeCounters.scope, itemCodeCounters.prefixKey]
      })
      .returning({ lastNumber: itemCodeCounters.lastNumber });

    if (inserted.length > 0) {
      return Number(inserted[0].lastNumber);
    }

    // A concurrent transaction seeded the counter first — lock and increment atomically
    const [retryCounter] = await tx
      .select()
      .from(itemCodeCounters)
      .where(and(
        eq(itemCodeCounters.scope, scope),
        eq(itemCodeCounters.prefixKey, counterKey)
      ))
      .for('update');
    const nextNum = Number(retryCounter?.lastNumber || 0) + 1;
    await tx
      .update(itemCodeCounters)
      .set({ lastNumber: nextNum })
      .where(and(
        eq(itemCodeCounters.scope, scope),
        eq(itemCodeCounters.prefixKey, counterKey)
      ));
    return nextNum;
  }

  /**
   * Computes the next product code based on year, prefix, and transfer parameters.
   */
  static async getNextProductCode(year?: string, prefix?: string, transfer?: string): Promise<string> {
    // V10-2.1: delegate to atomic peek logic (no more ilike-scan MAX()+1)
    const result = await ItemCatalogService.peekNextItemCode({ type: 'product', year, prefix, transfer });
    return result.code;
  }

  /**
   * Generates formatted rows for Excel export including warehouse stocks and pricing strategy columns.
   */
  static async processUnifiedExport(typeFilter?: string) {
    const whs = await orm.select().from(warehouses).orderBy(asc(warehouses.id));
    const configuredStrategies = await ItemPricingService.getPricingStrategies();

    const conditions = [eq(items.isDeleted, 0)];
    if (typeFilter === 'product' || typeFilter === 'raw_material') {
      conditions.push(eq(items.type, typeFilter));
    }

    const fetchedItems = await orm.select().from(items).where(and(...conditions)).orderBy(desc(items.id));
    // v7.0.48 (TD-214): موجودی هر انبار از جدول نرمال
    const exportStockMap = await ItemWarehouseStockService.getStocksForItems(orm, fetchedItems.map(i => i.id));
    const allPrices = await orm.select().from(itemPrices).where(eq(itemPrices.isDeleted, 0)).orderBy(asc(itemPrices.id));

    const normalizedToRawMap = new Map<string, string>();

    configuredStrategies.forEach(s => {
      const cleanRaw = (s || '').trim();
      if (!cleanRaw) return;
      const norm = normalizeStrategyTitle(cleanRaw);
      if (norm && !normalizedToRawMap.has(norm)) {
        normalizedToRawMap.set(norm, cleanRaw);
      }
    });

    const normalizedStrategies = Array.from(normalizedToRawMap.keys());
    // v12 full review, package 5: every row says when it was taken and what it held then, for the import (`itemExportStamp`)
    const exportedAt = systemNowUtcIso();
    const exportedAtText = formatPersianDateTime(exportedAt);
    const pricesOfItem = Map.groupBy(allPrices, p => p.itemId);

    const exportRows = fetchedItems.map(it => {
      const prices = pricesOfItem.get(it.id) ?? [];
      const priceLists = pricesByList(prices);
      const row: Record<string, unknown> = {
        'کد کالا': it.code,
        'نام محصول': it.name,
        'نوع کالا': it.type === 'product' ? 'محصول نهایی' : 'ماده اولیه',
        'دسته‌بندی': it.category || '',
        'واحد': it.unit,
        'موجودی کل': Number(it.currentStock || 0),
      };

      const st = exportStockMap.get(it.id)?.byCode ?? {};
      for (const w of whs) {
        row[warehouseStockColumn(w, whs)] = Number(st[w.code] || 0);
      }

      row[ITEM_REORDER_POINT_COLUMN] = Number(it.reorderPoint || 0);
      row[ITEM_WAC_COLUMN] = Number(it.weightedAverageCost || 0);

      // v9.0.207 (O12): ارز هر فهرست در ستون خودش، نه یک «واحد ارز» برای کل ردیف
      // v12 full review, package 5: the cell shows the same price as the export mark, whichever spelling of the list holds it
      Object.assign(row, priceExportCells(normalizedStrategies, list => {
        const shown = shownPrice(priceLists.get(getStrategyCanonicalKey(list)) ?? []);
        return shown && { price: shown.price.toString(), currency: shown.currency };
      }));

      row['تصویر'] = it.image || '';
      row['رنگ'] = it.color || '';
      row['سایز'] = it.size || '';
      row['وزن'] = it.weight ? Number(it.weight) : '';
      row['جنس'] = it.material || '';
      // v10.0.25 (N-05): product card of the media library
      row[PRODUCT_CARD_COLUMNS.collections] = (it.collections ?? []).join('، ');
      row[PRODUCT_CARD_COLUMNS.designYear] = it.designYear ?? '';
      row[PRODUCT_CARD_COLUMNS.transferCode] = it.transferCode || '';
      row[PRODUCT_CARD_COLUMNS.productDescription] = it.productDescription || '';
      row[PRODUCT_CARD_COLUMNS.technicalNotes] = it.technicalNotes || '';
      row[ITEM_EXPORT_TIME_COLUMN] = exportedAtText;
      row[ITEM_EXPORT_STAMP_COLUMN] = itemExportStamp({
        item: it,
        total: Number(it.currentStock || 0),
        stock: whs.map(w => ({ code: w.code, column: warehouseStockColumn(w, whs), quantity: Number(st[w.code] || 0) })),
        prices,
      }, exportedAt);

      return row;
    });

    return {
      rows: exportRows,
      warehouses: whs,
      strategies: normalizedStrategies.map(s => `قیمت ${s}`)
    };
  }

  /**
   * ورود یکپارچه اکسل کالا؛ پیاده‌سازی در `itemExcelImport.ts` (v9.0.154، TD-648).
   */
  static async processUnifiedImport(
    rows: Array<Record<string, unknown>>,
    typeFilter: string | undefined,
    req: { user?: ItemImportActor },
    permissions: ItemImportPermissions,
    options: ItemImportOptions = {},
  ): Promise<ItemImportResult> {
    return importItemsFromExcel(rows, typeFilter, req.user ?? {}, permissions, options);
  }

  /**
   * Soft deletes an item after validating that it has no non-zero physical inventory, no active document references, no
   * open BOM allocation and no project reservation (`dependents`, read above the items core; `ItemsService.deleteItem`)
   */
  static async deleteItem(id: number, dependents: ItemDeleteDependents, outer: DbExecutor = orm): Promise<typeof items.$inferSelect> {
    // v9.0.40 (TD-447، ت۵): حذف کالا و بستن فرایند در جریان آن در یک تراکنش، زیر قفل ردیف کالا
    return idempotentTransactionOn(outer, async (executor) => {
      const itemId = Number(id);
      const [delItem] = await executor.select().from(items).where(eq(items.id, itemId)).for('no key update');
      if (!delItem || delItem.isDeleted === 1) {
        throw new NotFoundError('کالا یافت نشد.');
      }

      // V9-2.2: منع حذف کالای دارای موجودی — ارزش موجودی از ارزیابی انبار حذف می‌شود اما ردیف‌های کاردکس باقی می‌مانند
      const currentStockNum = Number(delItem.currentStock || 0);
      if (currentStockNum > 0) {
        throw new ConflictError(
          `حذف کالای «${delItem.name}» مجاز نیست زیرا دارای ${currentStockNum} ${delItem.unit || 'عدد'} موجودی در انبار است. ابتدا موجودی را از طریق سند انبارگردانی یا حواله به صفر برسانید.`
        );
      }

      // V9-2.2: منع حذف کالای دارای ارجاع در اسناد فعال (غیرحذف‌شده)
      const [activeDocRefsResult] = await executor
        .select({ id: documentItems.id })
        .from(documentItems)
        .where(and(eq(documentItems.itemId, itemId), eq(documentItems.isDeleted, 0)))
        .limit(1);

      if (activeDocRefsResult) {
        throw new ConflictError(
          `حذف کالای «${delItem.name}» مجاز نیست زیرا در ردیف‌های اسناد فعال (فاکتور/رسید/حواله) استفاده شده است. برای حفظ یکپارچگی تاریخچه اسناد، ابتدا باید اسناد مرتبط حذف شوند.`
        );
      }

      // v11 phase 3.2 (S3): an open BOM allocation took the item's stock to a project and its release brings it back, so the
      // item stays until each allocation is consumed or released; before, the release put stock and value on a deleted item
      const openAllocations = await executor
        .select({ projectCode: projectBomAllocations.projectCode })
        .from(projectBomAllocations)
        .where(and(eq(projectBomAllocations.itemId, itemId), eq(projectBomAllocations.status, 'allocated'), eq(projectBomAllocations.isDeleted, 0)));
      if (openAllocations.length > 0) {
        const projects = [...new Set(openAllocations.map(a => a.projectCode))];
        throw new ConflictError(
          `حذف کالای «${delItem.name}» مجاز نیست زیرا تخصیص باز به پروژه ${projects.join('، ')} دارد. ` +
          'ابتدا هر تخصیص این کالا را با «مصرف شد» یا «آزادسازی» ببندید.',
          { projects },
          'ITEM_HAS_OPEN_ALLOCATION',
        );
      }
      // v11 phase 3.2 (S3): a finalized project that reserves the item would lose its reservation without a word
      const reservingProjects = await dependents.reservingProjects(executor, itemId);
      if (reservingProjects.length > 0) {
        throw new ConflictError(
          `حذف کالای «${delItem.name}» مجاز نیست زیرا پروژه ${reservingProjects.join('، ')} آن را رزرو کرده است. ` +
          'ابتدا این کالا را از فهرست مواد آن پروژه بردارید و «تکمیل رزرو» را بزنید، یا در آن پروژه «لغو ثبت نهایی و آزاد کردن رزرو» را بزنید.',
          { projects: reservingProjects },
          'ITEM_HAS_PROJECT_RESERVATION',
        );
      }

      // v11 phase 6.1j (N1): an open project that plans the item as its product would have no item to receive
      const producingProjects = await openProjectsProducingItem(executor, itemId);
      if (producingProjects.length > 0) {
        throw new ConflictError(
          `حذف کالای «${delItem.name}» مجاز نیست زیرا محصول پروژه باز ${producingProjects.join('، ')} است و رسید تولید آن ثبت نمی‌شد. `
            + 'ابتدا کالا را از محصولات آن پروژه بردارید یا پروژه را تکمیل یا لغو کنید.',
          { projects: producingProjects },
          'ITEM_IS_OPEN_PROJECT_PRODUCT',
        );
      }

      await executor.update(items).set({ isDeleted: 1 }).where(eq(items.id, itemId));
      await terminateEntityWorkflows(executor, {
        entityType: 'item', entityId: itemId, actionKey: 'terminate', actionTitle: 'بستن فرایند با حذف کالا', comment: 'حذف کالا',
      });

      return delItem;
    });
  }

  /**
   * Creates a new item with initial inventory stocks in a domain-level atomic transaction (RULE 01 compliant)
   */
  static async createItem(
    body: ItemWriteBody,
    user?: { id?: number; username?: string; fullName?: string; full_name?: string },
    externalTx?: DbExecutor,
    /** v11 phase 6.1j (S8): the caller holds «ثبت ورود کالا (رسید)», which opening stock asks */
    options: { canEnterStock?: boolean } = {}
  ): Promise<{
    item: typeof items.$inferSelect;
    insertedId: number;
    stockValues: Record<string, number>;
    computedStock: number;
    imageUrl: string;
    thumbnailUrl: string;
  }> {
    const { type, name, code, unit, category, image, thumbnail, reorder_point, weighted_average_cost, color, weight, material, size } = body;

    const executeWork = async (tx: DbExecutor) => {
      // v9.0.170 (TD-653): کد و نام با کلید ایندکس‌های یکتای uq_items_code_active / uq_items_name_active
      await assertItemCodeAvailable(tx, code);
      await assertItemNameAvailable(tx, name);

      const whs = await tx.select({ code: warehouses.code }).from(warehouses).orderBy(asc(warehouses.id));
      let computedStock = 0;
      const stockValues: Record<string, number> = {};

      for (const wh of whs) {
        const bodyKey = `stock_${wh.code}`;
        const val = body[bodyKey] !== undefined ? Number(body[bodyKey]) : 0;
        // v7.0.45 (audit P2-1): موجودی اولیه از مسیر جدول موجودی انبارها ثبت می‌شود که مقدار منفی را نمی‌پذیرد
        if (!Number.isFinite(val) || val < 0) {
          throw new ValidationError(`موجودی اولیه انبار «${wh.code}» باید عددی صفر یا مثبت باشد.`);
        }
        stockValues[wh.code] = val;
        computedStock += val;
      }

      const currentStockBody = Number(body.current_stock || 0);
      if (computedStock === 0 && currentStockBody > 0 && whs.length > 0) {
        const defaultWh = (await getDefaultWarehouseCode(tx)) ?? whs[0].code;
        stockValues[defaultWh] = currentStockBody;
        computedStock = currentStockBody;
      }

      if (computedStock > 0) assertOpeningStockAllowed({ name, code }, money(weighted_average_cost || 0), options.canEnterStock === true);

      const imageUrl = isDataUrl(image) ? await uploadBase64ToStorage(image, 'image') : (image || '');
      const thumbnailUrl = isDataUrl(thumbnail) ? await uploadBase64ToStorage(thumbnail, 'thumbnail') : (thumbnail || '');

      const [inserted] = await guardItemIdentity(name, () => tx.insert(items).values({
        type: type || 'product',
        name,
        code,
        unit,
        category: category || '',
        image: imageUrl,
        thumbnail: thumbnailUrl,
        reorderPoint: Number(reorder_point || 0),
        weightedAverageCost: money(weighted_average_cost || 0),
        color: color || null,
        weight: weight ? Number(weight) : null,
        material: material || null,
        size: size || null,
        ...secondUnitColumns(body, unit, null),
        ...newItemProductCard(type || 'product', code, body),
        isDeleted: 0
      }).returning());
      await advanceItemCodeCounter(tx, inserted.type, inserted.code);

      // v7.0.45 (audit P2-1): موجودی اولیه از موتور مرکزی گردش انبار (کاردکس + جدول موجودی انبارها + کش)؛
      // پیش‌تر فقط JSONB و کاردکس نوشته می‌شد و جدول موجودی انبارها ردیفی نداشت.
      if (computedStock > 0) {
        const txDate = await businessTodayIsoDate();
        for (const whCode of Object.keys(stockValues)) {
          const qty = stockValues[whCode];
          if (qty > 0) {
            await DocumentService.applyStockMovement(tx, {
              itemId: inserted.id,
              inOut: 'in',
              quantity: qty,
              price: Number(weighted_average_cost) || 0,
              date: txDate,
              documentType: 'audit',
              documentRef: 'ثبت اولیه کالا',
              user: user?.username || 'سیستم',
              targetLoc: whCode,
              notes: 'موجودی اولیه هنگام تعریف کالا'
            });
          }
        }
      }
      const [createdItem] = await tx.select().from(items).where(eq(items.id, inserted.id));

      return {
        item: createdItem,
        insertedId: inserted.id,
        stockValues,
        computedStock,
        imageUrl,
        thumbnailUrl
      };
    };

    if (externalTx) {
      return await executeWork(externalTx);
    }
    return await idempotentTransaction(executeWork);
  }

  /**
   * Updates an item's details. v11 phase 6.1j (S8): it never enters opening stock or issues an opening voucher.
   */
  static async updateItem(
    itemId: number,
    body: ItemWriteBody,
    user?: { id?: number; username?: string; fullName?: string },
    externalTx?: DbExecutor
  ): Promise<{
    item: typeof items.$inferSelect;
    prevItem: typeof items.$inferSelect;
    updateData: Partial<typeof items.$inferInsert>;
    unitChangeConfirmed: boolean;
  }> {
    const { name, code, unit, category, image, thumbnail, reorder_point, weighted_average_cost, color, weight, material, size } = body;

    const executeWork = async (tx: DbExecutor) => {
      const [prevItem] = await tx.select().from(items).where(and(eq(items.id, itemId), eq(items.isDeleted, 0))).for('update');
      if (!prevItem) {
        throw new NotFoundError('کالای مورد نظر یافت نشد.');
      }
      // v9.0.171 (TD-654، تصمیم ت۷ الف): قفل خوش‌بینانه همیشه اجرا می‌شود (همان قرارداد طرف حساب، TD-403)؛ پیش‌تر نسخه
      // فقط افزایش می‌یافت و فرم کهنه یا درخواست بی نسخه تغییر کاربر دیگر را بی‌خطا پاک می‌کرد
      const expectedVersion = Number(body.version);
      if (!Number.isInteger(expectedVersion) || expectedVersion <= 0) {
        throw new BadRequestError('نسخه کالا ارسال نشده است؛ صفحه را بازخوانی کنید و دوباره ویرایش کنید.');
      }
      checkOccVersion(prevItem, { entityType: 'Item', entityId: itemId, expectedVersion });

      // v10.1.9 (D-15, TD-1264): the code changes only through POST /items/:id/change-code (422 ITEM_CODE_CHANGE_SEPARATE)
      assertCodeUnchangedByEdit(code, prevItem.code);
      if (name && name !== prevItem.name) await assertItemNameAvailable(tx, name, itemId);

      let imageUrl: string | undefined = undefined;
      let thumbnailUrl: string | undefined = undefined;

      if (image !== undefined) {
        if (isDataUrl(image)) {
          imageUrl = await uploadBase64ToStorage(image, 'image');
        } else {
          imageUrl = image || '';
        }
      }

      if (thumbnail !== undefined) {
        if (isDataUrl(thumbnail)) {
          thumbnailUrl = await uploadBase64ToStorage(thumbnail, 'thumbnail');
        } else {
          thumbnailUrl = thumbnail || '';
        }
      }

      // v7.0.45 (audit P2-1): موجودی فعلی از جدول موجودی انبارها (منبع حقیقت)
      const stockBefore = await ItemWarehouseStockService.getStockSnapshot(tx, itemId);
      // v11 phase 6.1j (S8, card t56-5): opening stock enters only when the item is defined. Before, an item without any
      // movement took it here with «ویرایش کالا» alone; an edit that still sends a positive stock is refused (422).
      if (stockBefore.total <= 0 && sentOpeningStock(body) > 0) assertNoOpeningStockOnEdit(prevItem);

      // v12 (04:M1): the numbers of a used item stay when its unit changes, so the user confirms what they will mean
      const unitChange = await itemUnitChange(tx, prevItem, unit, stockBefore.total);
      if (unitChange && body.confirm_unit_change !== true) throw unitChangeUnconfirmed(prevItem, unitChange);

      const requestedWac = weighted_average_cost !== undefined && weighted_average_cost !== ''
        ? money(weighted_average_cost)
        : (body.initial_cost !== undefined && body.initial_cost !== '' ? money(body.initial_cost) : money(prevItem.weightedAverageCost));
      // حوزه H (TD-305): WAC کالای دارای موجودی با ویرایش کالا عوض نمی‌شود (AGENTS.md §3، همان قاعده اکسل TD-264)؛
      // پیش‌تر فرم ویرایش ارزش موجودی را بی‌کاردکس و بی‌سند حسابداری بازنویسی می‌کرد. اختلاف کمتر از یک ریال «بی‌تغییر» است.
      const prevWac = money(prevItem.weightedAverageCost);
      const wacChanged = !requestedWac.subtract(prevWac).abs().lessThan(EXCEL_WAC_TOLERANCE);
      const costKept = await averageCostKept(tx, prevItem, stockBefore.total);
      if (costKept && wacChanged) {
        throw new ValidationError(
          `میانگین موزون بهای کالای «${prevItem.name}» که ${stockBefore.total > 0 ? `${stockBefore.total} موجودی` : 'گردش انبار'} دارد با ویرایش کالا تغییر نمی‌کند ` +
          `(فعلی ${prevWac.toString()}، درخواستی ${requestedWac.toString()}). ${AVERAGE_COST_KEPT_HINT}`
        );
      }
      const effectiveWac = costKept ? prevWac : requestedWac;

      // v9.0.171 (TD-654): فیلدی که در بدنه نیامده مقدار فعلی کالا را نگه می‌دارد؛ رشته خالی یعنی پاک کردن آن
      const keep = <T>(value: unknown, current: T, write: (v: unknown) => T): T => (value === undefined ? current : write(value));
      const updateData: Partial<typeof items.$inferInsert> = {
        name, unit,
        category: keep(category, prevItem.category, v => String(v || '')),
        reorderPoint: keep(reorder_point, prevItem.reorderPoint, v => Number(v || 0)),
        weightedAverageCost: effectiveWac,
        color: keep(color, prevItem.color, v => (v ? String(v) : null)),
        weight: keep(weight, prevItem.weight, v => (v ? Number(v) : null)),
        material: keep(material, prevItem.material, v => (v ? String(v) : null)),
        size: keep(size, prevItem.size, v => (v ? String(v) : null)),
        ...secondUnitColumns(body, unit || prevItem.unit, prevItem),
        ...productCardValues(body),
        version: nextVersion(prevItem.version)
      };

      if (imageUrl !== undefined) updateData.image = imageUrl;
      if (thumbnailUrl !== undefined) updateData.thumbnail = thumbnailUrl;

      const [updatedItem] = await guardItemIdentity(name ?? prevItem.name, () => tx.update(items).set(updateData)
        .where(and(eq(items.id, itemId), eq(items.version, prevItem.version))).returning());
      if (!updatedItem) throw new OptimisticLockError({ entityType: 'Item', entityId: itemId, expectedVersion });

      return { item: updatedItem, prevItem, updateData, unitChangeConfirmed: unitChange !== null };
    };

    if (externalTx) {
      return await executeWork(externalTx);
    }
    return await idempotentTransaction(executeWork);
  }
}

