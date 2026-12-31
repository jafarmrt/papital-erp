import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { StockImportResult } from '../../lib/historyImport/stockHistoryImport.js';
import { TRANSFER_MAX_LINES, warehouseGoodsUrl, type RecordedTransfer, type WarehouseGoodsAnswer } from '../../lib/inventory/warehouseTransfer.js';
import { itemSalePricesUrl, priceInList, type ItemSalePrices } from '../../lib/items/pricingPage.js';
import { brief } from './documentEntryTests.js';
import { costSetup } from './purchaseCostV12Tests.js';
import { getOk, itemNow, type Q } from './purchaseCorrectionV12Tests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12 (request 10): a warehouse of its own for each event, through the real Express routes on PostgreSQL: many goods on one
 * transfer that is recorded and voided whole, all that is left sent back, the prices of its print, and the Excel rows.
 */
export async function runEventWarehouseTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_event_transfer_many_goods_v12',
      'v12: 70 goods go to an event on one transfer with one number, total stock and average cost unchanged; 30 are sold there, the 40 left come back on one transfer, the event warehouse is empty and each item went down once',
      ['event_warehouse', 'transfer', 'inventory'], manyGoodsCase],
    ['reg_event_transfer_whole_or_none_v12',
      'v12: a transfer with a short item is refused whole and names every short item; the same item on two lines counts together; a void brings every line back, and is refused whole when one item was sold',
      ['event_warehouse', 'transfer', 'void', 'inventory'], wholeOrNoneCase],
    ['reg_event_warehouse_goods_v12',
      'v12: what is left in a warehouse is listed with what proformas hold of it, and that much can be moved; the list and the transfer need the transfer permission, and the sale prices of a print their own',
      ['event_warehouse', 'transfer', 'reservation', 'permission', 'pricing'], goodsCase],
    ['reg_event_import_v12',
      'v12: in the stock import the transfer rows of one day, two warehouses and one number are one transfer, going and coming back; the sold goods leave the warehouse of their row; a display transfer stays one document a row',
      ['event_warehouse', 'transfer', 'history_import', 'inventory'], importCase],
  ]);
}

async function eventSetup(h: Harness, wrong: string[]) {
  const base = await costSetup(h, wrong);
  const { s } = base;
  const { createTestWarehouse } = await import('../fixtures/factories.js');
  const event = String((await createTestWarehouse({ name: `event ${h.tag}` })).code);
  const main = s.f.wh;
  const items = async (count: number) => {
    const ids: number[] = [];
    for (let i = 0; i < count; i++) ids.push(await s.item('product'));
    return ids;
  };
  const send = (from: string, to: string, lines: Q[], more: Q = {}, session = h.admin) => (
    h.post('/api/inventory/transfer', { fromLocation: from, toLocation: to, date: s.f.today, lines, ...more }, session));
  return {
    ...base, main, event, items, send,
    transfer: async (from: string, to: string, lines: Q[], more: Q = {}): Promise<RecordedTransfer> => {
      const res = await send(from, to, lines, more);
      if (res.status !== 200) throw new Error(`the transfer answered ${brief(res)}`);
      return (res.body as { data: RecordedTransfer }).data;
    },
    goods: (warehouse: string) => getOk<WarehouseGoodsAnswer>(h, `/api${warehouseGoodsUrl(warehouse)}`),
    /** what the warehouse holds of the items, in their order */
    held: async (warehouse: string, ids: number[]) => Promise.all(ids.map(id => s.f.stock(id, warehouse))),
    stockAndCost: async (ids: number[]) => JSON.stringify(await Promise.all(ids.map(id => itemNow(h, id)))),
    transfers: async () => Number((await h.q(`SELECT count(*)::int AS n FROM documents WHERE type = 'transfer' AND is_deleted = 0`))[0].n),
    rowsOf: async (documentId: number) => (await h.q(
      `SELECT (SELECT count(*)::int FROM document_items WHERE document_id = $1 AND is_deleted = 0) AS lines,
              (SELECT count(*)::int FROM transactions WHERE document_id = $1 AND is_deleted = 0 AND reversal_of_id IS NULL AND type = 'out') AS out,
              (SELECT count(*)::int FROM transactions WHERE document_id = $1 AND is_deleted = 0 AND reversal_of_id IS NULL AND type = 'in') AS "in",
              (SELECT count(DISTINCT document_ref)::int FROM transactions WHERE document_id = $1 AND is_deleted = 0 AND reversal_of_id IS NULL) AS numbers`, [documentId]))[0],
  };
}

