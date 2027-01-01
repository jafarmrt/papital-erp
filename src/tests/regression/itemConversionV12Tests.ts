import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { StockImportResult } from '../../lib/historyImport/stockHistoryImport.js';
import { costSetup } from './purchaseCostV12Tests.js';
import { correct, getOk, itemNow, type Q } from './purchaseCorrectionV12Tests.js';
import { postDoc, runReservationCases } from './stockReservationTests.js';

/**
 * v12: conversion of goods («تبدیل کالا»), through the real Express routes on PostgreSQL: the consumed goods leave and the made
 * ones come in at the same cost, in one document with one draft voucher. After every step the stock value equals the ledger,
 * the Kardex replay gives the same averages and every voucher balances (`invariantProblems`).
 */
export async function runItemConversionTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_item_conversion_cost_v12',
      'v12: a conversion moves the cost of the consumed goods to the made ones, by quantity or by the user\'s shares, with an extra cost, in one document and one draft voucher',
      ['item_conversion', 'inventory', 'documents'], costCase],
    ['reg_item_conversion_refusals_v12',
      'v12: a conversion is recorded whole or not at all: short stock, an item on both sides, wrong shares, an empty side, a missing key and a closed way through POST /documents',
      ['item_conversion', 'permission', 'documents'], refusalsCase],
    ['reg_item_conversion_void_v12',
      'v12: voiding a conversion brings both sides back, and is refused once the made goods were sold or used; a corrected purchase price of the consumed goods stays off them',
      ['item_conversion', 'inventory', 'purchase_correction'], voidCase],
    ['reg_item_conversion_import_v12',
      'v12: conversion rows of the two warehouse sheets with one number and one day are one conversion; without a side, or with a refused row, nothing of it is taken',
      ['item_conversion', 'history_import', 'inventory'], importCase],
    ['reg_item_conversion_warehouses_v12',
      'v12: each line of a conversion moves in its own warehouse and comes back there; goods a proforma holds are not consumed; the items are locked in one order before anything is read',
      ['item_conversion', 'inventory', 'reservation'], warehousesCase],
    ['reg_item_conversion_import_order_v12',
      'v12: imported conversions of one day run before the move to the display and one after the other whatever their order in the sheets; one recorded the old way is found as a duplicate',
      ['item_conversion', 'history_import', 'inventory'], importOrderCase],
  ]);
}

const URL = '/api/documents/conversions';
const EXTRA = 'unassignedConsumption';

interface Conversion { documentId: number; refNumber: string; totalCost: string }

async function conversionSetup(h: Harness, wrong: string[]) {
  const base = await costSetup(h, wrong);
  const { s } = base;
  const { AccountMappingService } = await import('../../services/accounting/accountMapping.service.js');
  const [raw, finished, consumption] = await Promise.all([
    AccountMappingService.getInventoryRawMaterialsAccount(), AccountMappingService.getInventoryFinishedGoodsAccount(), AccountMappingService.getUnassignedConsumptionAccount(),
  ]);
  const accounts = { raw: String(raw?.code), finished: String(finished?.code), [EXTRA]: String(consumption?.code) };
  const send = (consumed: Q[], made: Q[], extra: Q = {}, session = h.admin) => h.post(URL, { date: s.f.today, consumed, made, ...extra }, session);
  return {
    ...base, accounts, send,
    convert: async (what: string, consumed: Q[], made: Q[], extra: Q = {}) => {
      const res = await send(consumed, made, extra);
      await base.ok(what, Promise.resolve(res));
      return res.body as unknown as Conversion;
    },
    /** the live rows of the document's voucher, as «code debit/credit» */
    voucherOf: async (documentId: number) => (await h.q(
      `SELECT v.status, a.code, vi.debit::float8 AS debit, vi.credit::float8 AS credit FROM journal_vouchers v JOIN journal_voucher_items vi ON vi.voucher_id = v.id JOIN accounts a ON a.id = vi.account_id
        WHERE v.source_document_id = $1 AND v.is_deleted = 0 AND vi.is_deleted = 0 ORDER BY vi.id`, [documentId])).map(r => `${r.status} ${r.code} ${r.debit}/${r.credit}`),
    counts: async () => JSON.stringify((await h.q(`SELECT (SELECT count(*) FROM documents)::int AS documents, (SELECT count(*) FROM document_items)::int AS lines,
      (SELECT count(*) FROM transactions)::int AS kardex, (SELECT count(*) FROM journal_vouchers)::int AS vouchers`))[0]),
  };
}

