import request from 'supertest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { money } from '../../lib/money.js';
import { planItemFile } from '../../services/items/itemImportPlan.js';
import { ALL_ITEM_IMPORT_PERMISSIONS } from '../../lib/items/itemImportPermissions.js';
import { categories, documents, itemPrices, items, warehouses } from '../../db/schema.js';
import { withTestMarker } from '../fixtures/testMarker.js';
import { importItemFile } from '../fixtures/itemImport.js';
import { createTestDocument, createTestItem, createTestWarehouse } from '../fixtures/factories.js';
import type { ItemImportPreview, ItemImportPreviewRow } from '../../lib/items/itemImportPreview.js';
import { ITEM_EXPORT_STAMP_COLUMN, ITEM_EXPORT_TIME_COLUMN, ITEM_REORDER_POINT_COLUMN } from '../../lib/items/itemExcelColumns.js';

type ShouldRun = (id: string, ...extra: string[]) => boolean;
type Row = Record<string, unknown>;

/**
 * Full review fixes, package 5: an item Excel file is a copy of an earlier moment. On v12.6.3 every difference between the
 * file and the app was taken for the user's edit, so a file taken before a sale brought the sold stock back.
 */
export async function runItemExcelStaleFileTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const cases: Array<[string, string, (ctx: Ctx) => Promise<string>]> = [
    ['reg_item_excel_stale_stock_v12', 'an item file taken before a sale and a transfer does not put the stock back, whatever else it changes', staleStockCase],
    ['reg_item_excel_stale_price_v12', 'an item file taken before a price change keeps the new price; a price both sides changed refuses the row', stalePriceCase],
    ['reg_item_excel_stock_tick_v12', 'the stock columns of an existing item count only with the tick; a new item takes its opening stock without it', stockTickCase],
    ['reg_item_excel_preview_v12', 'the preview writes nothing, says from what to what, and the import saves only what it showed', previewCase],
    ['reg_item_excel_row_identity_v12', 'a row of a deleted item, of another item, with a broken mark or twice in the file is refused', rowIdentityCase],
    ['reg_item_excel_unknown_category_v12', 'an unknown category refuses the row and names the nearest one', unknownCategoryCase],
    ['reg_item_excel_warehouse_columns_v12', 'a count reaches its warehouse after a rename, beside a later warehouse and between two of one name; a column of no warehouse is refused', warehouseColumnsCase],
    ['reg_item_excel_older_records_v12', 'an untouched row of older data changes nothing, and an item deleted after a change of its code is not made again', olderRecordsCase],
    ['reg_item_excel_reserved_stock_v12', 'a stock decrease below the reservations names them before it is saved', reservedStockCase],
  ];
  const results: TestCaseResult[] = [];
  for (const [id, name, run] of cases) {
    if (!shouldRun(id, 'excel', 'items', 'package5', 'full-review')) continue;
    const tStart = Date.now();
    const ctx = await makeCtx();
    try {
      const details = await run(ctx);
      results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart, details }));
    } catch (err) {
      results.push(makeTestCase({
        id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
        error: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      if (ctx.itemIds.length > 0) await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, ctx.itemIds)).catch(() => undefined);
      if (ctx.documentIds.length > 0) await orm.update(documents).set({ isDeleted: 1 }).where(inArray(documents.id, ctx.documentIds)).catch(() => undefined);
    }
  }
  return results;
}

interface Ctx {
  itemIds: number[];
  documentIds: number[];
  post(url: string, body: unknown): Promise<request.Response>;
  get(url: string): Promise<request.Response>;
}

async function makeCtx(): Promise<Ctx> {
  const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
  const app = await getTestApp();
  const admin = await getAdminSession();
  return {
    itemIds: [],
    documentIds: [],
    post: (url, body) => request(app).post(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body as object),
    get: (url) => request(app).get(url).set('Cookie', admin.cookie),
  };
}

let serial = 0;
/** codes of this file never meet: the run's own letters and a running number */
function nextCode(): string {
  serial++;
  const letters = Date.now().toString(26).replace(/\d/g, d => String.fromCharCode(113 + Number(d))).toUpperCase();
  return `1405-${letters}-${String(100 + serial)}-01`;
}

