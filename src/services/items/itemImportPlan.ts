import { createHash } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { categories, items, warehouses } from '../../db/schema.js';
import { money, type Money } from '../../lib/money.js';
import { fin } from '../../lib/financialDecimal.js';
import { ITEM_EXPORT_TIME_COLUMN } from '../../lib/items/itemExcelColumns.js';
import { ITEM_WAC_COLUMN } from '../../lib/items/excelPriceColumns.js';
import { ITEM_IMPORT_DENIED_MESSAGES, ITEM_IMPORT_OPENING_DENIED_MESSAGE, type ItemImportPermissions } from '../../lib/items/itemImportPermissions.js';
import type { ItemImportAction, ItemImportChange, ItemImportPreview } from '../../lib/items/itemImportPreview.js';
import { nearestCategory } from '../../lib/items/nearestCategory.js';
import { reservedByWarehouse } from '../../lib/inventory/warehouseSellable.js';
import { formatPersianDateTime } from '../../utils/dateUtils.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';
import { withCodeCard } from '../media/productCardWrite.js';
import { categoryNameKey } from './itemCategoryIdentity.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { rowPriceStart } from '../../lib/items/priceTimeline.js';
import { ItemPricingService } from './itemPricing.service.js';
import { priceTimelines, type PriceRow } from './itemPriceTimeline.js';
import { FIELD_LABELS, fieldChange, priceChanges, stockChanges } from './itemImportChanges.js';
import { ImportItemIndex } from './itemImportIndex.js';
import { AVERAGE_COST_KEPT_HINT, averageCostKept } from './itemAverageCost.js';
import { secondUnitProblem } from '../../lib/units/secondUnit.js';
import { itemUnitChange, unitChangeFromExcelError } from './itemUnitUse.js';
import {
  ITEM_FIELD_KEYS, cellDecision, itemFieldText, readItemExportStamp, type ItemExportBase, type ItemFieldKey,
} from './itemExportStamp.js';
import {
  codeFormatError, itemTypeChangeError, newItemType, planRowPrices, planStockChanges, readRowFields, readRowPrices, readRowStock,
  stockWithoutCostError, type ItemRow, type Row, type RowFields, type RowPrice, type RowPriceChange, type RowStock,
  type StockChange, type Warehouse,
} from './itemExcelRow.js';

/**
 * v12 full review, package 5: what an item Excel file would do, row by row, without writing anything. The preview shows
 * this plan and the import carries out the same plan, so what the user reads («از … به …») is what gets written.
 */

/** v8.0.5 (TD-264): اختلاف کمتر از ۱ ریال میان WAC فایل اکسل و WAC فعلی «همان مقدار» شمرده می‌شود (WAC فعلی می‌ماند) */
export const EXCEL_WAC_TOLERANCE = 1;

export interface ItemImportPlanOptions {
  typeFilter: string | undefined;
  perms: ItemImportPermissions;
  /** the user's tick «موجودی کالاهای موجود هم با فایل عوض شود»; a new item's opening stock does not need it */
  applyStock: boolean;
  /** the import locks the items and prices it is about to change; a preview only reads */
  lock: boolean;
  /** the number of each row in the sheet, when the sheet has empty rows between them */
  rowNumbers?: readonly number[];
}

export interface ItemStock {
  byCode: Record<string, number>;
  total: number;
}

/** What the plan reads outside the item package, handed in by the import */
export interface ItemImportReads {
  stocks(tx: DbExecutor, itemIds: number[]): Promise<Map<number, ItemStock>>;
  reservations(tx: DbExecutor, itemIds: number[]): Promise<Array<{
    itemId?: number;
    totalReservedQty: number;
    reservations: Array<{ sourceRef?: string | null; sourceTitle: string; reservedQty: number; warehouseCode?: string | null }>;
  }>>;
}

export type ItemInsert = typeof items.$inferInsert;
type ItemFieldValues = Partial<Pick<ItemRow, ItemFieldKey>>;

