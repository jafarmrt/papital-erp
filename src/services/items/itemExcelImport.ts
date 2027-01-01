import { and, eq } from 'drizzle-orm';
import { orm, extendStatementTimeout, type DbExecutor } from '../../db/drizzle.js';
import { items } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { advanceItemCodeCounter } from './itemCodeCounter.js';
import { guardItemIdentity } from './itemIdentity.js';
import { datedPriceSnapshots, itemAuditSnapshot, logItemImportChange, logItemImportSummary } from './itemExcelAudit.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { ItemOpeningService } from '../inventory/itemOpening.service.js';
import { ItemWarehouseStockService } from '../inventory/itemWarehouseStock.service.js';
import { syncStockAdjustmentVoucher } from '../accounting/stockAdjustmentVoucher.js';
import { nextVersion } from '../../lib/occHelper.js';
import type { ItemImportPermissions } from '../../lib/items/itemImportPermissions.js';
import type { ItemImportPreview } from '../../lib/items/itemImportPreview.js';
import { EXCEL_DOCUMENT_REF, applyStockChange, saveRowPrices, type ItemRow, type Row } from './itemExcelRow.js';
import { planFingerprint, planItemFile, previewOfPlans, type ItemImportReads, type ItemInsert, type ItemRowPlan } from './itemImportPlan.js';
import { ItemStockReservationService } from './itemStockReservation.service.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import { maybeStartEntityWorkflow } from '../system/entityWorkflowPort.js';

export interface ItemImportActor {
  id?: number;
  username?: string;
  full_name?: string;
  ipAddress?: string;
}

export interface ItemImportRowError {
  row: number;
  name?: string;
  code?: string;
  message: string;
}

export interface ItemImportResult {
  success: true;
  createdCount: number;
  /** existing items the file changed; an item it left as it was is counted in `unchangedCount` */
  updatedCount: number;
  unchangedCount: number;
  pricesCount: number;
  errors: ItemImportRowError[];
}

export interface ItemImportOptions {
  /** the user's tick «موجودی کالاهای موجود هم با فایل عوض شود» */
  applyStock?: boolean;
  /** the fingerprint the preview showed for each row, in row order; a row that would now do something else is refused */
  previewed?: readonly string[];
  /** the number of each row in the sheet; without it the rows follow the header one by one */
  rowNumbers?: readonly number[];
}

/** What the plan reads outside the item package */
const READS: ItemImportReads = {
  // v7.0.45 (audit P2-1): موجودی فعلی از جدول موجودی انبارها، نه کش JSONB
  stocks: (tx, itemIds) => ItemWarehouseStockService.getStocksForItems(tx, itemIds),
  reservations: async (tx, itemIds) => (await ItemStockReservationService.getReservedStockDetails(tx, true, { itemIds })).itemSummaries,
};

const CHANGED_AFTER_PREVIEW = 'این کالا پس از پیش‌نمایش در سامانه عوض شد و این ردیف دیگر همان کاری را نمی‌کند که دیدید. ردیف ثبت نشد؛ فایل را دوباره بیاورید و پیش‌نمایش تازه را ببینید.';

interface ImportState {
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  pricesCount: number;
  errors: ItemImportRowError[];
  /** v8.0.3 (TD-262): ردیف‌های کاردکس اصلاح موجودی کالاهای موجود، برای یک سند «کسری و اضافات انبار» */
  adjustmentTransactionIds: number[];
  /** v9.0.206 (TD-663، ت۱۰ بند ۳): کالاهای تازه با موجودی اولیه، برای یک سند افتتاحیه کل فایل */
  openingItemIds: number[];
}

interface ImportContext {
  tx: DbExecutor;
  actor: ItemImportActor;
  state: ImportState;
  /** V3.0.6 (Business Clock): تاریخ تراکنش‌های کاردکس از ساعت توافقی سامانه */
  today: string;
}