type TestItem = Awaited<ReturnType<typeof createTestItem>>;

async function newItem(ctx: Ctx, overrides: Parameters<typeof createTestItem>[0] = {}): Promise<TestItem> {
  const code = nextCode();
  const item = await createTestItem({ code, name: withTestMarker(`کالای فایل کهنه ${code}`), category: 'دستبند', weightedAverageCost: 300000, stocks: { '': 10 }, ...overrides });
  ctx.itemIds.push(item.id);
  return item;
}

async function exportedRow(ctx: Ctx, item: TestItem): Promise<Row> {
  const res = await ctx.get('/api/items/unified-export');
  const row = (res.body?.rows as Row[] | undefined)?.find(r => r['کد کالا'] === item.code);
  if (!row) throw new Error(`setup: the export (${res.status}) has no row for ${item.code}`);
  return row;
}

async function move(item: TestItem, inOut: 'in' | 'out', quantity: number, whCode: string, price = 300000): Promise<void> {
  const { DocumentService } = await import('../../services/document.service.js');
  const { businessTodayIsoDate } = await import('../../lib/businessClock.js');
  const date = await businessTodayIsoDate();
  await orm.transaction(tx => DocumentService.applyStockMovement(tx, {
    itemId: item.id, inOut, quantity, price, date, documentType: 'audit', documentRef: 'stale-file', user: 'admin', targetLoc: whCode, notes: 'stale file test',
  }));
}

async function state(itemId: number) {
  const { ItemWarehouseStockService } = await import('../../services/inventory/itemWarehouseStock.service.js');
  const [it] = await orm.select().from(items).where(eq(items.id, itemId));
  const prices = await orm.select({ title: itemPrices.title, price: itemPrices.price }).from(itemPrices).where(and(eq(itemPrices.itemId, itemId), eq(itemPrices.isDeleted, 0)));
  const stock = (await ItemWarehouseStockService.getStockSnapshot(orm, itemId)).byCode;
  return {
    stock: Object.entries(stock).filter(([, q]) => q !== 0).map(([c, q]) => `${c}:${q}`).sort().join(','),
    prices: prices.map(p => `${p.title}:${Number(p.price)}`).sort().join(','),
    reorderPoint: Number(it.reorderPoint), color: it.color, version: it.version, wac: Number(it.weightedAverageCost), category: it.category,
  };
}

const errorsOf = (res: request.Response): string => ((res.body?.errors ?? []) as Array<{ message: string }>).map(e => e.message).join(' | ');

async function previewOf(ctx: Ctx, rows: Row[], applyStock = true): Promise<ItemImportPreviewRow[]> {
  const res = await ctx.post('/api/items/unified-import/preview', { rows, applyStock });
  if (res.status !== 200) throw new Error(`the preview answered ${res.status} ${JSON.stringify(res.body)}`);
  return (res.body as ItemImportPreview).rows;
}

async function mainWarehouse(): Promise<{ code: string; name: string }> {
  const { getDefaultWarehouseCode } = await import('../../services/inventory/warehouseResolver.js');
  const code = String(await getDefaultWarehouseCode(orm));
  const [wh] = await orm.select({ code: warehouses.code, name: warehouses.name }).from(warehouses).where(eq(warehouses.code, code));
  return wh;
}