export interface ItemRowPlan {
  rowNum: number;
  code: string;
  name: string;
  action: ItemImportAction;
  /** the existing item the row changes */
  item: ItemRow | null;
  /** changed columns of the existing item */
  fields: ItemFieldValues;
  /** the new item of the row */
  create: ItemInsert | null;
  /** the average cost its stock movements carry */
  wac: Money;
  stock: StockChange[];
  prices: RowPriceChange[];
  changes: ItemImportChange[];
  errors: string[];
  notes: string[];
  stockIgnored: boolean;
  stamped: boolean;
}

interface PlanContext {
  tx: DbExecutor;
  options: ItemImportPlanOptions;
  whs: Warehouse[];
  defaultWhCode: string;
  strategies: string[];
  index: ImportItemIndex;
  reads: ItemImportReads;
  stocks: Map<number, ItemStock>;
  prices: Map<number, PriceRow[]>;
  today: string;
  categoryNames: string[];
}

const quoted = (names: readonly string[]) => names.map(n => `«${n}»`).join('، ');

function rowCodeAndName(row: Row): { code: string; name: string } {
  return {
    code: String(row['کد کالا'] || row['کد'] || row['code'] || row['Code'] || '').trim(),
    name: String(row['نام محصول'] || row['نام کالا'] || row['نام'] || row['name'] || row['Name'] || '').trim(),
  };
}

function emptyPlan(rowNum: number, code: string, name: string): ItemRowPlan {
  return {
    rowNum, code, name, action: 'none', item: null, fields: {}, create: null, wac: money(0), stock: [], prices: [], changes: [],
    errors: [], notes: [], stockIgnored: false, stamped: false,
  };
}

/** Nothing of a refused row is written */
function refuse(plan: ItemRowPlan, message: string): ItemRowPlan {
  return { ...plan, action: 'refused', fields: {}, create: null, stock: [], prices: [], changes: [], errors: [...plan.errors, message] };
}

/** The stored spelling of a category, or the refusal of an unknown one (L2: such an item was missing from every filter) */
function knownCategory(ctx: PlanContext, name: string): { name: string } | { error: string } {
  const known = ctx.categoryNames.find(c => categoryNameKey(c) === categoryNameKey(name));
  if (known !== undefined) return { name: known };
  const near = nearestCategory(name, ctx.categoryNames);
  return {
    error: `دسته‌بندی «${name}» تعریف نشده است. ${near ? `شاید «${near}» را می‌خواستید؛ ` : ''}نام یکی از دسته‌بندی‌های موجود را بنویسید `
      + 'یا اول دسته را در صفحهٔ کالاها بسازید. ردیف ثبت نشد.',
  };
}

function staleRowMessage(base: ItemExportBase, row: Row, labels: readonly string[]): string {
  const taken = String(row[ITEM_EXPORT_TIME_COLUMN] ?? '').trim() || formatPersianDateTime(base.exportedAt);
  return `پس از گرفتن این فایل (${taken})، ${quoted(labels)} این کالا در سامانه هم عوض شده است و معلوم نیست کدام درست است. `
    + 'ردیف ثبت نشد؛ خروجی تازه بگیرید و تغییر را در آن بنویسید.';
}

/** The columns of an existing item that the file changes */
interface FieldPlan {
  values: ItemFieldValues;
  kept: string[];
  conflicts: string[];
}

function planFields(item: ItemRow, name: string, fields: RowFields, base: ItemExportBase | null): FieldPlan {
  // v9.0.155 (TD-650، ت۳ الف): ستونِ نبود یا سلول خالی یعنی «بی‌تغییر»؛ نوع از خود کالا، مگر ستون نوع صریح باشد
  const cells: Partial<Record<ItemFieldKey, unknown>> = {
    ...fields.card,
    name: name || undefined,
    type: fields.itemType,
    unit: fields.unit,
    category: fields.category,
    reorderPoint: fields.reorderPoint,
    weightedAverageCost: fileAverageCost(item, fields) ?? undefined,
    color: fields.color,
    size: fields.size,
    weight: fields.weight,
    material: fields.material,
    image: fields.image,
  };
  const plan: FieldPlan = { values: {}, kept: [], conflicts: [] };
  for (const key of ITEM_FIELD_KEYS) {
    if (cells[key] === undefined) continue;
    const decision = cellDecision(itemFieldText(key, cells[key]), itemFieldText(key, item[key]), base?.field(key) ?? null);
    if (decision === 'set') Object.assign(plan.values, { [key]: cells[key] });
    if (decision === 'kept') plan.kept.push(FIELD_LABELS[key]);
    if (decision === 'conflict') plan.conflicts.push(FIELD_LABELS[key]);
  }
  return plan;
}

