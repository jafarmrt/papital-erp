import type { DbExecutor } from '../../db/drizzle.js';
import { items, warehouses } from '../../db/schema.js';
import { normalizeStrategyTitle, getStrategyCanonicalKey } from '../../utils.js';
import { DocumentService } from '../document.service.js';
import { fin } from '../../lib/financialDecimal.js';
import { money, type Money } from '../../lib/money.js';
import { ITEM_WAC_COLUMN, WAC_COLUMNS, extractRowPriceColumns, unknownPriceColumnMessage } from '../../lib/items/excelPriceColumns.js';
import { REORDER_POINT_COLUMNS, TOTAL_STOCK_COLUMNS, warehouseStockColumns, warehouseStockLabel } from '../../lib/items/itemExcelColumns.js';
import { DECIMAL_INPUT_MAX_WHOLE_DIGITS, DECIMAL_PATTERN, decimalTextScaleIssue } from '../../lib/numericInput.js';
import { parsePriceAmount, priceAmountFits, priceCurrencyOf } from '../../lib/items/priceInput.js';
import { ITEM_EXCEL_TYPE_LABELS, newItemTypeOf, parseItemTypeCell, parseNumberCell, stockColumnsOf } from '../../lib/items/itemExcelCells.js';
import { PRODUCT_CARD_COLUMNS } from '../../lib/media/productCard.js';
import { productCardValues, type ProductCardValues } from '../media/productCardWrite.js';
import { errorMessageOf } from '../../utils.js';
import { itemHasMovements } from './itemUnitUse.js';
import { PRICE_START_COLUMN, PRICE_START_MESSAGE, entryInForce, priceInForce, rowPriceStart, rowPriceStartText } from '../../lib/items/priceTimeline.js';
import { planPriceEntry, writePriceEntry, type PriceEntryPlan, type PriceRow } from './itemPriceTimeline.js';
import {
  cellDecision, itemFieldText, priceText, pricesByList, quantityText, shownPriceText, type CellDecision, type ItemExportBase, type ItemFieldKey,
} from './itemExportStamp.js';
export { codeFormatError } from '../../lib/items/itemCodeFormat.js';

/**
 * v9.0.154 (TD-648): خواندن یک ردیف اکسل کالا و گام‌های موجودی و قیمت آن؛ گردش ردیف در `itemExcelImport.ts` است.
 */

export const EXCEL_DOCUMENT_REF = 'درون‌ریزی اکسل';

export type Row = Record<string, unknown>;
export type ItemRow = typeof items.$inferSelect;
export type Warehouse = typeof warehouses.$inferSelect;

/**
 * v9.0.155 (TD-650، تصمیم ت۳ الف): مشخصات یک ردیف؛ ستونِ نبود یا سلول خالی `undefined` است و برای کالای موجود یعنی
 * «بی‌تغییر». پیش‌تر نبود ستون واحد «عدد»، نقطه سفارش ۰ و نوع «محصول» می‌شد و فایل ناقص مشخصات کالا را بازنویسی می‌کرد.
 */
export interface RowFields {
  /** نوع فقط از ستون نوع؛ نوع کالای موجود بی این ستون همان نوع خودش است */
  itemType?: 'product' | 'raw_material';
  category?: string;
  unit?: string;
  reorderPoint?: number;
  weightedAverageCost: number;
  image?: string;
  color?: string;
  size?: string;
  weight?: number;
  material?: string;
  /** v10.0.25 (N-05): product card cells; a blank cell is missing here and keeps the stored value */
  card: ProductCardValues;
  /** v10.0.1 (TD-1010) / v10.0.2 (TD-1011): خطای نخستین سلول نادرست ردیف؛ آن‌گاه هیچ بخشی از ردیف ثبت نمی‌شود */
  cellError?: string;
}