async function staleStockCase(ctx: Ctx): Promise<string> {
  const wrong: string[] = [];
  const main = await mainWarehouse();
  const second = await createTestWarehouse();
  const item = await newItem(ctx);
  const row = await exportedRow(ctx, item);
  if (!row[ITEM_EXPORT_TIME_COLUMN] || !row[ITEM_EXPORT_STAMP_COLUMN]) wrong.push('the export does not say when it was taken');
  // sold 3 and moved 4 to the second warehouse after the export; a receipt at another price then moved the average cost
  await move(item, 'out', 7, main.code);
  await move(item, 'in', 4, second.code);
  await move(item, 'in', 1, main.code, 900000);
  const sold = await state(item.id);

  const same = await importItemFile(ctx.post, { rows: [row] });
  const afterSame = await state(item.id);
  if (errorsOf(same) || afterSame.stock !== sold.stock || afterSame.version !== sold.version) wrong.push(`the untouched old file: «${errorsOf(same)}», stock ${sold.stock} → ${afterSame.stock}`);
  const edited = await importItemFile(ctx.post, { rows: [{ ...row, [ITEM_REORDER_POINT_COLUMN]: 5 }] });
  const afterEdited = await state(item.id);
  if (errorsOf(edited) || afterEdited.stock !== sold.stock || afterEdited.reorderPoint !== 5 || afterEdited.wac !== sold.wac) {
    wrong.push(`the old file with a new reorder point: «${errorsOf(edited)}», ${JSON.stringify(afterEdited)}`);
  }
  // the user changed the stock of the main warehouse in the old file: which of the two is right is not known
  const counted = { ...row, [`موجودی انبار ${main.name}`]: 9, 'موجودی کل': 9, 'رنگ': 'نقره‌ای' };
  const conflict = await importItemFile(ctx.post, { rows: [counted] });
  const afterConflict = await state(item.id);
  if (!errorsOf(conflict).includes(main.name) || !errorsOf(conflict).includes('خروجی تازه') || afterConflict.stock !== sold.stock || afterConflict.color === 'نقره‌ای') {
    wrong.push(`a count on the old file: «${errorsOf(conflict)}», ${JSON.stringify(afterConflict)}`);
  }
  // on a fresh file the same count is applied
  const fresh = await exportedRow(ctx, item);
  const applied = await importItemFile(ctx.post, { rows: [{ ...fresh, [`موجودی انبار ${main.name}`]: 9, 'موجودی کل': 13 }] });
  const afterApplied = await state(item.id);
  if (errorsOf(applied) || afterApplied.stock !== [`${main.code}:9`, `${second.code}:4`].sort().join(',')) wrong.push(`a count on a fresh file: «${errorsOf(applied)}», stock ${afterApplied.stock}`);
  if (wrong.length > 0) throw new Error(wrong.join('; '));
  return `stock stayed ${sold.stock} for the old file; a count on it was refused and on a fresh file applied`;
}

async function stalePriceCase(ctx: Ctx): Promise<string> {
  const wrong: string[] = [];
  const item = await newItem(ctx);
  const setPrice = async (price: number) => {
    const res = await ctx.post('/api/items/prices/batch-update', { updates: [{ itemId: item.id, title: 'عمده', price }] });
    if (res.status !== 200) throw new Error(`setup: price ${res.status}`);
  };
  await setPrice(2000000);
  const row = await exportedRow(ctx, item);
  await setPrice(2600000);
  const [shown] = await previewOf(ctx, [{ ...row, 'رنگ': 'طلایی' }]);
  if (!shown.notes.join().includes('قیمت عمده')) wrong.push(`the preview does not say that the price changed since: ${JSON.stringify(shown)}`);
  const same = await importItemFile(ctx.post, { rows: [{ ...row, 'رنگ': 'طلایی' }] });
  const afterSame = await state(item.id);
  if (errorsOf(same) || afterSame.prices !== 'عمده:2600000' || afterSame.color !== 'طلایی' || Number(same.body.pricesCount) !== 0) wrong.push(`the old file: «${errorsOf(same)}», ${JSON.stringify(afterSame)}`);
  const conflict = await importItemFile(ctx.post, { rows: [{ ...row, 'رنگ': 'طلایی', 'قیمت عمده': 2100000 }] });
  if (!errorsOf(conflict).includes('قیمت عمده') || (await state(item.id)).prices !== 'عمده:2600000') wrong.push(`a price changed on both sides: «${errorsOf(conflict)}», ${(await state(item.id)).prices}`);
  // a file without the mark is taken as it is: the user saw «from … to …» first
  const own = await importItemFile(ctx.post, { rows: [{ 'کد کالا': item.code, 'نام محصول': item.name, 'قیمت عمده': 2100000 }] });
  if (errorsOf(own) || (await state(item.id)).prices !== 'عمده:2100000') wrong.push(`an own file: «${errorsOf(own)}», ${(await state(item.id)).prices}`);
  if (wrong.length > 0) throw new Error(wrong.join('; '));
  return 'the new price stayed for the old file, a price of both sides was refused, an own file was applied';
}