/** The file's average cost when it says something else than the item's; an empty or zero cell says nothing */
function fileAverageCost(item: ItemRow, fields: RowFields): Money | null {
  if (!(fields.weightedAverageCost > 0)) return null;
  const file = money(fields.weightedAverageCost);
  return file.subtract(money(item.weightedAverageCost)).abs().lessThan(EXCEL_WAC_TOLERANCE) ? null : file;
}

interface RowInput {
  row: Row;
  code: string;
  name: string;
  fields: RowFields;
  stock: RowStock;
  rowPrices: Map<string, RowPrice>;
  /** the day the prices of the row start, '' for today */
  priceStart: string;
}

async function planExistingItem(ctx: PlanContext, start: ItemRowPlan, item: ItemRow, base: ItemExportBase | null, input: RowInput): Promise<ItemRowPlan> {
  const { tx, options: { perms, applyStock } } = ctx;
  const { name, fields, stock } = input;
  const plan: ItemRowPlan = { ...start, item, stamped: base !== null, wac: money(item.weightedAverageCost), errors: [...start.errors] };
  const existing = ctx.stocks.get(item.id) ?? { byCode: {}, total: 0 };
  const planned = planFields(item, name, fields, base);
  const averageCostEdited = planned.values.weightedAverageCost !== undefined || planned.conflicts.includes(FIELD_LABELS.weightedAverageCost);
  // v8.0.5 (TD-264، تصمیم مالک محصول — گزینه الف): WAC کالای دارای موجودی از اکسل عوض نمی‌شود؛ WAC فقط با گردش ورود تغییر
  // می‌کند. v12 (package 5): a cost the user left as exported does not count, so a receipt after the export refuses nothing
  if (averageCostEdited && await averageCostKept(tx, item, existing.total)) {
    return refuse(plan,
      `میانگین موزون بهای کالای «${item.name}» (${item.code}) که ${existing.total > 0 ? `${existing.total} موجودی` : 'گردش انبار'} دارد از اکسل تغییر نمی‌کند ` +
      `(فعلی ${money(item.weightedAverageCost).toString()}، فایل ${money(fields.weightedAverageCost).toString()}). ${AVERAGE_COST_KEPT_HINT} این ردیف ثبت نشد. ` +
      `ستون «${ITEM_WAC_COLUMN}» را خالی بگذارید یا همان مقدار فعلی را بنویسید.`);
  }
  if (planned.values.type !== undefined) {
    const typeError = await itemTypeChangeError(tx, item, fields.itemType, existing.total);
    if (typeError) return refuse(plan, typeError);
  }
  const unitChange = await itemUnitChange(tx, item, planned.values.unit, existing.total);
  if (unitChange) return refuse(plan, unitChangeFromExcelError(item, unitChange));
  if (planned.values.unit !== undefined && item.secondUnit) {
    const problem = secondUnitProblem(fields.unit ?? '', item.secondUnit, item.secondUnitRatio);
    if (problem) return refuse(plan, `واحد تازهٔ کالای «${item.name}» (${item.code}) با واحد دوم آن نمی‌خواند: ${problem}`);
  }
  if (planned.values.category) {
    const category = knownCategory(ctx, planned.values.category);
    if ('error' in category) return refuse(plan, category.error);
    planned.values.category = category.name;
    if (category.name === item.category) delete planned.values.category;
  }
  if (planned.values.name !== undefined) {
    const conflict = nameConflictMessage(ctx, name, item.id);
    if (conflict) return refuse(plan, conflict);
  }

  // the stock columns of an existing item count only with the user's tick; without it the row says that the file has another stock
  const stockPlan = stock.cellError && !applyStock ? { error: stock.cellError } : planStockChanges(stock, existing, ctx.whs, ctx.defaultWhCode, base);
  const pricePlan = planRowPrices(ctx.prices.get(item.id) ?? [], input.rowPrices, base, { today: ctx.today, start: input.priceStart });
  const conflicts = [...planned.conflicts, ...(applyStock && 'conflicts' in stockPlan ? stockPlan.conflicts : []), ...pricePlan.conflicts];
  if (base && conflicts.length > 0) return refuse(plan, staleRowMessage(base, input.row, conflicts));
  if (applyStock && 'error' in stockPlan) return refuse(plan, stockPlan.error);
  plan.stockIgnored = !applyStock && ('error' in stockPlan || stockPlan.changes.length > 0 || stockPlan.conflicts.length > 0);

  if (Object.keys(planned.values).length > 0 && !perms.editItems) {
    plan.errors.push(ITEM_IMPORT_DENIED_MESSAGES.editItems);
  } else {
    plan.fields = planned.values;
    if (planned.values.weightedAverageCost) plan.wac = money(planned.values.weightedAverageCost);
  }
  const stockToSave = applyStock && 'changes' in stockPlan ? stockPlan.changes : [];
  if (stockToSave.length > 0 && !perms.countStock) {
    plan.errors.push(ITEM_IMPORT_DENIED_MESSAGES.countStock);
  } else {
    const noCost = stockWithoutCostError(item, stockToSave, plan.wac);
    if (noCost) return refuse(plan, noCost);
    plan.stock = stockToSave;
  }
  if (pricePlan.changes.length > 0 && !perms.editPrices) plan.errors.push(ITEM_IMPORT_DENIED_MESSAGES.editPrices);
  else plan.prices = pricePlan.changes;

  const kept = [...planned.kept, ...(applyStock && 'kept' in stockPlan ? stockPlan.kept : []), ...pricePlan.kept];
  if (kept.length > 0) plan.notes.push(`پس از گرفتن این فایل در سامانه عوض شده و دست نمی‌خورد: ${kept.join('، ')}.`);
  plan.notes.push(...pricePlan.notes);
  plan.changes = [
    ...ITEM_FIELD_KEYS.filter(k => plan.fields[k] !== undefined).map(k => fieldChange(k, item[k], plan.fields[k], false)),
    ...stockChanges(ctx.whs, plan.stock, existing.byCode, false),
    ...priceChanges(plan.prices),
  ];
  if (plan.changes.length > 0) plan.action = 'update';
  else if (plan.errors.length > 0) plan.action = 'refused';
  if (Object.keys(plan.fields).length > 0) ctx.index.remember({ ...item, ...plan.fields });
  return plan;
}