async function costCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, books, convert, voucherOf, accounts, codes } = await conversionSetup(h, wrong);
  const [old, made] = [await s.item('product'), await s.item('product')];
  await s.post('receipt', [{ itemId: old, quantity: 5, unit_price: 200 }]);
  const before = await s.balance(accounts.finished);
  const first = await convert('5 at 200 to 10', [{ itemId: old, quantity: 5 }], [{ itemId: made, quantity: 10 }], { notes: 'a new model' });
  await books('of the consumed goods', old, '0 x 200', [[accounts.finished, before], [codes.sale, 0], [codes.count, 0], [accounts[EXTRA], 0]]);
  is('stock of the made goods', await itemNow(h, made), '10 x 100');
  is('voucher', (await voucherOf(first.documentId)).join(), `draft ${accounts.finished} 1000/0,draft ${accounts.finished} 0/1000`);
  const kardex = await h.q(`SELECT item_id AS item, type, quantity::float8 AS quantity, document_type AS kind, document_ref AS ref FROM transactions WHERE document_id = $1 ORDER BY id`, [first.documentId]);
  is('Kardex of both items', JSON.stringify(kardex.map(r => [Number(r.item), r.type, r.quantity, r.kind, r.ref])),
    JSON.stringify([[old, 'out', 5, 'conversion', first.refNumber], [made, 'in', 10, 'conversion', first.refNumber]]));
  const doc = await getOk<Q>(h, `/api/documents/${first.documentId}`);
  is('the document', JSON.stringify([doc.type, doc.status, doc.totalAmount, doc.payableAmount, (doc.items as Q[]).map(l => [l.conversionSide, l.quantity, l.unit_price])]),
    JSON.stringify(['conversion', 'final', 1000, 1000, [['out', 5, 200], ['in', 10, 100]]]));
  const list = await getOk<{ data: Q[] }>(h, '/api/documents?type=conversion&page=1&limit=5');
  // the newest comes first; other tests may have left their own conversions behind it
  is('the list', JSON.stringify(list.data.slice(0, 1).map(d => [d.id, d.totalAmount, d.itemsCount])), JSON.stringify([[first.documentId, 1000, 2]]));
  is('kinds in the list', [...new Set(list.data.map(d => d.type))].join(), 'conversion');
  const audit = await h.q(`SELECT count(*)::int AS n FROM activity_logs WHERE entity_id = $1 AND action = 'CREATE' AND entity LIKE '%تبدیل%'`, [String(first.documentId)]);
  is('rows of the activity log', audit[0]?.n, 1);

  // two materials and an extra cost make two goods, by quantity: raw materials turn into finished goods
  const [m1, m2, g1, g2] = [await s.item(), await s.item(), await s.item('product'), await s.item('product')];
  await s.post('receipt', [{ itemId: m1, quantity: 10, unit_price: 700 }, { itemId: m2, quantity: 4, unit_price: 250 }]);
  const [rawBefore, finishedBefore] = [await s.balance(accounts.raw), await s.balance(accounts.finished)];
  const mixed = await convert('two materials to two goods', [{ itemId: m1, quantity: 7 }, { itemId: m2, quantity: 4 }], [{ itemId: g1, quantity: 3 }, { itemId: g2, quantity: 6 }], { extraCost: '1100' });
  is('cost of the mixed one', mixed.totalCost, '7000');
  is('made by quantity', `${await itemNow(h, g1)}, ${await itemNow(h, g2)}`, '3 x 777.7778, 6 x 777.7778');
  await books('after two materials', m1, '3 x 700', [[accounts.raw, rawBefore - 5900], [accounts.finished, finishedBefore + 7000], [accounts[EXTRA], -1100], [codes.count, 0]]);

  // the user's own shares: 75 and 25 percent, whatever the quantities
  const [g3, g4] = [await s.item('product'), await s.item()];
  await convert('own shares', [{ itemId: m1, quantity: 2 }], [{ itemId: g3, quantity: 1, share: '75' }, { itemId: g4, quantity: 7, share: 25 }]);
  is('made by shares', `${await itemNow(h, g3)}, ${await itemNow(h, g4)}`, '1 x 1050, 7 x 50');
  await books('after the shares', m1, '1 x 700', [[accounts.raw, rawBefore - 5900 - 1050]]);
  return '5 at 200 became 10 at 100 with the stock value unchanged; two materials and an extra cost made two goods, by quantity and by shares';
}