async function stockTickCase(ctx: Ctx): Promise<string> {
  const wrong: string[] = [];
  const main = await mainWarehouse();
  const item = await newItem(ctx);
  const newCode = nextCode();
  const rows = [
    { 'کد کالا': item.code, 'نام محصول': item.name, 'رنگ': 'مسی', 'موجودی کل': 25 },
    { 'کد کالا': newCode, 'نام محصول': withTestMarker(`تازه ${newCode}`), 'دسته‌بندی': 'دستبند', 'موجودی کل': 3, 'میانگین موزون بها': 1000 },
  ];
  const [shown, created] = await previewOf(ctx, rows, false);
  if (!shown.stockIgnored || shown.changes.some(c => c.kind === 'stock') || !created.changes.some(c => c.kind === 'stock')) wrong.push(`the preview without the tick: ${JSON.stringify([shown, created])}`);
  const without = await importItemFile(ctx.post, { rows, applyStock: false });
  const after = await state(item.id);
  const [fresh] = await orm.select({ id: items.id, stock: items.currentStock }).from(items).where(and(eq(items.code, newCode), eq(items.isDeleted, 0)));
  if (fresh) ctx.itemIds.push(fresh.id);
  if (errorsOf(without) || after.stock !== `${main.code}:10` || after.color !== 'مسی') wrong.push(`without the tick: «${errorsOf(without)}», ${JSON.stringify(after)}`);
  if (Number(fresh?.stock) !== 3) wrong.push(`the new item has stock ${fresh?.stock}, expected 3`);
  // leaving the tick out of the request is the same as off
  const [quiet] = (await ctx.post('/api/items/unified-import/preview', { rows: [rows[0]] })).body.rows as ItemImportPreviewRow[];
  if (quiet.action !== 'none' || !quiet.stockIgnored) wrong.push(`the preview without a word on the tick: ${JSON.stringify(quiet)}`);
  const withTick = await importItemFile(ctx.post, { rows: [rows[0]] });
  if (errorsOf(withTick) || (await state(item.id)).stock !== `${main.code}:25`) wrong.push(`with the tick: «${errorsOf(withTick)}», ${(await state(item.id)).stock}`);
  if (wrong.length > 0) throw new Error(wrong.join('; '));
  return 'stock 10 stayed without the tick and became 25 with it; the new item took its 3';
}

async function previewCase(ctx: Ctx): Promise<string> {
  const wrong: string[] = [];
  const main = await mainWarehouse();
  const item = await newItem(ctx, { color: 'نقره‌ای' });
  const newCode = nextCode();
  const rows: Row[] = [
    { 'کد کالا': item.code, 'نام محصول': item.name, 'رنگ': 'طلایی', 'موجودی کل': 12, 'قیمت عمده': '۲٬۵۰۰٬۰۰۰' },
    { 'کد کالا': newCode, 'نام محصول': withTestMarker(`پیش‌نمایش ${newCode}`), 'دسته‌بندی': 'دستبند' },
  ];
  const counts = async () => JSON.stringify((await orm.execute(sql`SELECT (SELECT count(*) FROM items)::int AS items, (SELECT count(*) FROM transactions)::int AS moves,
    (SELECT count(*) FROM item_prices)::int AS prices, (SELECT count(*) FROM journal_vouchers)::int AS vouchers, (SELECT count(*) FROM activity_logs)::int AS logs`)).rows?.[0]);
  const before = await counts();
  const shown = await previewOf(ctx, rows);
  if (await counts() !== before) wrong.push(`the preview wrote something: ${before} → ${await counts()}`);
  const said = shown[0].changes.map(c => `${c.label}: ${c.from?.value ?? '-'} → ${c.to.value}`);
  const expected = ['رنگ: نقره‌ای → طلایی', `موجودی ${main.name.startsWith('انبار') ? '' : 'انبار '}${main.name}: 10 → 12`, 'قیمت عمده: - → 2500000'];
  if (JSON.stringify(said) !== JSON.stringify(expected)) wrong.push(`the preview says ${JSON.stringify(said)}, expected ${JSON.stringify(expected)}`);
  if (shown[1].action !== 'create') wrong.push(`the new row: ${JSON.stringify(shown[1])}`);

  const blind = await ctx.post('/api/items/unified-import', { rows, applyStock: true });
  const short = await ctx.post('/api/items/unified-import', { rows, applyStock: true, previewed: [shown[0].fingerprint] });
  if (blind.status !== 400 || short.status !== 400) wrong.push(`an import without the whole preview answered ${blind.status} / ${short.status}`);

  // one unit is sold between the preview and the confirmation: that row is refused, the other one is saved
  await move(item, 'out', 1, main.code);
  const res = await ctx.post('/api/items/unified-import', { rows, applyStock: true, previewed: shown.map(r => r.fingerprint) });
  const after = await state(item.id);
  const [created] = await orm.select({ id: items.id }).from(items).where(and(eq(items.code, newCode), eq(items.isDeleted, 0)));
  if (created) ctx.itemIds.push(created.id);
  if (!errorsOf(res).includes('پس از پیش‌نمایش') || after.stock !== `${main.code}:9` || after.color !== 'نقره‌ای' || after.prices !== '') wrong.push(`the row that changed after the preview: «${errorsOf(res)}», ${JSON.stringify(after)}`);
  if (!created || res.body.createdCount !== 1 || res.body.updatedCount !== 0) wrong.push(`the other row: ${JSON.stringify(res.body)}`);
  if (wrong.length > 0) throw new Error(wrong.join('; '));
  return `${said.join('; ')}; nothing written before the confirmation, a changed row refused`;
}