function nameConflictMessage(ctx: PlanContext, name: string, itemId?: number): string | null {
  // v9.0.170 (TD-653): همان کلید ایندکس یکتای نام (lower(btrim(name)))
  const conflict = ctx.index.nameConflict(name, itemId);
  return conflict ? `خطای نام تکراری: محصولی با نام «${name}» قبلاً با کد «${conflict.code}» در سامانه ثبت شده است؛ این ردیف ثبت نشد.` : null;
}

function planNewItem(ctx: PlanContext, start: ItemRowPlan, base: ItemExportBase | null, input: RowInput): ItemRowPlan {
  const { perms, typeFilter } = ctx.options;
  const { code, name, fields, stock } = input;
  const plan: ItemRowPlan = { ...start, errors: [...start.errors] };
  // the row still has the code it was exported with, and no live item has or had that code; a new item has a code of its own
  if (base?.hasCode(code)) {
    return refuse(plan, `کالای «${code}» پس از گرفتن این فایل حذف شده است و از فایل دوباره ساخته نمی‌شود. ردیف ثبت نشد؛ ردیف را از فایل بردارید.`);
  }
  const type = newItemType(fields, typeFilter);
  const formatError = codeFormatError(code, type, fields.category ?? '');
  if (formatError) return refuse(plan, formatError);
  // v9.0.170 (TD-653): نام کالا یکتاست، پس کالای تازه بی نام «کالای بدون نام» دوم نمی‌سازد
  if (!name) return refuse(plan, 'نام کالای تازه خالی است؛ این ردیف ثبت نشد.');
  const conflict = nameConflictMessage(ctx, name);
  if (conflict) return refuse(plan, conflict);
  if (!perms.createItems) return refuse(plan, ITEM_IMPORT_DENIED_MESSAGES.createItems);
  const category = fields.category ? knownCategory(ctx, fields.category) : { name: '' };
  if ('error' in category) return refuse(plan, category.error);
  if (stock.cellError) return refuse(plan, stock.cellError);
  const opening = planStockChanges(stock, { byCode: {}, total: 0 }, ctx.whs, ctx.defaultWhCode);
  if ('error' in opening) return refuse(plan, opening.error);
  if (opening.changes.length > 0 && !perms.stockIn) return refuse(plan, ITEM_IMPORT_OPENING_DENIED_MESSAGE);
  plan.wac = money(fields.weightedAverageCost);
  const noCost = stockWithoutCostError({ name, code }, opening.changes, plan.wac);
  if (noCost) return refuse(plan, noCost);

  plan.create = {
    ...withCodeCard(type, code, fields.card),
    name,
    code,
    type,
    unit: fields.unit || 'عدد',
    category: category.name,
    reorderPoint: fields.reorderPoint ?? 0,
    weightedAverageCost: plan.wac,
    color: fields.color || null,
    size: fields.size || null,
    weight: fields.weight ?? null,
    material: fields.material || null,
    image: fields.image || '',
    currentStock: 0,
    isDeleted: 0,
  };
  plan.action = 'create';
  plan.stock = opening.changes;
  const pricePlan = planRowPrices([], input.rowPrices, null, { today: ctx.today, start: input.priceStart });
  const prices = pricePlan.changes;
  plan.notes.push(...pricePlan.notes);
  if (prices.length > 0 && !perms.editPrices) plan.errors.push(ITEM_IMPORT_DENIED_MESSAGES.editPrices);
  else plan.prices = prices;
  const created = plan.create as Partial<Record<ItemFieldKey, unknown>>;
  const filled = (key: ItemFieldKey) => !['', '0'].includes(itemFieldText(key, created[key]));
  plan.changes = [
    ...ITEM_FIELD_KEYS.filter(filled).map(k => fieldChange(k, null, created[k], true)),
    ...stockChanges(ctx.whs, plan.stock, {}, true),
    ...priceChanges(plan.prices),
  ];
  // a later row of the file sees this name; the row number stands in for the id the item does not have yet
  ctx.index.remember({ ...plan.create, id: -plan.rowNum } as ItemRow);
  return plan;
}

