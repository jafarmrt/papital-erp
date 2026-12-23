import { eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { items, journalVouchers, transactions } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { money } from '../../lib/money.js';
import type { PurchaseCorrectionSheet } from '../../lib/documents/purchaseCorrection.js';
import type { InventoryValueReport } from '../../lib/reports/inventoryValueReport.js';
import { DocumentService } from '../../services/document.service.js';
import { createTestItem, createTestWarehouse, testSupplier } from '../fixtures/factories.js';
import type { TestCaseResult } from '../types.js';
import { accountIdsByCode, assertNoProblems, inFiscalSandbox, postApproved, runCase, sandboxAdminClient, sandboxClientWith, type ShouldRun } from './fiscalClosingTests.js';

/**
 * v12: «ارزش انبار» (`GET /reports/inventory-value`): the stock of each item at the end of a day, its weighted average cost
 * then and their product, beside the stock accounts of the ledger on the same day. Every figure is worked out by hand.
 */

const CATEGORY = { stone: 'سنگ', bead: 'مهره', ring: 'انگشتر', necklace: 'گردنبند', bracelet: 'دستبند' } as const;

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const differ = (label: string, got: unknown, expected: unknown): string[] =>
  JSON.stringify(got) === JSON.stringify(expected) ? [] : [`${label}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`];

const line = (report: InventoryValueReport) => report.ledger && [
  Number(report.ledger.approved), Number(report.ledger.draft), Number(report.ledger.difference), Number(report.ledger.unexplained),
];
const rowsOf = (report: InventoryValueReport) => report.rows.map(r => [r.code, Number(r.quantity), Number(r.unitCost), Number(r.value)]);
const rowOf = (report: InventoryValueReport, code: string) => rowsOf(report).find(row => row[0] === code);

async function setup() {
  const today = await businessTodayIsoDate();
  const day = (back: number) => shift(today, -back);
  const [main, second] = [await createTestWarehouse(), await createTestWarehouse()];
  const supplier = await testSupplier('V12 stock value supplier');
  const newItem = async (code: string, type: string, category: string) =>
    Number((await createTestItem({ code, name: `V12 ${code}`, type, category, stocks: {}, weightedAverageCost: 0 } as never)).id);
  const admin = await sandboxAdminClient();
  const make = (docType: string, date: string, itemId: number, quantity: number, unitPrice: number, line: { donated?: true } = {}, location = main.code): Promise<number> => {
    const inbound = docType !== 'invoice' && docType !== 'remittance';
    return DocumentService.createDocument({
      docType, status: 'final', inOut: inbound ? 'in' : 'out', date, user: 'v12', buyerName: inbound ? supplier : 'V12 buyer', location,
      items: [{ itemId, quantity, unitPrice, location, ...line }],
    } as Parameters<typeof DocumentService.createDocument>[0]);
  };
  const transfer = async (date: string, itemId: number, quantity: number) => {
    const res = await admin.post('/api/inventory/transfer', { itemId, fromLocation: main.code, toLocation: second.code, quantity, date });
    if (res.status !== 200) throw new Error(`transfer answered ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
  };
  const approve = (ids: number[]) => orm.update(journalVouchers).set({ status: 'approved' }).where(inArray(journalVouchers.sourceDocumentId, ids));
  const report = async (asOf: string, more = '', client: { get: typeof admin.get } = admin): Promise<InventoryValueReport> => {
    const res = await client.get(`/api/reports/inventory-value?asOf=${asOf}${more}`);
    if (res.status !== 200) throw new Error(`${asOf}${more} answered ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
    return res.body as InventoryValueReport;
  };
  return { today, day, main, second, newItem, admin, make, transfer, approve, report };
}

export async function runInventoryValueReportTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const daysId = 'reg_inventory_value_of_a_day_v12';
  if (shouldRun(daysId, 'v12', 'reports', 'inventory', 'kardex', 'ledger')) {
    await runCase(results, daysId, 'v12: the stock value of a past day is the Kardex quantity and average cost of that day, and equals the stock accounts of the ledger then', async () => inFiscalSandbox(async () => {
      const { today, day, main, second, newItem, admin, make, transfer, approve, report } = await setup();
      const stone = await newItem('S-1', 'raw_material', CATEGORY.stone);
      const ring = await newItem('P-1', 'product', CATEGORY.ring);
      const first = await make('receipt', day(40), stone, 10, 100);
      const second10 = await make('receipt', day(30), stone, 10, 200);
      await make('production_receipt', day(30), ring, 3, 2_000);
      await make('invoice', day(20), stone, 5, 900);
      await transfer(day(10), stone, 4);
      await approve([first]);

      const [before, start, gap, two, sold, now] = [
        await report(day(41)), await report(day(40)), await report(day(31)), await report(day(30)), await report(day(20)), await report(today),
      ];
      const problems = [
        ...differ('before anything', [before.rows, before.total, Number(before.totals.value), before.warehouses, line(before)], [[], 0, 0, [], [0, 0, 0, 0]]),
        ...differ('first purchase', rowsOf(start), [['S-1', 10, 100, 1_000]]),
        // no movement in the days between: the same stock, nine days without a movement out
        ...differ('days between', [rowsOf(gap), gap.rows[0]?.idleDays], [[['S-1', 10, 100, 1_000]], 9]),
        ...differ('second purchase', rowsOf(two), [['P-1', 3, 2_000, 6_000], ['S-1', 20, 150, 3_000]]),
        ...differ('after the sale', rowsOf(sold), [['P-1', 3, 2_000, 6_000], ['S-1', 15, 150, 2_250]]),
        ...differ('today', rowsOf(now), [['P-1', 3, 2_000, 6_000], ['S-1', 15, 150, 2_250]]),
        ...differ('total', [Number(two.totals.value), Number(now.totals.value), now.totals.itemCount], [9_000, 8_250, 2]),
        ...differ('ledger of the days', [line(start), line(two), line(sold), line(now)], [[1_000, 0, 0, 0], [1_000, 8_000, 0, 0], [1_000, 7_250, 0, 0], [1_000, 7_250, 0, 0]]),
        ...differ('stone today', now.rows[1] && [now.rows[1].lastOut, now.rows[1].idleDays, now.rows[1].firstIn, now.rows[1].lastCost?.kind, now.rows[1].lastCost?.date],
          [day(20), 20, day(40), 'purchase', day(30)]),
        ...differ('ring today', now.rows[0] && [now.rows[0].lastOut, now.rows[0].idleDays, now.rows[0].lastCost?.kind], [null, 30, 'production']),
        ...differ('warehouses', now.warehouses.map(w => [w.code, w.itemCount, Number(w.value)]), [[main.code, 2, 7_650], [second.code, 1, 600]]),
        ...differ('warehouses before the transfer', sold.warehouses.map(w => w.code), [main.code]),
        ...differ('stone by warehouse', now.rows[1]?.warehouses.map(w => [w.code, Number(w.quantity)]), [[main.code, 11], [second.code, 4]]),
      ];
      const one = await report(today, `&warehouse=${encodeURIComponent(second.code)}`);
      problems.push(...differ('one warehouse', [rowsOf(one), Number(one.totals.value), one.ledger, one.workInProgress, one.ledgerUnavailable, one.warehouses.length],
        [[['S-1', 4, 150, 600]], 600, null, null, 'filtered', 2]));
      const empty = await report(day(20), `&warehouse=${encodeURIComponent(second.code)}`);
      problems.push(...differ('a warehouse that is empty on that day', [empty.rows, empty.warehouse], [[], { code: second.code, name: second.name }]));

      // the Kardex window of the item says the same at the end of each day, and the item's card says the same today
      const kardex = (await admin.get(`/api/inventory/item-kardex/${stone}`)).body as { entries: Array<{ date: string; runningBalance: number; runningWac: number }> };
      for (const [name, asOf, got] of [['first', day(40), start], ['second', day(30), two], ['sale', day(20), sold], ['today', today, now]] as const) {
        const last = kardex.entries.filter(e => e.date.slice(0, 10) <= asOf).at(-1);
        const row = got.rows.find(r => r.itemId === stone);
        problems.push(...differ(`Kardex window, ${name}`, row && [Number(row.quantity), Number(row.unitCost)], last && [last.runningBalance, last.runningWac]));
      }
      // donated goods enter at the cost the item has: more stock, the same cost, and the purchase stays its source
      await make('receipt', day(8), ring, 1, 0, { donated: true });
      const given = (await report(today)).rows.find(r => r.itemId === ring);
      problems.push(...differ('donated goods', given && [Number(given.quantity), Number(given.unitCost), given.lastCost?.kind, given.lastCost?.date], [4, 2_000, 'production', day(30)]));

      const [card] = await orm.select({ stock: items.currentStock, wac: items.weightedAverageCost }).from(items).where(eq(items.id, stone));
      problems.push(...differ('the card of the item', [Number(card.stock), Number(card.wac)], [15, 150]));

      // the second purchase was 140, not 200: 600 less, of which the 5 sold of the 20 take 150 and the stock 450
      const sheet = (await admin.get(`/api/documents/${second10}/price-corrections`)).body as PurchaseCorrectionSheet;
      const corrected = await admin.post(`/api/documents/${second10}/price-corrections`, {
        version: sheet.version, date: day(5), reason: 'the supplier sent another price', lines: [{ documentItemId: sheet.lines[0]?.documentItemId, unitPrice: 140, discount: 0 }],
      });
      if (corrected.status !== 201) problems.push(`the price correction answered ${corrected.status}: ${JSON.stringify(corrected.body).slice(0, 200)}`);
      const [eve, since] = [await report(day(6)), await report(day(5))];
      const stoneSince = since.rows.find(r => r.itemId === stone);
      problems.push(
        ...differ('stone before the correction', rowOf(eve, 'S-1'), ['S-1', 15, 150, 2_250]),
        ...differ('stone from its day on', [rowOf(since, 'S-1'), stoneSince?.lastCost?.kind, stoneSince?.lastCost?.date, stoneSince?.lastOut], [['S-1', 15, 120, 1_800], 'price_correction', day(5), day(20)]),
        ...differ('ledger around the correction', [line(eve)?.slice(2), line(since)?.slice(2)], [[0, 0], [0, 0]]),
      );
      assertNoProblems(problems);
      return 'S-1 is 10 x 100, 20 x 150 and 15 x 150 on its days; every day equals the ledger and the Kardex window';
    }));
  }

  const voidId = 'reg_inventory_value_void_and_ledger_v12';
  if (shouldRun(voidId, 'v12', 'reports', 'inventory', 'kardex', 'ledger', 'void', 'fiscal')) {
    await runCase(results, voidId, 'v12: a receipt entered again after a void counts once on its own day, and the ledger line names the voided one, a manual voucher and work in progress', async () => inFiscalSandbox(async () => {
      const { today, day, newItem, make, approve, report } = await setup();
      const then = day(40);
      const stone = await newItem('S-1', 'raw_material', CATEGORY.stone);
      const bead = await newItem('B-1', 'raw_material', CATEGORY.bead);
      const keep = await make('receipt', then, bead, 2, 50);
      const wrong = await make('receipt', then, stone, 10, 500);
      await DocumentService.deleteDocument(wrong, 'v12');
      await make('receipt', then, stone, 10, 100);
      const again = await report(then);
      const problems = [
        ...differ('entered again', [rowsOf(again), line(again)], [[['S-1', 10, 100, 1_000], ['B-1', 2, 50, 100]], [0, 1_100, 0, 0]]),
        ...differ('entered again, today', [rowsOf(await report(today)), line(await report(today))], [[['S-1', 10, 100, 1_000], ['B-1', 2, 50, 100]], [0, 1_100, 0, 0]]),
      ];

      // the voucher of an approved receipt stays in the ledger of its day and is reversed on the day of the void
      const approved = await make('receipt', then, bead, 3, 300);
      await approve([keep, approved]);
      problems.push(...differ('before the void', [rowOf(await report(then), 'B-1'), line(await report(then))], [['B-1', 5, 200, 1_000], [1_000, 1_000, 0, 0]]));
      await DocumentService.deleteDocument(approved, 'v12');
      const past = await report(then);
      const now = await report(today);
      problems.push(
        ...differ('voided later', [rowOf(past, 'B-1'), line(past), past.ledger?.voided.rows.map(r => [r.type, Number(r.ledger), r.date, r.voidedOn])],
          [['B-1', 2, 50, 100], [1_000, 1_000, -900, 0], [['receipt', 900, then, today]]]),
        ...differ('voided by today', [rowOf(now, 'B-1'), now.ledger?.voided.rows.length, Number(now.ledger?.difference)], [['B-1', 2, 50, 100], 0, 0]),
      );

      // a sale between a wrong receipt and its void went out at the average with that receipt: the rest of the difference
      const pearl = await newItem('C-1', 'raw_material', CATEGORY.bead);
      const right = await make('receipt', day(30), pearl, 10, 100);
      const mistake = await make('receipt', day(25), pearl, 10, 500);
      const sale = await make('invoice', day(20), pearl, 5, 900);
      await approve([right, mistake, sale]);
      const seen = await report(day(10));
      await DocumentService.deleteDocument(mistake, 'v12');
      const after = await report(day(10));
      const todayAfter = await report(today);
      problems.push(
        ...differ('before that void', [rowOf(seen, 'C-1'), Number(seen.ledger?.unexplained)], [['C-1', 15, 300, 4_500], 0]),
        ...differ('after that void', [rowOf(after, 'C-1'), after.ledger?.voided.rows.map(r => Number(r.ledger)).sort((a, b) => a - b), Number(after.ledger?.unexplained)],
          [['C-1', 5, 100, 500], [900, 5_000], 1_000]),
        ...differ('today after that void', [rowOf(todayAfter, 'C-1'), Number(todayAfter.ledger?.difference)], [['C-1', 5, 300, 1_500], 0]),
      );

      // a manual voucher on a stock account is no movement; materials that left for production stand apart
      const acc = await accountIdsByCode('1001', '1401', '1402');
      await postApproved(then, acc['1401'], acc['1001'], 70, 'V12 manual stock value');
      await postApproved(then, acc['1402'], acc['1001'], 45, 'V12 manual work in progress');
      const manual = await report(then);
      problems.push(...differ('manual voucher', [line(manual), Number(manual.workInProgress?.total), manual.workInProgress?.account.code, manual.ledger?.accounts.map(a => a.code)],
        [[1_070, 1_000, -970, -70], 45, '1402', ['1401']]));

      // closing the year on that day empties the accounts and the opening of the next day brings them back: both days keep the stock
      const closing = await postApproved(then, acc['1001'], acc['1401'], 1_000, 'V12 closing');
      await orm.update(journalVouchers).set({ voucherType: 'closing', sourceFiscalYear: 1404 }).where(eq(journalVouchers.id, closing));
      const opening = await postApproved(shift(then, 1), acc['1401'], acc['1001'], 1_000, 'V12 opening');
      await orm.update(journalVouchers).set({ voucherType: 'opening', sourceFiscalYear: 1405 }).where(eq(journalVouchers.id, opening));
      problems.push(...differ('closed year', [line(await report(then)), line(await report(shift(then, 1)))], [[1_070, 1_000, -970, -70], [1_070, 1_000, -970, -70]]));
      assertNoProblems(problems);
      return 'the receipt entered again is 10 x 100 on its day; the voided one stands with 900 in the ledger, the manual voucher with 70';
    }));
  }

  const listId = 'reg_inventory_value_list_and_access_v12';
  if (shouldRun(listId, 'v12', 'reports', 'inventory', 'permission', 'paging')) {
    await runCase(results, listId, 'v12: the stock value list is filtered, sorted and paged on the server, keeps an item deleted later, and needs its own key', async () => inFiscalSandbox(async () => {
      const { today, day, second, newItem, admin, make, report } = await setup();
      const old = await newItem('A-1', 'product', CATEGORY.necklace);
      const busy = await newItem('A-2', 'product', CATEGORY.necklace);
      const gone = await newItem('A-3', 'product', CATEGORY.bracelet);
      await make('receipt', day(100), old, 1, 700);
      await make('receipt', day(100), busy, 10, 90);
      await make('receipt', day(60), gone, 2, 400);
      await make('invoice', day(40), busy, 2, 500);
      await make('invoice', day(20), gone, 2, 900);
      await orm.update(items).set({ isDeleted: 1 }).where(eq(items.id, gone));

      const codes = (r: InventoryValueReport) => r.rows.map(row => row.code).join(',');
      const past = await report(day(30));
      const problems = [
        ...differ('a deleted item on a day it had stock', past.rows.map(r => [r.code, Number(r.value), r.deleted]), [['A-3', 800, true], ['A-2', 720, false], ['A-1', 700, false]]),
        ...differ('today without it', codes(await report(today)), 'A-2,A-1'),
        ...differ('by code', codes(await report(day(30), '&sort=code')), 'A-1,A-2,A-3'),
        ...differ('by idle days', (await report(day(30), '&sort=idle')).rows.map(r => [r.code, r.idleDays]), [['A-1', 70], ['A-3', 30], ['A-2', 10]]),
        ...differ('idle for 90 days', codes(await report(today, '&idle=90')), 'A-1'),
        ...differ('idle for 30 days', codes(await report(today, '&idle=30')), 'A-2,A-1'),
        ...differ('one category', codes(await report(day(30), `&category=${encodeURIComponent(CATEGORY.bracelet)}`)), 'A-3'),
      ];
      // the card of an item with another cost than the Kardex makes is counted in the list of today only
      await orm.update(items).set({ weightedAverageCost: money(130) }).where(eq(items.id, busy));
      problems.push(...differ('another cost on the card', [(await report(today)).totals.costDiffers, (await report(day(1))).totals.costDiffers], [1, 0]));
      await orm.update(items).set({ weightedAverageCost: money(90) }).where(eq(items.id, busy));
      problems.push(...differ('the same cost on the card', (await report(today)).totals.costDiffers, 0));
      // a balance below zero in one place is named though another place makes up for it (old rows only)
      const [far] = await orm.insert(transactions).values({ itemId: busy, type: 'out', quantity: '3', unitPrice: '90', totalPrice: '270', date: `${day(5)} 10:00:00`, documentType: 'remittance', location: second.code } as never).returning({ id: transactions.id });
      problems.push(...differ('below zero in one place', [(await report(today)).totals.negative, rowOf(await report(today), 'A-2')], [1, ['A-2', 5, 90, 450]]));
      await orm.update(transactions).set({ isDeleted: 1 }).where(eq(transactions.id, far.id));

      const page = await report(day(30), '&limit=1&page=2');
      const past3 = await report(day(30), '&limit=2&page=9');
      const all = await report(day(30), '&limit=1&page=2&export=true');
      problems.push(
        ...differ('second page', [codes(page), page.total, page.page, page.limit, Number(page.totals.value)], ['A-2', 3, 2, 1, 2_220]),
        ...differ('a page past the end is the last one', [codes(past3), past3.page, past3.total], ['A-1', 2, 3]),
        ...differ('every row', [codes(all), all.total, all.page], ['A-3,A-2,A-1', 3, 1]),
      );

      const reader = await sandboxClientWith(['reports.inventory_value']);
      const accountant = await sandboxClientWith(['reports.inventory_value', 'accounting.reports']);
      const other = await sandboxClientWith(['reports.view', 'reports.purchases', 'warehouse.view', 'products.view', 'accounting.reports']);
      const plain = await report(today, '', reader);
      const status = async (url: string, client = admin as { get: typeof admin.get }) => {
        const res = await client.get(`/api/reports/inventory-value${url}`);
        return [res.status, (res.body as { code?: string }).code ?? null];
      };
      problems.push(
        ...differ('with the key alone', [codes(plain), plain.ledger, plain.workInProgress, plain.ledgerUnavailable], ['A-2,A-1', null, null, 'no_access']),
        ...differ('with a key of the ledger', (await report(today, '', accountant)).ledger?.reportNet, '1420'),
        ...differ('without the key', (await status('', other))[0], 403),
        ...differ('a day to come', await status(`?asOf=${shift(today, 1)}`), [422, 'INVENTORY_VALUE_FUTURE_DATE']),
        ...differ('no such warehouse', await status('?warehouse=NOPE'), [422, 'INVENTORY_VALUE_WAREHOUSE_UNKNOWN']),
        ...differ('refused queries', [(await status('?idle=7'))[0], (await status('?sort=name'))[0], (await status('?itemId=1'))[0]], [400, 400, 400]),
      );
      assertNoProblems(problems);
      return 'A-3 is on the list of its days though deleted later; the key alone gives the list without the line of the ledger';
    }));
  }

  return results;
}