async function rowIdentityCase(ctx: Ctx): Promise<string> {
  const wrong: string[] = [];
  const [gone, other, twice] = [await newItem(ctx), await newItem(ctx), await newItem(ctx)];
  const goneRow = await exportedRow(ctx, gone);
  const otherRow = await exportedRow(ctx, other);
  await orm.update(items).set({ isDeleted: 1 }).where(eq(items.id, gone.id));
  const res = await importItemFile(ctx.post, { rows: [
    goneRow,
    { ...otherRow, [ITEM_EXPORT_STAMP_COLUMN]: goneRow[ITEM_EXPORT_STAMP_COLUMN], 'رنگ': 'مسی' },
    { 'کد کالا': twice.code, 'نام محصول': twice.name, 'رنگ': 'مسی' },
    { 'کد کالا': twice.code.toLowerCase(), 'نام محصول': twice.name, 'رنگ': 'طلایی' },
  ] });
  const messages = (res.body.errors as Array<{ row: number; message: string }>).map(e => `${e.row}: ${e.message}`);
  for (const [i, part] of [[2, 'حذف شده'], [3, 'از کالای دیگری'], [4, 'یک ردیف'], [5, 'یک ردیف']] as const) {
    if (!messages.some(m => m.startsWith(`${i}: `) && m.includes(part))) wrong.push(`row ${i} has no «${part}»: ${messages.join(' | ')}`);
  }
  const broken = await importItemFile(ctx.post, { rows: [{ ...otherRow, [ITEM_EXPORT_STAMP_COLUMN]: 'x', 'رنگ': 'مسی' }] });
  if (!errorsOf(broken).includes('نشان خروجی')) wrong.push(`a broken mark: «${errorsOf(broken)}»`);
  const live = await orm.select({ code: items.code }).from(items).where(and(eq(items.code, gone.code), eq(items.isDeleted, 0)));
  if (live.length > 0) wrong.push('the deleted item was made again');
  for (const item of [other, twice]) if ((await state(item.id)).color !== item.color) wrong.push(`a refused row changed the colour of ${item.code}`);
  // a new item written on a copy of another item's row is a new item
  const copyCode = nextCode();
  const copy = await importItemFile(ctx.post, { rows: [{ ...otherRow, 'کد کالا': copyCode, 'نام محصول': withTestMarker(`رونوشت ${copyCode}`) }] });
  const [made] = await orm.select({ id: items.id }).from(items).where(and(eq(items.code, copyCode), eq(items.isDeleted, 0)));
  if (made) ctx.itemIds.push(made.id);
  if (errorsOf(copy) || !made) wrong.push(`a new item on a copied row: «${errorsOf(copy)}»`);
  if (wrong.length > 0) throw new Error(wrong.join('; '));
  return messages.map(m => m.slice(0, 60)).join(' | ');
}