async function planRow(ctx: PlanContext, row: Row, rowNum: number, sameItemRows: readonly number[]): Promise<ItemRowPlan> {
  const { code, name } = rowCodeAndName(row);
  const plan = emptyPlan(rowNum, code, name);
  if (!code && !name) return refuse(plan, 'نام یا کد کالا در این ردیف نامشخص است.');
  if (!code) return refuse(plan, 'کد کالا نامعتبر است (خالی مانده است).');
  // v9.0.156 (TD-651، تصمیم ت۳ و ت۵ الف): کالا فقط با کد پیدا می‌شود و کد هرگز از اکسل عوض نمی‌شود؛ پیش‌تر ردیفی با کد تازه
  // و نام کالای موجود آن کالا را با نام پیدا می‌کرد و کدش (SKU ووکامرس) را بی‌صدا عوض می‌کرد
  const found = ctx.index.findByCode(code);
  if (found.ambiguous.length > 0) {
    return refuse(plan, `کد «${code}» با چند کالا (${found.ambiguous.join('، ')}) فقط در بزرگی و کوچکی حروف فرق دارد؛ کد دقیق را بنویسید.`);
  }
  if (sameItemRows.length > 1) {
    const rows = sameItemRows.map(n => formatPersianNumber(n, 0)).join(' و ');
    return refuse(plan, `کالای «${code}» در ردیف‌های ${rows} فایل آمده است؛ هر کالا یک ردیف دارد. هیچ‌کدام ثبت نشد؛ یکی را نگه دارید.`);
  }
  const base = readItemExportStamp(row);
  if (base === 'broken' || (base && found.item && base.itemId !== found.item.id)) {
    return refuse(plan, base === 'broken'
      ? 'ستون «نشان خروجی» این ردیف دست خورده است و خوانده نمی‌شود. ردیف ثبت نشد؛ خروجی تازه بگیرید.'
      : 'ستون «نشان خروجی» این ردیف از کالای دیگری است. ردیف ثبت نشد؛ خانهٔ «نشان خروجی» را در این ردیف خالی کنید یا خروجی تازه بگیرید.');
  }
  const fields = readRowFields(row, found.item ? base : null);
  const stock = readRowStock(row, ctx.whs, base);
  const cellError = fields.cellError ?? (ctx.options.applyStock ? stock.cellError : undefined);
  if (cellError) return refuse(plan, cellError);
  // v9.0.176 (TD-657): قیمت نامعتبر یا ارز ناشناخته کل ردیف را پیش از هر نوشتن رد می‌کند
  const priceErrors: string[] = [];
  const rowPrices = readRowPrices(row, ctx.strategies, message => priceErrors.push(message), found.item ? base : null);
  plan.errors.push(...priceErrors);
  if (!rowPrices) return { ...plan, action: 'refused' };
  const input: RowInput = { row, code, name, fields, stock, rowPrices, priceStart: rowPriceStart(row) ?? '' };
  return found.item ? planExistingItem(ctx, plan, found.item, base, input) : planNewItem(ctx, plan, base, input);
}