async function refusalsCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, refused, send, counts, convert } = await conversionSetup(h, wrong);
  const [a, b, c, empty] = [await s.item(), await s.item(), await s.item('product'), await s.item()];
  await s.post('receipt', [{ itemId: a, quantity: 5, unit_price: 1000 }, { itemId: b, quantity: 5, unit_price: 1000 }]);
  const before = await counts();
  const from = (itemId: number, quantity: unknown, more: Q = {}) => [{ itemId, quantity, ...more }];
  const short = await send([...from(a, 5), ...from(b, 6)], from(c, 1));
  if (short.status < 400) wrong.push(`a conversion of more than the stock answered ${short.status}`);
  is('stock after the short one', `${await itemNow(h, a)}, ${await itemNow(h, b)}, ${await itemNow(h, c)}`, '5 x 1000, 5 x 1000, 0 x 0');
  const twice = await send([...from(a, 3), ...from(a, 3)], from(c, 1));
  if (twice.status < 400) wrong.push(`two lines that need more than the stock together answered ${twice.status}`);
  const costless = await send(from(empty, 1), from(c, 1));
  if (costless.status < 400) wrong.push(`goods that are not in stock answered ${costless.status}`);
  await refused('an item on both sides', '422 CONVERSION_SAME_ITEM', send(from(a, 1), [...from(c, 1), ...from(a, 1)]));
  await refused('shares that do not add up', '422 CONVERSION_SHARES', send(from(a, 1), [...from(c, 1, { share: 60 }), ...from(empty, 1, { share: 30 })]));
  await refused('a share on one line only', '422 CONVERSION_SHARES', send(from(a, 1), [...from(c, 1, { share: 60 }), ...from(empty, 1)]));
  is('an empty side', (await send(from(a, 1), [])).status, 400);
  is('a negative extra cost', (await send(from(a, 1), from(c, 1), { extraCost: '-1' })).status, 400);
  is('a quantity of zero', (await send(from(a, 0), from(c, 1))).status, 400);
  is('an unknown item', (await send(from(a, 1), from(2_000_000_000, 1))).status, 404);
  is('a share of the cost that rounds to nothing', (await send(from(a, '0.0001'), from(c, 100_000))).status, 422);
  for (const key of ['warehouse.in', 'warehouse.out']) is(`only ${key}`, (await send(from(a, 1), from(c, 1), {}, await h.sessionWith([key, 'documents.view']))).status, 403);
  is('through POST /documents', (await h.post('/api/documents', { docType: 'conversion', status: 'final', refNumber: 'auto', date: s.f.today, items: [{ itemId: a, quantity: 1 }] })).status, 400);
  is('what the refused ones left', await counts(), before);

  const both = await h.sessionWith(['warehouse.in', 'warehouse.out', 'documents.view']);
  is('with both keys', (await send(from(a, 1), from(c, 1), { refNumber: 'C-77' }, both)).status, 200);
  const again = await send(from(a, 1), from(c, 1), { refNumber: 'C-77' });
  if (again.status < 400) wrong.push(`a second conversion with the same number answered ${again.status}`);
  const earlier = await send(from(a, 1), from(c, 1), { date: '2020-01-01' }, both);
  if (earlier.status < 400) wrong.push(`a conversion before the last movement without its key answered ${earlier.status}`);
  await convert('the next one', from(a, 1), from(c, 1));
  wrong.push(...await s.problems('after the refusals'));
  return 'each was refused and left no document, line, Kardex row or voucher';
}