async function unknownCategoryCase(ctx: Ctx): Promise<string> {
  const wrong: string[] = [];
  const name = withTestMarker(`مهره‌های شیشه‌ای ${nextCode()}`);
  const [category] = await orm.insert(categories).values({ name, type: 'product', prefix: '' }).returning();
  try {
    const item = await newItem(ctx, { category: name });
    const slip = name.replace('شیشه‌ای', 'شیشه اای');
    const res = await importItemFile(ctx.post, { rows: [{ 'کد کالا': item.code, 'نام محصول': item.name, 'دسته‌بندی': slip, 'رنگ': 'مسی' }] });
    if (!errorsOf(res).includes(`«${name}»`) || (await state(item.id)).category !== name || (await state(item.id)).color === 'مسی') wrong.push(`the slip «${slip}»: «${errorsOf(res)}»`);
    // an item whose category was deleted long ago keeps it, and its other cells still import
    const old = await newItem(ctx, { category: withTestMarker('دستهٔ برداشته‌شده') });
    const kept = await importItemFile(ctx.post, { rows: [{ ...await exportedRow(ctx, old), 'رنگ': 'مسی' }] });
    if (errorsOf(kept) || (await state(old.id)).color !== 'مسی') wrong.push(`an item of a removed category: «${errorsOf(kept)}»`);
    // while an import works on its plan the category is not renamed under it; a preview holds nothing back
    const reads = { stocks: async () => new Map(), reservations: async () => [] };
    for (const lock of [true, false]) {
      const held = await orm.transaction(async (tx) => {
        await planItemFile(tx, [{ 'کد کالا': nextCode(), 'نام محصول': withTestMarker('قفل دسته'), 'دسته‌بندی': name }], { typeFilter: undefined, perms: ALL_ITEM_IMPORT_PERMISSIONS, applyStock: false, lock }, reads);
        const free = await orm.transaction(other => other.select({ id: categories.id }).from(categories).where(eq(categories.id, category.id)).for('update', { skipLocked: true }));
        return free.length === 0;
      });
      if (held !== lock) wrong.push(`the category is ${held ? '' : 'not '}held by ${lock ? 'an import' : 'a preview'}`);
    }
  } finally {
    await orm.update(categories).set({ isDeleted: 1 }).where(eq(categories.id, category.id));
  }
  if (wrong.length > 0) throw new Error(wrong.join('; '));
  return 'the slip was refused with the right name; an unchanged old category is no error';
}