async function readPrices(tx: DbExecutor, itemIds: number[], lock: boolean): Promise<Map<number, PriceRow[]>> {
  const byItem = new Map<number, PriceRow[]>();
  if (itemIds.length === 0) return byItem;
  for (const list of (await priceTimelines(tx, itemIds, { lock })).values()) byItem.set(list[0].itemId, [...(byItem.get(list[0].itemId) ?? []), ...list]);
  return byItem;
}

/** The rows of each item of the file: an existing item by its id, a new one by its code */
function rowsByItem(rows: readonly Row[], index: ImportItemIndex, rowNumber: (i: number) => number): Array<number[]> {
  const byItem = new Map<string, number[]>();
  const keys = rows.map((row, i) => {
    const { code } = rowCodeAndName(row);
    const item = code ? index.findByCode(code).item : null;
    const key = item ? `id:${item.id}` : code ? `code:${code.toUpperCase()}` : `row:${i}`;
    byItem.set(key, [...(byItem.get(key) ?? []), rowNumber(i)]);
    return key;
  });
  return keys.map(key => byItem.get(key) ?? []);
}

/**
 * M3: a decrease below what is reserved is still a count, but the user reads whose reservation it breaks. A sales proforma
 * takes from its own warehouse (AGENTS.md §4.6), so a lowered warehouse is judged alone when the total still covers them all.
 */