/** Carries out the plan of one row, with its audit row */
async function applyRow(ctx: ImportContext, plan: ItemRowPlan): Promise<void> {
  const { tx, state } = ctx;
  if (plan.action === 'none') {
    state.unchangedCount++;
    return;
  }
  if (plan.action === 'refused') return;
  // v9.0.158 (TD-655): تصویر کالا پیش از تغییر، برای ردیف ممیزی همان کالا
  const before = plan.item ? await itemAuditSnapshot(tx, plan.item.id) : null;
  let itemId: number;
  if (plan.item) itemId = await updateExistingItem(ctx, plan, plan.item);
  else if (plan.create) itemId = await createNewItem(ctx, plan, plan.create);
  else return;
  state.pricesCount += await saveRowPrices(tx, itemId, plan.prices);
  const dated = datedPriceSnapshots(plan.prices);
  await logItemImportChange(tx, ctx.actor, itemId, plan.rowNum, before && { ...before, ...dated.before }, { ...await itemAuditSnapshot(tx, itemId), ...dated.after });
}

function movementOf(ctx: ImportContext, plan: ItemRowPlan, itemId: number) {
  return { itemId, price: plan.wac, date: ctx.today, user: ctx.actor.username || 'مدیر سیستم' };
}

async function updateExistingItem(ctx: ImportContext, plan: ItemRowPlan, item: ItemRow): Promise<number> {
  const { tx, state } = ctx;
  if (Object.keys(plan.fields).length > 0) {
    // v9.0.171 (TD-654): تغییر مشخصات از اکسل نسخه کالا را هم جلو می‌برد تا فرم بازِ کهنه آن را بازنویسی نکند
    const written = await guardItemIdentity(plan.fields.name ?? item.name, () => tx.update(items)
      .set({ ...plan.fields, version: nextVersion(item.version) })
      .where(and(eq(items.id, item.id), eq(items.version, item.version))).returning({ id: items.id }));
    if (written.length === 0) throw new ConflictError(`کالای «${item.name}» هنگام ورود فایل عوض شد؛ هیچ ردیفی ثبت نشد. دوباره بیازمایید.`);
  }
  const movement = movementOf(ctx, plan, item.id);
  for (const change of plan.stock) {
    state.adjustmentTransactionIds.push(await applyStockChange(tx, movement, change, {
      in: 'افزایش موجودی از اکسل',
      out: 'کاهش موجودی از اکسل (شمارش فیزیکی)',
    }));
  }
  state.updatedCount++;
  return item.id;
}

async function createNewItem(ctx: ImportContext, plan: ItemRowPlan, values: ItemInsert): Promise<number> {
  const { tx, state } = ctx;
  const [newItem] = await guardItemIdentity(values.name, () => tx.insert(items).values(values).returning());
  await advanceItemCodeCounter(tx, newItem.type, newItem.code);
  const movement = movementOf(ctx, plan, newItem.id);
  for (const change of plan.stock) {
    await applyStockChange(tx, movement, change, { in: 'موجودی اولیه از فایل اکسل', out: '' });
  }
  // v11 phase 7.2 (finding F3 of the v11 full test, card ت۶۲): a new item starts the «item» workflow as the item form does
  // (`POST /items`), in the same transaction; with an active definition its opening voucher waits for the final approval
  // and a rejection takes its opening stock back. Before, the import skipped the workflow and issued the voucher at once.
  const workflow = await maybeStartEntityWorkflow({
    entityType: 'item',
    entityId: String(newItem.id),
    userId: ctx.actor.id,
    userName: ctx.actor.full_name || ctx.actor.username,
    tx,
  });
  // v8.0.3 (TD-262): کالای تازه با موجودی سند افتتاحیه می‌گیرد (ردیف‌های افتتاحیه کاردکس / سرمایه اولیه). v9.0.206
  // (TD-663، ت۱۰ بند ۳): یک سند برای همه کالاهای تازه فایل، پس از آخرین ردیف
  if (plan.stock.length > 0 && !workflow) state.openingItemIds.push(newItem.id);
  state.createdCount++;
  return newItem.id;
}