async function warehouseColumnsCase(ctx: Ctx): Promise<string> {
  const wrong: string[] = [];
  const main = await mainWarehouse();
  const renamed = await createTestWarehouse();
  const made = [renamed];
  try {
    const item = await newItem(ctx);
    await move(item, 'in', 4, renamed.code);
    const row = await exportedRow(ctx, item);
    const oldColumn = `موجودی انبار ${renamed.name}`;
    await orm.update(warehouses).set({ name: withTestMarker(`نام تازه ${renamed.code}`) }).where(eq(warehouses.id, renamed.id));
    // opened after the export: its 3 units are not in the file, so the total of the file does not count them
    const later = await createTestWarehouse();
    made.push(later);
    await move(item, 'in', 3, later.code);
    const counted = await importItemFile(ctx.post, { rows: [{ ...row, [oldColumn]: 6, 'موجودی کل': 16 }] });
    const afterCount = await state(item.id);
    const expected = [`${main.code}:10`, `${renamed.code}:6`, `${later.code}:3`].sort().join(',');
    if (errorsOf(counted) || afterCount.stock !== expected) wrong.push(`a count in the column of the old name: «${errorsOf(counted)}», stock ${afterCount.stock}, expected ${expected}`);

    const own = await importItemFile(ctx.post, { rows: [{ 'کد کالا': item.code, 'نام محصول': item.name, 'رنگ': 'مسی', [oldColumn]: 9 }] });
    if (!errorsOf(own).includes(oldColumn) || (await state(item.id)).stock !== expected || (await state(item.id)).color === 'مسی') wrong.push(`a column of no warehouse: «${errorsOf(own)}»`);

    // a count of 0 under a name no warehouse has would be lost in the same way while the item has stock there; else it says nothing
    const counts = { [`موجودی انبار ${main.name}`]: 10, [`stock_${later.code}`]: 3 };
    const zeroRow = { 'کد کالا': item.code, 'نام محصول': item.name, [oldColumn]: 0, ...counts };
    const [zero, harmless] = [(await previewOf(ctx, [zeroRow]))[0], (await previewOf(ctx, [{ ...zeroRow, [`stock_${renamed.code}`]: 6 }]))[0]];
    if (zero.action !== 'refused' || !zero.errors.join().includes(oldColumn)) wrong.push(`a count of 0 in a column of no warehouse: ${JSON.stringify(zero)}`);
    if (harmless.action !== 'none' || harmless.errors.length > 0) wrong.push(`a 0 beside a full count: ${JSON.stringify(harmless)}`);

    // two warehouses of one name: each has its own column
    const twin = await createTestWarehouse({ name: later.name });
    made.push(twin);
    const twinRow = await exportedRow(ctx, item);
    const columnOf = (code: string) => Object.keys(twinRow).find(h => h.includes(`(${code})`)) ?? '';
    const twins = await importItemFile(ctx.post, { rows: [{ ...twinRow, [columnOf(later.code)]: 1, [columnOf(twin.code)]: 2, 'موجودی کل': 19 }] });
    const afterTwins = await state(item.id);
    const split = [`${main.code}:10`, `${renamed.code}:6`, `${later.code}:1`, `${twin.code}:2`].sort().join(',');
    if (errorsOf(twins) || afterTwins.stock !== split) wrong.push(`two warehouses of one name: «${errorsOf(twins)}», stock ${afterTwins.stock}, expected ${split}`);
  } finally {
    await orm.update(warehouses).set({ isActive: 0 }).where(inArray(warehouses.id, made.map(w => w.id)));
  }
  if (wrong.length > 0) throw new Error(wrong.join('; '));
  return 'each count reached its own warehouse; the column of no warehouse was refused by name';
}

async function olderRecordsCase(ctx: Ctx): Promise<string> {
  const wrong: string[] = [];
  const old = await newItem(ctx);
  await orm.update(items).set({ reorderPoint: null }).where(eq(items.id, old.id));
  await orm.insert(itemPrices).values([
    { itemId: old.id, title: 'عمده', price: money(1000000), currency: 'IRR' },
    { itemId: old.id, title: 'عمده', price: money(1300000), currency: 'IRR' },
    { itemId: old.id, title: 'همکار', price: money(12), currency: 'usd' },
    // the same list in another spelling (Arabic kaf), newer than the first
    { itemId: old.id, title: 'مصرف‌کننده', price: money(12), currency: 'USD' },
    { itemId: old.id, title: 'مصرف‌\u0643ننده', price: money(15), currency: 'USD' },
  ]);
  const row = await exportedRow(ctx, old);
  if (row['قیمت مصرف‌کننده'] !== 15) wrong.push(`the exported price of a list with two spellings is ${String(row['قیمت مصرف‌کننده'])}, expected the newest, 15`);
  const [untouched] = await previewOf(ctx, [row]);
  if (untouched.action !== 'none' || untouched.errors.length > 0) wrong.push(`the untouched row of older data: ${JSON.stringify(untouched)}`);

  // the number of the sheet names the row, and a negative reorder point or weight is no value
  for (const column of [ITEM_REORDER_POINT_COLUMN, 'وزن']) {
    const res = await ctx.post('/api/items/unified-import/preview', { rows: [{ ...row, [column]: -3 }], rowNumbers: [5] });
    const [shown] = res.body.rows as ItemImportPreviewRow[];
    if (shown.row !== 5 || shown.action !== 'refused' || !shown.errors.join().includes(column)) wrong.push(`a negative «${column}»: ${JSON.stringify(shown)}`);
  }
  // an older record that already holds one keeps it while the cell is as exported
  const negative = await newItem(ctx);
  await orm.update(items).set({ reorderPoint: -2, weight: -1.5 }).where(eq(items.id, negative.id));
  const negativeRow = await exportedRow(ctx, negative);
  const [held, edited] = await previewOf(ctx, [{ ...negativeRow, 'رنگ': 'مسی' }]).then(async ([first]) => [first, (await previewOf(ctx, [{ ...negativeRow, 'وزن': -4 }]))[0]]);
  if (held.errors.length > 0 || held.changes.map(c => c.label).join() !== 'رنگ') wrong.push(`the row of a record with negative numbers: ${JSON.stringify(held)}`);
  if (edited.action !== 'refused') wrong.push(`another negative weight on it: ${JSON.stringify(edited)}`);
  const short = await ctx.post('/api/items/unified-import/preview', { rows: [row, row], rowNumbers: [5] });
  if (short.status !== 400) wrong.push(`row numbers of another file answered ${short.status}`);

  const gone = await newItem(ctx);
  const goneRow = await exportedRow(ctx, gone);
  await orm.update(items).set({ code: nextCode(), isDeleted: 1 }).where(eq(items.id, gone.id));
  const res = await importItemFile(ctx.post, { rows: [goneRow] });
  const live = await orm.select({ id: items.id }).from(items).where(and(eq(items.code, gone.code), eq(items.isDeleted, 0)));
  ctx.itemIds.push(...live.map(i => i.id));
  if (!errorsOf(res).includes('حذف شده') || live.length > 0) wrong.push(`an item deleted after a change of its code: «${errorsOf(res)}», ${live.length} live`);
  if (wrong.length > 0) throw new Error(wrong.join('; '));
  return 'nothing to change in the untouched row; negative cells and the deleted item were refused';
}