const total = (numbers: number[]) => numbers.reduce((sum, n) => sum + n, 0);

async function manyGoodsCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, main, event, items, transfer, goods, held, stockAndCost, transfers, rowsOf } = await eventSetup(h, wrong);
  const ids = await items(70);
  await s.post('receipt', ids.map((itemId, i) => ({ itemId, quantity: 3, unit_price: 1000 + i })));
  const [before, count] = [await stockAndCost(ids), await transfers()];
  const audits = async () => Number((await h.q(`SELECT count(*)::int AS n FROM activity_logs WHERE entity = 'حواله انتقال انبار'`))[0].n);
  const logged = await audits();
  const out = await transfer(main, event, ids.map(itemId => ({ itemId, quantity: 1 })), { notes: 'to the event' });
  is('documents made', await transfers() - count, 1);
  is('its rows', JSON.stringify(await rowsOf(out.transferDocId)), JSON.stringify({ lines: 70, out: 70, in: 70, numbers: 1 }));
  is('activity rows', await audits() - logged, 1);
  is('stock and cost after the transfer', await stockAndCost(ids), before);
  is('the event holds', total(await held(event, ids)), 70);
  is('the main warehouse holds', total(await held(main, ids)), 140);

  await s.post('invoice', ids.slice(0, 30).map(itemId => ({ itemId, quantity: 1, unit_price: 5000, location: event })));
  const left = await goods(event);
  is('what is left', JSON.stringify([left.total, left.data.map(g => g.id).sort((a, b) => a - b).join() === ids.slice(30).join(), left.data.every(g => g.stock === 1 && g.movable === 1 && g.reserved === 0)]), JSON.stringify([40, true, true]));
  await transfer(event, main, left.data.map(g => ({ itemId: g.id, quantity: g.movable })));
  is('the event at the end', total(await held(event, ids)), 0);
  is('its list at the end', (await goods(event)).total, 0);
  is('the sold goods', JSON.stringify([...new Set(await held(main, ids.slice(0, 30)))]), '[2]');
  is('the goods that came back', JSON.stringify([...new Set(await held(main, ids.slice(30)))]), '[3]');
  is('average costs', JSON.stringify((await Promise.all(ids.map(id => itemNow(h, id)))).map(text => text.split(' x ')[1])), JSON.stringify(ids.map((_, i) => String(1000 + i))));
  wrong.push(...await s.problems('after the event'));
  return '70 went on one transfer, 30 were sold, 40 came back, and the event warehouse is empty';
}