export function isBlankCell(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/** نخستین سلول پرِ این سرستون‌ها */
function cell(row: Row, headers: string[]): unknown {
  for (const h of headers) {
    if (!isBlankCell(row[h])) return row[h];
  }
  return undefined;
}

function textCell(row: Row, headers: string[]): string | undefined {
  const v = cell(row, headers);
  return v === undefined ? undefined : String(v).trim();
}

/**
 * عدد سلول؛ سلول خالی `undefined` (بی‌تغییر). v10.0.2 (TD-1011): ارقام فارسی و جداکننده هزارگان خوانده می‌شوند و متنی
 * که عدد نیست در `errors` می‌رود (خطای ردیف)؛ پیش‌تر بی‌صدا `undefined` می‌شد.
 */
function numberCell(row: Row, headers: readonly string[], errors: string[], options?: { nonNegative: boolean }): number | undefined {
  const parsed = parseNumberCell(row, headers, options);
  if (parsed.error) errors.push(parsed.error);
  return parsed.value;
}

/** v10.0.25 (N-05): the product card cells of a row, read with the item form's rules; an invalid cell is a row error */
function readRowProductCard(row: Row, errors: string[]): ProductCardValues {
  const C = PRODUCT_CARD_COLUMNS;
  const input = {
    collections: cell(row, [C.collections, 'collections']),
    design_year: cell(row, [C.designYear, 'design_year']),
    transfer_code: textCell(row, [C.transferCode, 'transfer_code']),
    product_description: textCell(row, [C.productDescription, 'product_description']),
    technical_notes: textCell(row, [C.technicalNotes, 'technical_notes']),
  };
  try {
    return productCardValues(input);
  } catch (err) {
    errors.push(errorMessageOf(err));
    return {};
  }
}

/** v12 full review, package 5: a negative number of an older record refuses nothing while the user leaves it as exported */
function heldAsExported(row: Row, headers: readonly string[], key: ItemFieldKey, base: ItemExportBase | null): boolean {
  const { value } = parseNumberCell(row, headers);
  return value !== undefined && base !== null && cellDecision(itemFieldText(key, value), '', base.field(key)) === 'kept';
}

export function readRowFields(row: Row, base: ItemExportBase | null = null): RowFields {
  // v10.0.1 (TD-1010): «مواد اولیه» و «محصول» هم خوانده می‌شوند و نوشته ناشناخته خطای ردیف است، نه «محصول» بی‌صدا
  const type = parseItemTypeCell(row);
  const errors: string[] = type.error ? [type.error] : [];
  const notNegative = (headers: readonly string[], key: ItemFieldKey) =>
    numberCell(row, headers, errors, { nonNegative: !heldAsExported(row, headers, key, base) });
  const fields: RowFields = {
    itemType: type.value,
    category: textCell(row, ['دسته‌بندی', 'دسته', 'category']),
    unit: textCell(row, ['واحد', 'واحد اندازه‌گیری', 'unit']),
    reorderPoint: notNegative(REORDER_POINT_COLUMNS, 'reorderPoint'),
    weightedAverageCost: numberCell(row, WAC_COLUMNS, errors) ?? 0,
    image: textCell(row, ['تصویر', 'آدرس عکس', 'image']),
    color: textCell(row, ['رنگ', 'color']),
    size: textCell(row, ['سایز', 'size']),
    weight: notNegative(['وزن', 'weight'], 'weight'),
    material: textCell(row, ['جنس', 'material']),
    card: readRowProductCard(row, errors),
  };
  return { ...fields, cellError: errors[0] };
}

/** نوع کالای تازه: ستون نوع، وگرنه پالایش صفحه، وگرنه محصول */
export function newItemType(fields: RowFields, typeFilter: string | undefined): 'product' | 'raw_material' {
  return newItemTypeOf(fields.itemType, typeFilter);
}

/**
 * v9.0.157 (TD-649، تصمیم ت۳ الف): ستون‌های موجودی یک ردیف. `byWarehouse` فقط انبارهایی که سلولشان پر است؛ `total` ستون
 * «موجودی کل» اگر پر است. پیش‌تر «موجودی کل» بی ستون انبار در انبار پیش‌فرض گذاشته و اختلاف همان انبار اعمال می‌شد:
 * کالای ۱۰ واحدی «انبار دوم» با فایل «موجودی کل = 10» به ۲۰ می‌رسید.
 */
export interface RowStock {
  byWarehouse: Record<string, number>;
  total?: number;
  /** v10.0.2 (TD-1011): سلول موجودی‌ای که عدد نیست؛ آن‌گاه ردیف ثبت نمی‌شود */
  cellError?: string;
  /** v12 full review, package 5: filled stock columns that name no warehouse; their count would be lost without a word */
  unknownColumns: Array<{ header: string; quantity: number }>;
}

/** v12 full review, package 5: a stock column keeps four decimals, so the preview shows the quantity the Kardex will hold */
const roundQuantity = (quantity: number) => fin(quantity).round(4).toNumber();

/**
 * v12 full review, package 5: with the export mark a column belongs to the warehouse it was exported for, also when that
 * warehouse has another name now.
 */
export function readRowStock(row: Row, whs: Warehouse[], base: ItemExportBase | null = null): RowStock {
  const byWarehouse: Record<string, number> = {};
  const errors: string[] = [];
  const known = new Set(TOTAL_STOCK_COLUMNS);
  for (const w of whs) {
    const headers = warehouseStockColumns(w, whs).filter(h => base?.stockColumn(h)?.isOf(w.code) ?? true);
    for (const header of headers) known.add(header);
    const v = numberCell(row, headers, errors);
    if (v !== undefined) byWarehouse[w.code] = roundQuantity(v);
  }
  const unknownColumns: RowStock['unknownColumns'] = [];
  for (const header of stockColumnsOf(row).filter(h => !known.has(h))) {
    const v = numberCell(row, [header], errors);
    if (v === undefined) continue;
    const exported = base?.stockColumn(header) ?? null;
    const w = exported && whs.find(x => exported.isOf(x.code));
    if (w) byWarehouse[w.code] ??= roundQuantity(v);
    else if (!exported?.holds(v)) unknownColumns.push({ header, quantity: v });
  }
  const total = numberCell(row, TOTAL_STOCK_COLUMNS, errors);
  return { byWarehouse, total: total === undefined ? undefined : roundQuantity(total), cellError: errors[0], unknownColumns };
}

/** اختلاف موجودی هر انبار که ورود باید ثبت کند */
export interface StockChange {
  whCode: string;
  diff: number;
}

/**
 * v10.0.13 (TD-1012، تصمیم مالک محصول در D-01): کالایی که پس از این ردیف میانگین موزون بها ندارد موجودی تازه از اکسل
 * نمی‌گیرد؛ پیش‌تر با بهای صفر وارد می‌شد، سند افتتاحیه‌اش صفر بود و هیچ فروش یا حواله‌ای را نمی‌پذیرفت (TD-214 / P2-4).
 * کاهش موجودی (شمارش) همچنان با بهای صفر ثبت می‌شود.
 */
export function stockWithoutCostError(item: { name: string; code: string }, changes: readonly StockChange[], itemWac: Money): string | null {
  if (itemWac.isPositive() || !changes.some(c => c.diff > 0)) return null;
  return `کالای «${item.name}» (${item.code}) میانگین موزون بها ندارد و موجودی بی‌بها وارد انبار نمی‌شود، ` +
    `چون چنین کالایی هیچ فروش یا حواله‌ای را نمی‌پذیرد. ستون «${ITEM_WAC_COLUMN}» را پر کنید. ردیف ثبت نشد.`;
}

const ITEM_TYPE_LABELS: Record<ItemRow['type'], string> = ITEM_EXCEL_TYPE_LABELS;

/**
 * v11 phase 3.2 (S1): the type of an item with stock or any live Kardex row does not change from Excel (the form never
 * changes it). The item's stock was debited to the inventory account of its type, and every later movement, void or
 * release posts to the account of the new type, so the raw material and product accounts drift apart from the stock
 * while their sum still matches. An item without stock and without a Kardex row may still change its type.
 */
export async function itemTypeChangeError(tx: DbExecutor, item: ItemRow, newType: RowFields['itemType'], stockTotal: number): Promise<string | null> {
  if (!newType || newType === item.type) return null;
  if (stockTotal === 0 && !await itemHasMovements(tx, item.id)) return null;
  const current = ITEM_TYPE_LABELS[item.type] ?? item.type;
  return `نوع کالای «${item.name}» (${item.code}) از اکسل عوض نمی‌شود، چون این کالا موجودی یا گردش انبار دارد و گردش‌هایش در ` +
    `حساب موجودی «${current}» ثبت شده است؛ تغییر نوع، حساب‌های موجودی را از انبار جدا می‌کند. ` +
    `ستون «نوع کالا» را خالی بگذارید یا «${current}» بنویسید. ردیف ثبت نشد.`;
}

const QTY_EPSILON = 1e-6;
const sameQty = (a: number, b: number) => Math.abs(a - b) < QTY_EPSILON;

/** What the stock columns of a row do; `kept` and `conflicts` name their columns */
export interface StockPlan {
  changes: StockChange[];
  /** columns the user left as exported while the app changed them since; the app's stock stays */
  kept: string[];
  /** columns that the user and the app both changed since the export */
  conflicts: string[];
}

const TOTAL_STOCK_LABEL = 'موجودی کل';

/**
 * گردش‌های موجودی ردیف، یا پیام خطای ردیف (آن‌گاه هیچ بخشی از ردیف ثبت نمی‌شود):
 * - ستون انبار: موجودی همان انبارها؛ انبارهای دیگر بی‌تغییر؛ «موجودی کل» پر باید با جمع همه انبارها برابر باشد.
 * - فقط «موجودی کل»: کالای تازه در انبار پیش‌فرض؛ کالای موجود اگر کل برابر است بی‌تغییر، اگر همه موجودی‌اش در انبار
 *   پیش‌فرض است همان انبار، وگرنه خطای «موجودی هر انبار لازم است».
 * - موجودی منفی و تغییر موجودی انبار غیرفعال خطای ردیف است (پیش‌تر کل ورود با خطای پایگاه‌داده برمی‌گشت).
 * v12 full review, package 5: with the export mark (`base`) only the cells the user changed count (`cellDecision`), so a
 * file taken before a sale or a transfer does not put the stock back.
 */
export function planStockChanges(
  stock: RowStock,
  existing: { byCode: Record<string, number>; total: number },
  whs: Warehouse[],
  defaultWhCode: string,
  base: ItemExportBase | null = null,
): StockPlan | { error: string } {
  // a count of 0 is lost too when the item holds stock in a warehouse the row does not name: the column may be that one
  const unnamedStock = Object.entries(existing.byCode).some(([code, qty]) => !sameQty(qty, 0) && stock.byWarehouse[code] === undefined);
  const lost = stock.unknownColumns.filter(c => c.quantity !== 0 || unnamedStock);
  if (lost.length > 0) {
    return {
      error: `ستون ${lost.map(c => `«${c.header}»`).join('، ')} نام هیچ انباری در سامانه نیست و شمارش آن جایی ثبت نمی‌شود. `
        + 'نام انبار را در سرستون درست کنید یا ستون را خالی بگذارید. ردیف ثبت نشد.',
    };
  }
  const plan: StockPlan = { changes: [], kept: [], conflicts: [] };
  const targets: Record<string, number> = { ...existing.byCode };
  const labelOf = (code: string) => warehouseStockLabel(whs.find(w => w.code === code) ?? { code, name: code }, whs);
  const note = (decision: CellDecision, label: string) => {
    if (decision === 'kept') plan.kept.push(label);
    if (decision === 'conflict') plan.conflicts.push(label);
  };
  const totalDecision = stock.total === undefined
    ? 'same' : cellDecision(quantityText(stock.total), quantityText(existing.total), base?.total ?? null);
  const byWarehouse = Object.entries(stock.byWarehouse);
  if (byWarehouse.length > 0) {
    let edited = totalDecision === 'set' || totalDecision === 'conflict';
    for (const [code, qty] of byWarehouse) {
      const decision = cellDecision(quantityText(qty), quantityText(existing.byCode[code]), base?.stock(code) ?? null);
      note(decision, labelOf(code));
      if (decision === 'set') targets[code] = qty;
      if (decision === 'set' || decision === 'conflict') edited = true;
    }
    // a warehouse opened after the export is not in the file's total; a real conflict is told as one, not as a wrong sum
    const others = Object.entries(existing.byCode).filter(([code]) => stock.byWarehouse[code] === undefined && (base?.knowsWarehouse(code) ?? true));
    const fileSum = [...others, ...byWarehouse].reduce((sum, [, qty]) => sum + qty, 0);
    if (edited && plan.conflicts.length === 0 && stock.total !== undefined && !sameQty(fileSum, stock.total)) {
      return { error: `«موجودی کل» (${stock.total}) با جمع موجودی انبارها (${quantityText(fileSum)}) برابر نیست. ردیف ثبت نشد.` };
    }
  } else if (stock.total !== undefined) {
    note(totalDecision, TOTAL_STOCK_LABEL);
    if (totalDecision === 'set') {
      const inDefault = existing.byCode[defaultWhCode] ?? 0;
      if (!sameQty(inDefault, existing.total)) {
        return { error: 'این کالا در چند انبار موجودی دارد؛ ستون موجودی هر انبار لازم است و «موجودی کل» تنها پذیرفته نمی‌شود. ردیف ثبت نشد.' };
      }
      targets[defaultWhCode] = stock.total;
    }
  }
  for (const [whCode, qty] of Object.entries(targets)) {
    const diff = roundQuantity(qty - (existing.byCode[whCode] ?? 0));
    if (sameQty(diff, 0)) continue;
    if (qty < 0) return { error: `موجودی منفی (${qty}) پذیرفته نیست. ردیف ثبت نشد.` };
    const wh = whs.find(w => w.code === whCode);
    if (wh && wh.isActive !== 1) return { error: `انبار «${wh.name}» غیرفعال است و موجودی آن از اکسل تغییر نمی‌کند. ردیف ثبت نشد.` };
    plan.changes.push({ whCode, diff });
  }
  return plan;
}

export interface MovementContext {
  itemId: number;
  price: Money;
  date: string;
  user: string;
}

export async function applyStockChange(tx: DbExecutor, ctx: MovementContext, change: StockChange, notes: { in: string; out: string }): Promise<number> {
  const movement = await DocumentService.applyStockMovement(tx, {
    itemId: ctx.itemId,
    inOut: change.diff > 0 ? 'in' : 'out',
    quantity: Math.abs(change.diff),
    price: ctx.price,
    date: ctx.date,
    documentType: 'audit',
    documentRef: EXCEL_DOCUMENT_REF,
    user: ctx.user,
    targetLoc: change.whCode,
    notes: change.diff > 0 ? notes.in : notes.out,
  });
  return movement.transactionId;
}

export interface RowPrice {
  price: string;
  currency: string;
  /** the cell as `priceText` writes it, to compare with the app and the export mark */
  text: string;
}

/**
 * قیمت‌های ردیف، یا null وقتی ردیف رد می‌شود. v9.0.176 (TD-657 بخش قیمت، ت۹ الف): هر قیمت پرشده عددی بزرگ‌تر از صفر با
 * ارزی از فهرست AGENTS §6 است (ارقام فارسی خوانده می‌شوند)؛ وگرنه کل ردیف پیش از هر نوشتن رد می‌شود. پیش‌تر قیمت صفر
 * ذخیره، «abc» یا «۲٬۵۰۰٬۰۰۰» بی‌صدا نادیده و ارز «XYZ» پذیرفته می‌شد.
 */
export function readRowPrices(row: Row, strategies: string[], push: (message: string) => void, base: ItemExportBase | null = null): Map<string, RowPrice> | null {
  // v9.0.152 (TD-647، ت۱ الف): فقط فهرست‌های قیمت تنظیم‌شده قیمت‌اند؛ ستون دیگرِ «قیمت …» خطای ردیف می‌گیرد و
  // نادیده گرفته می‌شود (پیش‌تر «قیمت میانگین خرید (WAC)» فایل خروجی فهرست قیمت فروش می‌شد)
  const extracted = new Map<string, RowPrice>();
  const priceColumns = extractRowPriceColumns(row, strategies);
  for (const column of priceColumns.unknownColumns) push(unknownPriceColumnMessage(column));
  const invalid: string[] = [];
  for (const cell of priceColumns.prices) {
    const amount = parsePriceAmount(cell.value);
    const currency = priceCurrencyOf(cell.currency);
    const text = priceText(cell.value, cell.currency);
    // v12 full review, package 5: an old price the app would not take today (in toman) refuses nothing while the user leaves it
    if (base && cellDecision(text, '', base.price(cell.title)) === 'kept') extracted.set(cell.title, { price: amount ?? '0', currency: currency ?? 'IRR', text });
    else if (amount === null) invalid.push(`قیمت «${cell.title}» باید عددی بزرگ‌تر از صفر باشد (مقدار فایل: «${String(cell.value)}»)`);
    // v11 phase 6.1a (reviews of #403): the price column is numeric(18,4); a fifth decimal was rounded and a 15th whole
    // digit overflowed, with no row error
    else if (!priceAmountFits(amount)) {
      const tooLarge = DECIMAL_PATTERN.test(amount) ? decimalTextScaleIssue(amount) === 'size' : Number(amount) >= 10 ** DECIMAL_INPUT_MAX_WHOLE_DIGITS;
      const advice = tooLarge
        ? 'قیمت را کوچک‌تر بنویسید'
        : Number(amount) < 0.0001 ? 'قیمتِ کمتر از ۰٫۰۰۰۱ ثبت نمی‌شود' : 'عدد یا نتیجهٔ فرمول را در اکسل تا ۴ رقم اعشار گرد کنید';
      invalid.push(`قیمت «${cell.title}» حداکثر ۱۴ رقم پیش از ممیز و ۴ رقم پس از ممیز می‌پذیرد؛ ${advice} (مقدار فایل: «${String(cell.value)}»)`);
    } else if (currency === null) invalid.push(`ارز «${cell.currency}» برای قیمت «${cell.title}» پشتیبانی نمی‌شود؛ یکی از IRR، USD، EUR، AED یا GBP را بنویسید`);
    else extracted.set(cell.title, { price: amount, currency, text });
  }
  if (rowPriceStart(row) === null) invalid.push(`${PRICE_START_MESSAGE} (مقدار فایل: «${rowPriceStartText(row)}»)`);
  if (invalid.length > 0) {
    push(`${invalid.join('؛ ')}. این ردیف ثبت نشد.`);
    return null;
  }
  return extracted;
}

export interface RowPriceChange extends PriceEntryPlan {
  title: string;
  price: RowPrice;
  effectiveFrom: string;
  /** the start day was written in the row; without it the price starts today */
  dated: boolean;
}

export interface PricePlan {
  changes: RowPriceChange[];
  kept: string[];
  conflicts: string[];
  /** what the start day of the row did not do, so that no one takes it for applied (v12, request 25) */
  notes: string[];
}

/**
 * قیمت‌هایی از ردیف که با قیمت فعال فعلی فرق دارند. v9.0.153 (TD-662): قیمت بی‌تغییر (همان مبلغ و ارز) دوباره نوشته نمی‌شود؛
 * پیش‌تر هر ورود همان فایل هر قیمت را نرم حذف و دوباره درج می‌کرد و تاریخچه قیمت با ردیف‌های تکراری پر می‌شد.
 * v12 full review, package 5: with the export mark a price the user left as exported stays what it is in the app now.
 * v12 (request 25): with a start day in the row (`start`) every price of the row starts on that day and is compared with the
 * price of that day; a price the user left as exported does not take the day.
 */
export function planRowPrices(
  timeline: readonly PriceRow[], prices: Map<string, RowPrice>, base: ItemExportBase | null, days: { today: string; start: string },
): PricePlan {
  const plan: PricePlan = { changes: [], kept: [], conflicts: [], notes: [] };
  const undated: string[] = [];
  const lists = pricesByList(timeline);
  const dated = days.start !== '' && days.start !== days.today;
  const effectiveFrom = dated ? days.start : days.today;
  for (const [listTitle, price] of prices) {
    const title = normalizeStrategyTitle(listTitle);
    const list = lists.get(getStrategyCanonicalKey(title)) ?? [];
    const exported = base?.price(title) ?? null;
    if (dated && exported !== null && cellDecision(price.text, '', exported) === 'kept') {
      undated.push(`قیمت ${title}`);
      continue;
    }
    const current = priceInForce(list, days.today);
    // a past day with no later start is today's price too, so it is checked against the export like one without a day
    const setsToday = effectiveFrom <= days.today && entryInForce(list, effectiveFrom)?.id === entryInForce(list, days.today)?.id;
    const decision = !setsToday ? 'set' : cellDecision(price.text, shownPriceText(current ? [current] : []), exported);
    if (decision === 'kept') plan.kept.push(`قیمت ${title}`);
    if (decision === 'conflict') plan.conflicts.push(`قیمت ${title}`);
    if (decision !== 'set') continue;
    const entry = planPriceEntry(list, { price: { amount: money(price.price), currency: price.currency }, effectiveFrom });
    if (entry) plan.changes.push({ ...entry, title, price, effectiveFrom, dated });
  }
  if (days.start && prices.size === 0) plan.notes.push(`ستون «${PRICE_START_COLUMN}» این ردیف به کار نرفت، چون ردیف قیمتی ندارد.`);
  if (undated.length > 0) {
    plan.notes.push(`«${PRICE_START_COLUMN}» فقط برای قیمت‌هایی است که در فایل عوض کرده‌اید. این‌ها همان قیمت زمان گرفتن فایل‌اند و دست نمی‌خورند: ${undated.join('، ')}.`);
  }
  return plan;
}

export async function saveRowPrices(tx: DbExecutor, itemId: number, changes: readonly RowPriceChange[]): Promise<number> {
  for (const c of changes) await writePriceEntry(tx, itemId, c.title, c);
  return changes.length;
}
