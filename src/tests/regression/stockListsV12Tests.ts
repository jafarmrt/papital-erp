import { orm } from '../../db/drizzle.js';
import { warehouses } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { DocumentService } from '../../services/document.service.js';
import { ItemWarehouseStockService } from '../../services/inventory/itemWarehouseStock.service.js';
import { getDefaultWarehouseCode } from '../../services/inventory/warehouseResolver.js';
import { createTestItem, createTestWarehouse } from '../fixtures/factories.js';
import { receive } from '../invariants/scenarioHelpers.js';
import { TestCaseResult } from '../types.js';
import { inFiscalSandbox, runCase, sandboxAdminClient, type ShouldRun } from './fiscalClosingTests.js';
import { brief, codeOf, ok } from './receiptsOnInvoicesV11Tests.js';
import { sell } from './serverPagingV11Tests.js';

/** v12: the stock messages speak of a warehouse by its name in Persian digits; the stock count sheet and the item list come filtered and paged */

const refusalText = async (work: () => Promise<unknown>): Promise<string> => {
  try { await work(); return 'accepted'; } catch (err) { return err instanceof Error ? err.message : String(err); }
};

export async function runStockListsV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const messagesId = 'reg_stock_messages_name_the_warehouse_v12';
  if (shouldRun(messagesId, 'v12', 'inventory', 'stock', 'backdate', 'void', 'audit')) {
    await runCase(results, messagesId, 'v12: a refused backdated outflow, void, movement or stock count names the warehouse, not its code, and writes quantities and dates in Persian digits', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const today = await businessTodayIsoDate();
      const main = String(await getDefaultWarehouseCode(orm));
      const NAME = 'انبار پیام';
      const SALE_PARTS = ['خروج ۵ از', '۱۴۰۴/۰۲/۱۲', 'به ۲٫۵ می‌رسد'];
      const VOID_PARTS = ['۱۴۰۴/۰۲/۱۳', 'تا ۸ واحد'];
      const MOVEMENT_PARTS = ['موجودی فعلی: ۱۲٫۵', 'درخواست کسر: ۱۳'];
      await orm.update(warehouses).set({ name: NAME }).where(eq(warehouses.code, main));
      const item = await createTestItem({ type: 'product', name: 'کالای پیام', code: 'MSG', stocks: {}, weightedAverageCost: 0 });
      const check = (label: string, message: string, ...parts: string[]) => {
        const missing = [`«${NAME}»`, ...parts].filter(p => !message.includes(p));
        // the codes of the item and of the documents keep their Latin letters and digits
        const latinDigit = /[0-9]/.test(message.replace(/[A-Z][-A-Z0-9/]*/g, ''));
        if (missing.length > 0 || latinDigit || message.includes(main)) problems.push(`${label}: ${message} (missing ${missing.join(', ') || 'nothing'})`);
      };

      const receipt = await receive(item.id, 10.5, 100_000, main, '2025-05-01');
      await sell(item.id, 8, main, '2025-05-03');
      await receive(item.id, 10, 100_000, main, '2025-05-04');
      check('a backdated sale', await refusalText(() => sell(item.id, 5, main, '2025-05-02', true)), ...SALE_PARTS);
      check('a void', await refusalText(() => DocumentService.deleteDocument(receipt, 'inv')), ...VOID_PARTS);
      const warehouse = await ItemWarehouseStockService.resolveWarehouse(orm, main);
      check('a movement', await refusalText(() => orm.transaction(tx => ItemWarehouseStockService.applyMovement(tx, { itemId: item.id, warehouse, inOut: 'out', quantity: 13 }))), ...MOVEMENT_PARTS);

      const count = (line: Record<string, unknown>) => admin.post('/api/documents', {
        docType: 'audit', refNumber: 'auto', date: today, location: main, status: 'final', items: [{ itemId: item.id, location: main, ...line }],
      });
      const uncounted = await count({ system_stock: 12.5 });
      if (codeOf(uncounted) !== 'AUDIT_COUNT_MISSING') problems.push(`a line without its count returned ${brief(uncounted)}`);
      check('a line without its count', String(uncounted.body?.error ?? uncounted.body?.message));
      const stale = await count({ system_stock: 3, physical_stock: 2, quantity: 2 });
      const staleText = String(stale.body?.error ?? stale.body?.message);
      if (codeOf(stale) !== 'AUDIT_BOOK_STOCK_CHANGED' || !staleText.includes('برگه ۳، اکنون ۱۲٫۵')) problems.push(`a stale count returned ${brief(stale)}`);
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'four refusals name the warehouse with Persian quantities and dates';
    }));
  }

  const sheetId = 'reg_stock_count_sheet_pages_v12';
  if (shouldRun(sheetId, 'v12', 'inventory', 'audit', 'count', 'paging')) {
    await runCase(results, sheetId, 'v12: the stock count sheet comes in pages of 50 by search and category with the book stock of its own warehouse, and the counted items are read by id', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const main = String(await getDefaultWarehouseCode(orm));
      const other = await createTestWarehouse();
      const ids: number[] = [];
      for (let i = 1; i <= 53; i++) {
        const n = String(i).padStart(3, '0');
        ids.push((await createTestItem({ type: 'raw_material', name: `برگه ${n}`, code: `SHEET-${n}`, category: i === 7 ? 'سنگ برگه' : 'سیم برگه', stocks: { [main]: i, [other.code]: 500 } })).id);
      }
      type Row = { id: number; code: string; system_stock: number };
      const sheet = (query: Record<string, string>) => admin.get(`/api/documents/audit-items?${new URLSearchParams({ location: main, ...query }).toString()}`);
      const codes = (body: { data?: Row[] }) => (body.data ?? []).map(r => r.code);

      const first = await sheet({ page: '1', search: 'برگه' });
      const last = await sheet({ page: '2', search: 'برگه' });
      const both = [...codes(first.body), ...codes(last.body)];
      if (!ok(first) || first.body.total !== 53 || first.body.totalPages !== 2 || codes(first.body).length !== 50 || new Set(both).size !== 53) problems.push(`two pages gave ${both.length} rows of ${first.body?.total}, ${first.body?.totalPages} pages`);
      if ((last.body.data as Row[] | undefined)?.at(-1)?.system_stock !== 53) problems.push(`the last row shows ${JSON.stringify((last.body.data as Row[] | undefined)?.at(-1))}, expected the 53 of its own warehouse`);
      const beyond = await sheet({ page: '9', search: 'برگه' });
      if (beyond.body.page !== 2 || codes(beyond.body).length !== 3) problems.push(`a page past the end answered page ${beyond.body?.page} with ${codes(beyond.body).length} rows`);
      const stones = await sheet({ page: '1', category: 'سنگ برگه' });
      if (codes(stones.body).join() !== 'SHEET-007') problems.push(`the category gave ${codes(stones.body).join()}`);
      if (!['سنگ برگه', 'سیم برگه'].every(c => (stones.body.categories as string[] | undefined)?.includes(c))) problems.push(`the categories of a filtered page are ${JSON.stringify(stones.body?.categories)}`);
      const counted = await sheet({ ids: `${ids[4]},${ids[51]}` });
      if ((counted.body as Row[]).map?.(r => `${r.code}:${r.system_stock}`).join() !== 'SHEET-005:5,SHEET-052:52') problems.push(`the counted items are ${JSON.stringify(counted.body)?.slice(0, 200)}`);
      const bad = await sheet({ page: '0' });
      if (bad.status !== 400 && bad.status !== 422) problems.push(`page 0 answered ${bad.status}`);
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return '53 items in two pages, a category, two counted items by id';
    }));
  }

  const listId = 'reg_item_list_stock_filter_v12';
  if (shouldRun(listId, 'v12', 'items', 'inventory', 'paging')) {
    await runCase(results, listId, 'v12: the item list is narrowed by stock (some, none, at or under the reorder point) together with its category, and counts what it shows', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const main = String(await getDefaultWarehouseCode(orm));
      const make = (code: string, stock: number, reorderPoint: number, category = 'دسته صافی') => createTestItem({ type: 'product', code, name: `صافی ${code}`, category, reorderPoint, stocks: { [main]: stock } });
      await make('FULL', 20, 5);
      await make('LOW', 5, 5);
      await make('NONE', 0, 0);
      await make('GONE', 0, 3);
      await make('OTHER', 9, 0, 'دسته دیگر');
      const list = async (stock: string, category = 'دسته صافی') => {
        const res = await admin.get(`/api/items?${new URLSearchParams({ type: 'product', page: '1', limit: '50', sort: 'code', direction: 'asc', category, stock }).toString()}`);
        const found = (res.body?.data as Array<{ code: string }> | undefined)?.map(r => r.code).join() ?? brief(res);
        if (res.body?.total !== (found ? found.split(',').length : 0)) problems.push(`stock=${stock} shows ${found} and counts ${res.body?.total}`);
        return found;
      };
      const expected: Array<[string, string]> = [['', 'FULL,GONE,LOW,NONE'], ['in_stock', 'FULL,LOW'], ['out_of_stock', 'GONE,NONE'], ['low_stock', 'GONE,LOW'], ['something', 'FULL,GONE,LOW,NONE']];
      for (const [stock, codes] of expected) {
        const found = await list(stock);
        if (found !== codes) problems.push(`stock=${stock} gave ${found}, expected ${codes}`);
      }
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return expected.map(([s, c]) => `${s || 'all'}: ${c}`).join('; ');
    }));
  }

  return results;
}