async function voidCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, books, convert, undo, codes, accounts, voucherOf, ok } = await conversionSetup(h, wrong);
  const [old, made] = [await s.item('product'), await s.item('product')];
  const receipt = await s.post('receipt', [{ itemId: old, quantity: 10, unit_price: 3000 }]);
  const value = await s.balance(accounts.finished);
  const first = await convert('the conversion', [{ itemId: old, quantity: 4 }], [{ itemId: made, quantity: 6 }], { extraCost: 600 });
  await undo('voiding it', first.documentId);
  await books('after the void', old, '10 x 3000', [[accounts.finished, value], [accounts[EXTRA], 0], [codes.count, 0]]);
  is('made goods after the void', String(await itemNow(h, made)).split(' ')[0], 0);
  is('voucher after the void', (await voucherOf(first.documentId)).length, 0);

  const second = await convert('the second one', [{ itemId: old, quantity: 4 }], [{ itemId: made, quantity: 6 }]);
  const sale = await s.post('invoice', [{ itemId: made, quantity: 1, unit_price: 9000 }]);
  const sold = await h.del(`/api/documents/${second.documentId}`);
  is('voiding it once one was sold', `${sold.status} ${JSON.stringify(sold.body).includes('VOID_BREAKS_STOCK_HISTORY') || JSON.stringify(sold.body).includes('مصرف')}`, '400 true');
  is('the advice of a price correction, which a conversion has not', JSON.stringify(sold.body).includes('اصلاح بهای خرید'), false);
  is('stock after the refused void', `${await itemNow(h, old)}, ${await itemNow(h, made)}`, '6 x 3000, 5 x 2000');
  // the price the consumed goods were bought at is put right later: the made ones keep the cost they came in with
  await ok('the price correction', correct(h, s, receipt, [{ documentItemId: (await s.sheet(receipt)).lines[0].documentItemId, unitPrice: 3500 }]));
  await books('after the price correction', old, '6 x 3500', [[codes.count, 2000]]);
  is('made goods after the price correction', await itemNow(h, made), '5 x 2000');
  await undo('voiding the sale', sale);
  await undo('voiding the conversion after the sale', second.documentId);
  await books('after everything came back', old, '10 x 3500', [[codes.count, 0]]);
  return 'both sides came back; with one sold the void was refused; a later price correction stayed off the made goods and came back with the void';
}

/** stock of an item per warehouse code, without the empty ones */
const stockByWarehouse = async (h: Harness, itemId: number) => (await h.q(
  `SELECT w.code, s.current_stock::float8 AS quantity FROM item_warehouse_stocks s JOIN warehouses w ON w.id = s.warehouse_id WHERE s.item_id = $1 AND s.current_stock <> 0 ORDER BY w.id`, [itemId]))
  .map(r => `${r.code} ${r.quantity}`).join();