async function wholeOrNoneCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, main, event, items, send, transfer, held, transfers, rowsOf, undo } = await eventSetup(h, wrong);
  const ids = await items(4);
  const [a, b, c, d] = ids;
  await s.post('receipt', ids.map(itemId => ({ itemId, quantity: 10, unit_price: 1000 })));
  const codes = new Map((await h.q('SELECT id, code FROM items WHERE id = ANY($1)', [ids])).map(r => [Number(r.id), String(r.code)]));
  const nextRef = async () => (await getOk<Q>(h, '/api/documents/next-ref?type=transfer')).nextRef;
  const [count, number] = [await transfers(), await nextRef()];
  const refused = async (what: string, expected: string, lines: Q[], more: Q = {}) => {
    const res = await send(main, event, lines, more);
    is(what, `${res.status} ${(res.body as Q).code ?? ''}`.trim(), expected);
    return String((res.body as Q).error ?? (res.body as Q).message ?? '');
  };
  const text = await refused('two short items of four', '400 INSUFFICIENT_STOCK', [{ itemId: a, quantity: 1 }, { itemId: b, quantity: 11 }, { itemId: c, quantity: 2 }, { itemId: d, quantity: 12 }]);
  is('the named items', JSON.stringify(ids.map(id => text.includes(String(codes.get(id))))), '[false,true,false,true]');
  await refused('one item twice, together too much', '400 INSUFFICIENT_STOCK', [{ itemId: a, quantity: 6 }, { itemId: a, quantity: 5 }]);
  const statusOf = async (lines: Q[], more: Q = {}) => (await send(main, event, lines, more)).status;
  is('no goods', await statusOf([]), 400);
  is('a zero quantity', await statusOf([{ itemId: a, quantity: 1 }, { itemId: b, quantity: 0 }]), 400);
  is('too many goods', await statusOf(Array.from({ length: TRANSFER_MAX_LINES + 1 }, () => ({ itemId: a, quantity: 0.001 }))), 400);
  is('an unknown item', await statusOf([{ itemId: a, quantity: 1 }, { itemId: 2_000_000_000, quantity: 1 }]), 404);
  is('one warehouse', await statusOf([{ itemId: a, quantity: 1 }], { toLocation: main }), 400);
  is('after the refusals', JSON.stringify([await transfers() - count, await nextRef() === number, await held(main, ids), await held(event, ids)]), JSON.stringify([0, true, [10, 10, 10, 10], [0, 0, 0, 0]]));

  const twice = await transfer(main, event, [{ itemId: a, quantity: 6 }, { itemId: a, quantity: 4 }, { itemId: b, quantity: 2.5 }]);
  is('two lines of one item', JSON.stringify([await held(main, [a, b]), await held(event, [a, b])]), JSON.stringify([[0, 7.5], [10, 2.5]]));
  await undo('voiding it', twice.transferDocId);
  is('after the void', JSON.stringify([await held(main, ids), await held(event, ids), await rowsOf(twice.transferDocId)]), JSON.stringify([[10, 10, 10, 10], [0, 0, 0, 0], { lines: 0, out: 0, in: 0, numbers: 0 }]));

  const sent = await transfer(main, event, ids.map(itemId => ({ itemId, quantity: 5 })));
  const sale = await s.post('invoice', [{ itemId: c, quantity: 1, unit_price: 5000, location: event }]);
  const voided = await h.del(`/api/documents/${sent.transferDocId}`);
  if (voided.status < 400) wrong.push(`voiding a transfer whose goods were sold answered ${brief(voided)}`);
  is('after the refused void', JSON.stringify([await held(event, ids), Number((await rowsOf(sent.transferDocId)).lines)]), JSON.stringify([[5, 5, 4, 5], 4]));
  await undo('voiding the sale', sale);
  await undo('voiding the transfer then', sent.transferDocId);
  is('at the end', JSON.stringify(await held(main, ids)), '[10,10,10,10]');
  // two clicks at once on the last goods: one transfer goes through
  const both = await Promise.all([1, 2].map(() => send(main, event, ids.map(itemId => ({ itemId, quantity: 6 })))));
  is('two at once', both.map(r => r.status).sort().join(), '200,400');
  is('what they moved', JSON.stringify(await held(event, ids)), '[6,6,6,6]');
  wrong.push(...await s.problems('after the transfers'));
  return 'a transfer was recorded, refused and voided only as a whole';
}