/** v12 full review, package 5: what the file would do, computed with nothing written and nothing locked */
export async function previewItemsFromExcel(
  rows: Row[],
  typeFilter: string | undefined,
  perms: ItemImportPermissions,
  options: Pick<ItemImportOptions, 'applyStock' | 'rowNumbers'> = {},
): Promise<ItemImportPreview> {
  return previewOfPlans(await planItemFile(orm, rows, { typeFilter, perms, applyStock: options.applyStock === true, rowNumbers: options.rowNumbers, lock: false }, READS));
}

/**
 * ورود یکپارچه اکسل کالا: مشخصات، موجودی هر انبار و قیمت فهرست‌ها، همه در یک تراکنش.
 * v9.0.154 (TD-648): `perms` در route با `can()` ساخته می‌شود؛ هر بخش فقط با مجوز خودش ثبت می‌شود.
 * v12 full review, package 5: the file is planned under the item locks and the plan is carried out (`planItemFile`), so a row
 * writes exactly what the preview showed or nothing.
 */
export async function importItemsFromExcel(
  rows: Row[],
  typeFilter: string | undefined,
  actor: ItemImportActor,
  perms: ItemImportPermissions,
  options: ItemImportOptions = {},
): Promise<ItemImportResult> {
  const state: ImportState = {
    createdCount: 0, updatedCount: 0, unchangedCount: 0, pricesCount: 0, errors: [], adjustmentTransactionIds: [], openingItemIds: [],
  };

  await idempotentTransaction(async (tx) => {
    // v9.0.188 (TD-615): a large import may take longer than the 1-minute statement limit of a request
    await extendStatementTimeout(tx);
    const plans = await planItemFile(tx, rows, { typeFilter, perms, applyStock: options.applyStock === true, rowNumbers: options.rowNumbers, lock: true }, READS);
    const ctx: ImportContext = { tx, actor, state, today: await businessTodayIsoDate() };
    for (const [i, plan] of plans.entries()) {
      const push = (message: string) => state.errors.push({ row: plan.rowNum, name: plan.name, code: plan.code, message });
      const writes = plan.action === 'create' || plan.action === 'update';
      if (writes && options.previewed && options.previewed[i] !== planFingerprint(plan)) {
        push(CHANGED_AFTER_PREVIEW);
        continue;
      }
      plan.errors.forEach(push);
      await applyRow(ctx, plan);
    }
    const openingVoucher = await ItemOpeningService.issueImportOpeningVoucher(tx, state.openingItemIds, {
      userId: actor.id,
      username: actor.username || 'مدیر سیستم',
    });
    // v8.0.3 (TD-262، تصمیم مالک محصول درباره TD-255): اصلاح موجودی کالاهای موجود با بهای کاردکس به «کسری و اضافات
    // انبار»، در همان تراکنش؛ پیش‌تر موجودی عوض می‌شد و دفتر کل از آن خبر نداشت
    await syncStockAdjustmentVoucher({
      transactionIds: state.adjustmentTransactionIds,
      date: ctx.today,
      refNumber: EXCEL_DOCUMENT_REF,
      description: 'اصلاح موجودی کالا از درون‌ریزی اکسل',
      userId: actor.id,
      username: actor.username || 'مدیر سیستم',
    }, tx);
    await logItemImportSummary(tx, actor, {
      rows: rows.length,
      createdCount: state.createdCount,
      updatedCount: state.updatedCount,
      unchangedCount: state.unchangedCount,
      pricesCount: state.pricesCount,
      errorCount: state.errors.length,
      stockApplied: options.applyStock === true,
      stockAdjustmentMovements: state.adjustmentTransactionIds.length,
      openingVoucherId: openingVoucher?.id ?? null,
      openingItems: state.openingItemIds.length,
    });
  });

  return {
    success: true,
    createdCount: state.createdCount,
    updatedCount: state.updatedCount,
    unchangedCount: state.unchangedCount,
    pricesCount: state.pricesCount,
    errors: state.errors,
  };
}