async function warehousesCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, convert, undo, send } = await conversionSetup(h, wrong);
  const { createTestWarehouse } = await import('../fixtures/factories.js');
  const other = String((await createTestWarehouse({ name: `conversion warehouse ${h.tag}` })).code);
  const [low, high] = [await s.item('product'), await s.item('product')];
  await s.post('receipt', [{ itemId: high, quantity: 6, unit_price: 400 }]);
  await s.post('receipt', [{ itemId: high, quantity: 4, unit_price: 400, location: other }]);
  const start = `${s.f.wh} 6,${other} 4`;
  is('stock before', await stockByWarehouse(h, high), start);
  const moved = await convert('from the second warehouse', [{ itemId: high, quantity: 3, location: other }], [{ itemId: low, quantity: 2, location: other }, { itemId: low, quantity: 1, location: s.f.wh }]);
  is('consumed goods per warehouse', await stockByWarehouse(h, high), `${s.f.wh} 6,${other} 1`);
  is('made goods per warehouse', await stockByWarehouse(h, low), `${s.f.wh} 1,${other} 2`);
  if ((await send([{ itemId: high, quantity: 2, location: other }], [{ itemId: low, quantity: 1 }])).status < 400) wrong.push('a conversion took more than its warehouse holds');
  await undo('voiding it', moved.documentId);
  is('consumed goods after the void', await stockByWarehouse(h, high), start);
  is('made goods after the void', await stockByWarehouse(h, low), '');

  is('a proforma of 5', (await postDoc(h, s.f, 'invoice', 'proforma', high, 5)).status, 200);
  const held = await send([{ itemId: high, quantity: 6, location: s.f.wh }], [{ itemId: low, quantity: 1 }]);
  if (held.status < 400) wrong.push(`a conversion of goods a proforma holds answered ${held.status}`);
  is('stock after the held one', await stockByWarehouse(h, high), start);

  // while another session holds the item with the lower id (the made one), the conversion waits for it with nothing locked yet
  const { pool } = await import('../../db/drizzle.js');
  const [holder, other2] = [await pool.connect(), await pool.connect()];
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM items WHERE id = $1 FOR UPDATE', [low]);
    const waiting = Promise.resolve(send([{ itemId: high, quantity: 1, location: s.f.wh }], [{ itemId: low, quantity: 1 }])); // sent at once, not when it is awaited
    let waits = false;
    for (let i = 0; i < 100 && !waits; i++) {
      waits = Number((await other2.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, [(holder as unknown as { processID: number }).processID])).rows[0]?.n) > 0;
      if (!waits) await new Promise(resolve => setTimeout(resolve, 50));
    }
    is('the conversion waits for the held item', waits, true);
    const free = await other2.query('SELECT id FROM items WHERE id = $1 FOR UPDATE NOWAIT', [high]).then(() => 'free', () => 'locked');
    is('the consumed item meanwhile', free, 'free');
    await holder.query('COMMIT');
    is('the conversion after the wait', (await waiting).status, 200);
  } finally {
    await holder.query('ROLLBACK').catch(() => undefined);
    holder.release();
    other2.release();
  }
  wrong.push(...await s.problems('after the warehouses'));
  return 'each line moved in its own warehouse and came back there; reserved goods were refused; the lock order held';
}

/** What the two import cases share: the rows of the two sheets and one run of the import */
async function importSetup(h: Harness, wrong: string[]) {
  const base = await conversionSetup(h, wrong);
  return {
    ...base,
    codeOf: async (id: number) => String((await h.q(`SELECT code FROM items WHERE id = $1`, [id]))[0]?.code),
    OUT: { sheet: 'خروج دستی', kind: 'conversion_out', date: base.s.f.today },
    IN: { sheet: 'ورود به انبار', kind: 'conversion_in', date: base.s.f.today },
    run: async (rows: Q[], commit: boolean) => {
      const res = await h.post('/api/inventory/history-import', { commit, rows });
      const body = res.body as Q;
      return (body.code === 'HISTORY_IMPORT_NOT_POSTED' ? body.details : body) as StockImportResult;
    },
    text: (r: StockImportResult) => r.rows.map(x => `${x.sheet === 'ورود به انبار' ? 'in' : 'out'}${x.rowNo} ${x.status} ${x.message ?? ''}`).join(' | '),
  };
}