async function goodsCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, ok, main, event, items, send, transfer, goods, held, refused } = await eventSetup(h, wrong);
  const ids = await items(3);
  const [a, b, c] = ids;
  await s.post('receipt', ids.map(itemId => ({ itemId, quantity: 10, unit_price: 1000 })));
  await transfer(main, event, ids.map(itemId => ({ itemId, quantity: 4 })));
  const line = (itemId: number, quantity: number, location: string) => ({ itemId, quantity, unit_price: 5000, location });
  await ok('the proforma', h.post('/api/documents', s.f.doc('invoice', 'proforma', [line(a, 3, event), line(b, 4, event), line(c, 2, main)])));
  const listed = (await goods(event)).data;
  is('the list', JSON.stringify(ids.map(id => { const g = listed.find(x => x.id === id); return [g?.stock, g?.reserved, g?.movable]; })), JSON.stringify([[4, 3, 1], [4, 4, 0], [4, 0, 4]]));
  await refused('taking the reserved goods', '409 TRANSFER_BREAKS_RESERVATION', send(event, main, [{ itemId: c, quantity: 4 }, { itemId: a, quantity: 2 }]));
  is('after the refusal', JSON.stringify(await held(event, ids)), '[4,4,4]');
  await transfer(event, main, listed.filter(g => g.movable > 0).map(g => ({ itemId: g.id, quantity: g.movable })));
  is('after the return', JSON.stringify(await held(event, ids)), '[3,4,0]');
  is('an unknown warehouse', (await h.get(`/api${warehouseGoodsUrl('no such warehouse')}`)).status, 422);

  // the sale prices of the print: the configured lists, the newest price of each, for whoever may read a sale price
  const { ItemPricingService } = await import('../../services/items/itemPricing.service.js');
  const [list] = await ItemPricingService.getPricingStrategies();
  await ok('an earlier price', h.post(`/api/items/${a}/prices`, { title: list, price: 100, currency: 'IRR' }));
  await ok('its price', h.post(`/api/items/${a}/prices`, { title: list, price: 250_000, currency: 'IRR' }));
  await ok('a euro price', h.post(`/api/items/${b}/prices`, { title: list, price: '12.345', currency: 'EUR' }));
  const sale = await getOk<ItemSalePrices>(h, `/api${itemSalePricesUrl(ids)}`);
  is('the prices', JSON.stringify(ids.map(id => { const p = priceInList(sale.prices, id, list); return p ? [Number(p.price), p.currency] : null; })), JSON.stringify([[250_000, 'IRR'], [12.345, 'EUR'], null]));
  is('the first list', sale.strategies.length > 0 && priceInList(sale.prices, a, sale.strategies[0]) !== undefined, true);

  const [keeper, seller, viewer] = [await h.sessionWith(['warehouse.transfer']), await h.sessionWith(['documents.create']), await h.sessionWith(['audit.view'])];
  const statuses = async (session: typeof keeper) => [
    (await h.get(`/api${warehouseGoodsUrl(event)}`, session)).status,
    (await send(main, event, [{ itemId: c, quantity: 1 }], {}, session)).status,
    (await h.get(`/api${itemSalePricesUrl(ids)}`, session)).status,
  ].join();
  is('the keeper of the stock', await statuses(keeper), '200,200,403');
  is('the seller', await statuses(seller), '403,403,200');
  is('who only sees the counts', await statuses(viewer), '403,403,403');
  wrong.push(...await s.problems('after the return'));
  return 'the list left what proformas hold, and every read and write asked for its own permission';
}