async function reservedStockCase(ctx: Ctx): Promise<string> {
  const item = await newItem(ctx);
  const { document } = await createTestDocument({ type: 'invoice', status: 'proforma' }, [{ itemId: item.id, quantity: 8, unitPrice: 1000 }]);
  ctx.documentIds.push(document.id);
  const at = async (stock: number) => (await previewOf(ctx, [{ 'کد کالا': item.code, 'نام محصول': item.name, 'موجودی کل': stock }]))[0];
  const [enough, broken] = [await at(8), await at(1)];
  if (enough.notes.length > 0 || enough.action !== 'update') throw new Error(`a decrease to the reserved 8: ${JSON.stringify(enough)}`);
  if (broken.action !== 'update' || !broken.notes.join().includes(document.refNumber)) throw new Error(`a decrease to 1 does not name ${document.refNumber}: ${JSON.stringify(broken)}`);

  // the proforma takes from its own warehouse: stock of another one does not cover it, whatever the total says
  const [main, second] = [await mainWarehouse(), await createTestWarehouse()];
  await move(item, 'in', 10, second.code);
  const row = await exportedRow(ctx, item);
  const columnOf = (wh: { name: string }) => Object.keys(row).find(k => k.startsWith('موجودی انبار') && k.includes(wh.name))!;
  const split = async (inMain: number, inSecond: number) => (await previewOf(ctx, [{ ...row, [columnOf(main)]: inMain, [columnOf(second)]: inSecond, 'موجودی کل': inMain + inSecond }]))[0];
  for (const [inMain, inSecond, breaks] of [[1, 10, true], [0, 20, true], [8, 10, false], [7.9999, 10, true], [10, 0, false]] as const) {
    const told = await split(inMain, inSecond);
    if (told.action !== 'update' || told.notes.join().includes(document.refNumber) !== breaks) throw new Error(`${inMain} in the warehouse of the proforma and ${inSecond} in the other: ${JSON.stringify(told)}`);
  }

  // decimals: 0.3 lowered to the reserved 0.1 is exactly enough
  const thin = await newItem(ctx, { stocks: { '': 0.3 } });
  const { document: small } = await createTestDocument({ type: 'invoice', status: 'proforma' }, [{ itemId: thin.id, quantity: 0.1, unitPrice: 1000 }]);
  ctx.documentIds.push(small.id);
  const [exact] = await previewOf(ctx, [{ 'کد کالا': thin.code, 'نام محصول': thin.name, 'موجودی کل': 0.1 }]);
  if (exact.action !== 'update' || exact.notes.length > 0) throw new Error(`0.3 lowered to the reserved 0.1: ${JSON.stringify(exact)}`);
  return broken.notes.join(' ');
}