async function importOrderCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, codeOf, OUT, IN, run, text } = await importSetup(h, wrong);
  const { createTestWarehouse } = await import('../fixtures/factories.js');
  const display = String((await createTestWarehouse({ name: `conversion display ${h.tag}` })).code);
  const [old, made, last] = [await s.item('product'), await s.item('product'), await s.item('product')];
  await s.post('receipt', [{ itemId: old, quantity: 8, unit_price: 500 }]);
  const [oldCode, madeCode, lastCode] = [await codeOf(old), await codeOf(made), await codeOf(last)];
  // the second conversion uses what the first made, and stands above it; the last goods go to the display that day
  const posted = await run([
    { ...OUT, rowNo: 2, itemCode: madeCode.toLowerCase(), quantity: '2', invoiceRef: '10' },
    { ...OUT, rowNo: 3, itemCode: oldCode, quantity: '4', invoiceRef: '11' },
    { ...OUT, rowNo: 4, kind: 'transfer', itemCode: lastCode, quantity: '1', toWarehouse: display },
    { ...IN, rowNo: 2, itemCode: lastCode, quantity: '1', invoiceRef: '10' },
    { ...IN, rowNo: 3, itemCode: madeCode, quantity: '2', invoiceRef: '11' },
  ], true);
  is('two chained conversions and a move', `${posted.committed} ${text(posted)}`, 'true out2 ok  | out3 ok  | out4 ok  | in2 ok  | in3 ok ');
  is('stock after them', `${await itemNow(h, old)}, ${await itemNow(h, made)}, ${await itemNow(h, last)} ${await stockByWarehouse(h, last)}`, `4 x 500, 0 x 1000, 1 x 2000 ${display} 1`);

  // before the conversion document, the same movement was a consumption and a production
  const oldWay = await run([
    { ...OUT, rowNo: 5, kind: 'consumption', itemCode: oldCode, quantity: '3' },
    { ...IN, rowNo: 5, kind: 'production', itemCode: madeCode, quantity: '3', unitCost: '500' },
  ], true);
  is('the old way', oldWay.committed, true);
  const again = await run([
    { ...OUT, rowNo: 5, itemCode: oldCode, quantity: '3', invoiceRef: '12' },
    { ...IN, rowNo: 5, itemCode: madeCode, quantity: '3', invoiceRef: '12' },
  ], true);
  is('the same movement as a conversion', `${again.committed} ${again.duplicateCount}`, 'false 2');
  is('stock after the second try', `${await itemNow(h, old)}, ${await itemNow(h, made)}`, '1 x 500, 3 x 500');
  wrong.push(...await s.problems('after the ordered import'));
  return 'the chained conversions ran in order, then the move to the display; the movement recorded the old way was found';
}

async function importCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, codeOf, OUT, IN, run, text } = await importSetup(h, wrong);
  const [old, made, other] = [await s.item('product'), await s.item('product'), await s.item('product')];
  await s.post('receipt', [{ itemId: old, quantity: 8, unit_price: 500 }]);
  const [oldCode, madeCode, otherCode] = [await codeOf(old), await codeOf(made), await codeOf(other)];
  const whole = [
    { ...IN, rowNo: 2, itemCode: madeCode, quantity: '4', unitCost: '999999', invoiceRef: '۷' },
    { ...OUT, rowNo: 2, itemCode: oldCode, quantity: '2', invoiceRef: '07' },
    { ...OUT, rowNo: 3, itemCode: oldCode, quantity: '1', invoiceRef: '8' },
    { ...IN, rowNo: 3, itemCode: otherCode, quantity: '1', invoiceRef: '8' },
  ];
  const oneSided = await run([...whole.slice(0, 2), whole[2]], false);
  is('a conversion without its made goods', `${oneSided.okCount} ${oneSided.errorCount} ${text(oneSided).includes('کالای ساخته‌شده ندارد')}`, '2 1 true');
  const noUse = await run([whole[3]], false);
  is('a conversion without its consumed goods', `${noUse.errorCount} ${text(noUse).includes('کالای مصرف‌شده ندارد')}`, '1 true');
  const unknown = await run([...whole.slice(0, 3), { ...whole[3], itemCode: 'NO-SUCH-CODE' }], true);
  is('one row with an unknown code', `${unknown.committed} ${unknown.okCount} ${unknown.errorCount} ${text(unknown).includes('یک‌جا ثبت می‌شود')}`, 'false 2 2 true');
  is('a row without a number', text(await run([{ ...whole[0], invoiceRef: '' }], false)).includes('شمارهٔ این تبدیل خالی است'), true);
  is('stock before the post', await itemNow(h, old), '8 x 500');
  const posted = await run(whole, true);
  is('the post', `${posted.committed} ${text(posted)}`, 'true out2 ok  | out3 ok  | in2 ok  | in3 ok ');
  const numbers = posted.rows.map(r => r.created?.[0]);
  is('documents of the post', JSON.stringify([numbers[0] === numbers[2], numbers[1] === numbers[3], numbers[0] === numbers[1]]), '[true,true,false]');
  is('stock after the post', `${await itemNow(h, old)}, ${await itemNow(h, made)}, ${await itemNow(h, other)}`, '5 x 500, 4 x 250, 1 x 500');
  is('the same rows again', (await run(whole, false)).duplicateCount, 4);
  wrong.push(...await s.problems('after the import'));
  return 'two conversions of the sheets, each one document at the cost of its consumed goods; an incomplete one was refused whole';
}