async function importCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, main, event, items, held, stockAndCost } = await eventSetup(h, wrong);
  const ids = await items(5);
  await s.post('receipt', ids.map(itemId => ({ itemId, quantity: 10, unit_price: 1000 })));
  const codes = await Promise.all(ids.map(async id => String((await h.q('SELECT code FROM items WHERE id = $1', [id]))[0].code)));
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const customerId = Number((await createTestCustomer({ partyType: 'customer' })).id);
  const run = async (rows: Q[], commit: boolean) => {
    const body = (await h.post('/api/inventory/history-import', { commit, rows })).body as Q;
    return (body.code === 'HISTORY_IMPORT_NOT_POSTED' ? body.details : body) as StockImportResult;
  };
  const text = (r: StockImportResult) => r.rows.map(x => `${x.sheet}${x.rowNo} ${x.status}${x.message ? ` ${x.message}` : ''}`).join(' | ');
  const move = (rowNo: number, item: number, quantity: string, more: Q = {}) => ({
    sheet: 'O', rowNo, kind: 'transfer', date: s.f.today, itemCode: codes[item], quantity, warehouse: main, toWarehouse: event, together: true, slipRef: '1', ...more,
  });
  const back = { warehouse: event, toWarehouse: main, slipRef: '2' };
  const sold = (rowNo: number, item: number, quantity: string, more: Q = {}) => ({
    sheet: 'S', rowNo, kind: 'sale', date: s.f.today, itemCode: codes[item], quantity, unitPrice: '5000', invoiceRef: '900', customerId, warehouse: event, ...more,
  });
  const before = await stockAndCost(ids);
  const going = [0, 1, 2, 3].map(i => move(i + 2, i, '5'));

  const short = await run([...going.slice(0, 3), move(5, 3, '11')], true);
  is('a short row', `${short.committed} ${short.errorCount} ${new Set(short.rows.map(r => r.message)).size} ${short.rows[0].message?.includes(codes[3])} ${short.rows[0].message?.includes(codes[0])}`, 'false 4 1 true false');
  is('nothing moved', total(await held(event, ids)), 0);

  // going, the sale of the event with one line that names no warehouse (the main one, though the first line is of the event), and coming back, in one file and one day
  const rows = [...going, sold(2, 0, '5'), sold(3, 1, '2'), sold(4, 4, '1', { warehouse: null }), move(9, 1, '3', back), move(10, 2, '5', back), move(11, 3, '5', back),
    move(12, 4, '1', { together: undefined, slipRef: '' }), move(13, 3, '1', { together: undefined, slipRef: '' })];
  const preview = await run(rows, false);
  is('the preview', `${preview.committed} ${preview.okCount} ${preview.errorCount}`, `false ${rows.length} 0`);
  is('the preview moved nothing', await stockAndCost(ids), before);
  const posted = await run(rows, true);
  if (!posted.committed) wrong.push(`the post read ${text(posted)}`);
  const made = (rowNos: number[], sheet = 'O') => new Set(posted.rows.filter(r => r.sheet === sheet && rowNos.includes(r.rowNo)).map(r => r.created?.[0])).size;
  is('documents: going, back, two to the display, one invoice', JSON.stringify([made([2, 3, 4, 5]), made([9, 10, 11]), made([12, 13]), made([2, 3, 4], 'S'), made([2, 9, 12, 13])]), '[1,1,2,1,4]');
  is('the event', JSON.stringify(await held(event, ids)), '[0,0,0,1,1]');
  is('the main warehouse', JSON.stringify(await held(main, ids)), '[5,8,10,9,8]');
  const lines = await h.q(`SELECT di.location, count(*)::int AS n FROM document_items di JOIN documents d ON d.id = di.document_id WHERE d.type = 'invoice' AND di.item_id = ANY($1) GROUP BY 1 ORDER BY 2`, [ids]);
  is('warehouses of the invoice', JSON.stringify(lines.map(l => [l.location === event ? 'event' : l.location === main ? 'main' : l.location, l.n])), JSON.stringify([['main', 1], ['event', 2]]));
  is('the same rows again', (await run(rows, false)).duplicateCount, rows.length);
  const many = await run([...Array.from({ length: 30 }, (_, i) => move(i + 2, 0, i === 29 ? '9' : '0.1', { slipRef: '7' }))], false);
  is('rows of a long refused transfer', String(many.rows[0].message).length < 500, true);
  wrong.push(...await s.problems('after the import'));
  return 'the rows of an event were one transfer each way, and its sales left its own warehouse';
}