async function noteBrokenReservations(ctx: PlanContext, plans: readonly ItemRowPlan[]): Promise<void> {
  const stockAfter = (before: number | undefined, changes: readonly StockChange[]) => changes.reduce((sum, s) => sum.add(s.diff), fin(before ?? 0)).round(4);
  const n = (quantity: number) => formatPersianNumber(quantity, 4);
  const lowered = plans.filter(p => p.item && p.stock.some(s => s.diff < 0));
  if (lowered.length === 0) return;
  const summaries = await ctx.reads.reservations(ctx.tx, lowered.map(p => p.item!.id));
  const reserved = new Map(summaries.map(s => [Number(s.itemId), s]));
  for (const plan of lowered) {
    const summary = reserved.get(plan.item!.id);
    if (!summary) continue;
    const holders = (list: typeof summary.reservations) => list.map(r => `«${r.sourceRef || r.sourceTitle}» (${n(r.reservedQty)})`).join('، ');
    const stock = ctx.stocks.get(plan.item!.id);
    if (stockAfter(stock?.total, plan.stock).lessThan(fin(summary.totalReservedQty).round(4))) {
      plan.notes.push(`موجودی از مقدار رزروشده (${n(summary.totalReservedQty)}) کمتر می‌شود و این رزروها می‌شکند: ${holders(summary.reservations)}.`);
      continue;
    }
    const byWarehouse = reservedByWarehouse(summary.reservations);
    for (const change of plan.stock.filter(s => s.diff < 0)) {
      const { whCode } = change;
      const held = byWarehouse[whCode] ?? 0;
      if (!stockAfter(stock?.byCode[whCode], [change]).lessThan(fin(held).round(4))) continue;
      const name = ctx.whs.find(w => w.code === whCode)?.name ?? whCode;
      plan.notes.push(`موجودی انبار «${name}» از مقدار رزروشدهٔ همان انبار (${n(held)}) کمتر می‌شود و این رزروها می‌شکند: ${holders(summary.reservations.filter(r => r.warehouseCode === whCode))}.`);
    }
  }
}

export async function planItemFile(tx: DbExecutor, rows: Row[], options: ItemImportPlanOptions, reads: ItemImportReads): Promise<ItemRowPlan[]> {
  const whs = await tx.select().from(warehouses).orderBy(asc(warehouses.id));
  const keys = rows.map(rowCodeAndName);
  // before the items, as a category rename locks them: no category is renamed between this reading and the writing of the rows
  const readCategories = tx.select({ name: categories.name }).from(categories).where(eq(categories.isDeleted, 0)).orderBy(asc(categories.id));
  const categoryNames = (await (options.lock ? readCategories.for('share') : readCategories)).map(c => c.name);
  const index = await ImportItemIndex.load(tx, keys.map(k => k.code), keys.map(k => k.name), { lock: options.lock });
  const rowNumber = (i: number) => options.rowNumbers?.[i] ?? i + 2;
  const sameItem = rowsByItem(rows, index, rowNumber);
  const itemIds = index.itemIds();
  const ctx: PlanContext = {
    tx,
    options,
    whs,
    // v7.0.36 (P2-3): انبار پیش‌فرض قطعی (انبار فعال با کمترین شناسه)، همان قاعده `getDefaultWarehouseCode`
    defaultWhCode: (whs.find(w => w.isActive === 1) ?? whs[0])?.code ?? 'main',
    strategies: await ItemPricingService.getPricingStrategies(),
    index,
    reads,
    stocks: await reads.stocks(tx, itemIds),
    prices: await readPrices(tx, itemIds, options.lock),
    today: await businessTodayIsoDate(),
    categoryNames,
  };
  const plans: ItemRowPlan[] = [];
  for (let i = 0; i < rows.length; i++) plans.push(await planRow(ctx, rows[i], rowNumber(i), sameItem[i]));
  await noteBrokenReservations(ctx, plans);
  return plans;
}

/** Everything a row would write, as one short text */
export function planFingerprint(plan: ItemRowPlan): string {
  return createHash('sha256').update(JSON.stringify([plan.action, plan.item?.id ?? null, plan.changes])).digest('hex').slice(0, 16);
}

export function previewOfPlans(plans: readonly ItemRowPlan[]): ItemImportPreview {
  return {
    rows: plans.map(p => ({
      row: p.rowNum, code: p.code, name: p.name, action: p.action, changes: p.changes, errors: p.errors, notes: p.notes,
      stockIgnored: p.stockIgnored, fingerprint: planFingerprint(p),
    })),
    unstampedRows: plans.filter(p => p.item && !p.stamped).length,
  };
}
