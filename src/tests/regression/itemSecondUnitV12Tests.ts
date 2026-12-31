import { eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { documents } from '../../db/schema.js';
import { addDaysIso } from '../../lib/treasury/chequeReminder.js';
import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { StockImportResult } from '../../lib/historyImport/stockHistoryImport.js';
import { costSetup } from './purchaseCostV12Tests.js';
import { getOk, itemNow, type Q } from './purchaseCorrectionV12Tests.js';
import { returnSetup } from './purchaseReturnV12Tests.js';
import { runReservationCases } from './stockReservationTests.js';
import { importItemFile } from '../fixtures/itemImport.js';

/**
 * v12 (request 7): an item with a second unit, through the real Express routes on PostgreSQL: a quantity written in either
 * unit moves the stock in the main one, the amount of the line stays what was written, and the document line keeps both.
 */
export async function runItemSecondUnitTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_item_second_unit_amounts_v12',
      'v12: a purchase in the second unit brings the main one into stock at the amount of the supplier invoice, in rials and in euros; using the same quantity empties the stock',
      ['item_second_unit', 'inventory', 'documents'], amountsCase],
    ['reg_item_second_unit_all_stock_v12',
      'v12: rounding leaves nothing behind: purchases in parts, waste, a transfer and a count in the second unit take exactly the stock, and a real shortage is still refused',
      ['item_second_unit', 'inventory', 'warehouse'], allStockCase],
    ['reg_item_second_unit_rules_v12',
      'v12: the second unit of an item: its checks, a new ratio only for later documents, a form with an old ratio, an unknown unit, and the main unit rule of a used item',
      ['item_second_unit', 'inventory', 'permission'], rulesCase],
    ['reg_item_second_unit_import_v12',
      'v12: the unit column of the stock import: the main unit, the second one and an empty cell are read, an unknown one is refused, on every kind of row',
      ['item_second_unit', 'history_import', 'inventory'], importCase],
    ['reg_item_second_unit_pieces_v12',
      'v12: pieces bought and used one by one add up to whole main units and leave zero, and a draft in the second unit is turned beside the stock of the day it becomes final',
      ['item_second_unit', 'inventory', 'documents'], piecesCase],
    ['reg_item_second_unit_returns_v12',
      'v12: goods bought in euros by the carton go back to the supplier piece by piece at the exact amount of the invoice, and a price without its unit is refused where the two units could be mixed up',
      ['item_second_unit', 'purchase_return', 'currency'], returnsCase],
  ]);
}

async function unitSetup(h: Harness, wrong: string[]) {
  const base = await costSetup(h, wrong);
  const { s } = base;
  const itemRow = async (id: number) => (await h.q('SELECT * FROM items WHERE id = $1', [id]))[0];
  /** saves the item as its form does */
  const save = async (id: number, change: Q) => {
    const row = await itemRow(id);
    return h.put(`/api/items/${id}`, { name: row.name, code: row.code, unit: row.unit, version: row.version, ...change });
  };
  const withUnit = async (ratio: string, unit = 'دانه', type?: 'product') => {
    const id = type ? await s.item(type) : await s.item();
    await base.ok(`the second unit of ${id}`, save(id, { second_unit: unit, second_unit_ratio: ratio }));
    return id;
  };
  const lines = (documentId: number) => h.q(
    `SELECT quantity::text AS quantity, unit_price::text AS price, round(quantity * unit_price - discount, 4)::float8 AS amount, entered_quantity::float8 AS written, entered_unit AS unit, entered_ratio::float8 AS ratio
       FROM document_items WHERE document_id = $1 AND is_deleted = 0 ORDER BY id`, [documentId]);
  return { ...base, save, withUnit, lines, itemRow };
}

const PIECES = { enteredUnit: 'دانه' };

async function amountsCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, save, withUnit, lines, books, ok, refused } = await unitSetup(h, wrong);
  const item = await withUnit('30');
  // 100 of the second unit at 7,001 rials: 3.3333 main units, worth 700,100
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 100, unit_price: 7001, ...PIECES, enteredRatio: '30' }]);
  const doc = await getOk<Q>(h, `/api/documents/${receipt}`);
  is('the receipt', JSON.stringify([doc.totalAmount, doc.payableAmount, (doc.items as Q[]).map(l => [l.quantity, l.enteredQuantity, l.enteredUnit])]), JSON.stringify([700_100, 700_100, [[3.3333, 100, 'دانه']]]));
  const [line] = await lines(receipt);
  is('its line', JSON.stringify([line.quantity, line.amount, line.written, line.unit, line.ratio]), JSON.stringify(['3.3333', 700_100, 100, 'دانه', 30]));
  is('stock', String(await itemNow(h, item)).split(' ')[0], '3.3333');
  const voucher = await h.q(`SELECT max(vi.debit)::float8 AS debit FROM journal_vouchers v JOIN journal_voucher_items vi ON vi.voucher_id = v.id WHERE v.source_document_id = $1 AND v.is_deleted = 0`, [receipt]);
  is('its voucher', voucher[0]?.debit, 700_100);
  await s.post('remittance', [{ itemId: item, quantity: 100, ...PIECES }]);
  is('stock after using as many', String(await itemNow(h, item)).split(' ')[0], '0');

  // a discount, and a euro price with three decimals: the amount of the line stays the one of the invoice
  const euro = await withUnit('44');
  const bought = await ok('the euro receipt', h.post('/api/documents', {
    ...s.f.doc('receipt', 'final', [{ itemId: euro, quantity: 2001, unit_price: '0.345', discount: '1.005', ...PIECES }]), currency: 'EUR', exchangeRate: 900_000,
  }));
  void bought;
  const [last] = await h.q(`SELECT d.id FROM documents d JOIN document_items di ON di.document_id = d.id WHERE di.item_id = $1`, [euro]);
  is('the euro amount', (await lines(Number(last.id)))[0].amount, 689.34);
  is('its document', JSON.stringify([(await getOk<Q>(h, `/api/documents/${last.id}`)).payableAmount]), JSON.stringify([689.34]));

  // whoever sums the lines gets the written amount too: the workflow rules and the lists of the financial health page
  const old = await h.post('/api/documents', { ...s.f.doc('receipt', 'draft', [{ itemId: euro, quantity: 2001, unit_price: '0.345', location: s.f.wh, ...PIECES }]), currency: 'EUR', exchangeRate: 900_000, date: addDaysIso(s.f.today, -20) });
  const draftId = Number((old.body as Q).docId);
  const [stored] = await orm.select().from(documents).where(eq(documents.id, draftId));
  const { workflowDocumentAmount } = await import('../../services/workflow/workflowDocumentAmount.js');
  is('the amount of the workflow rules', (await workflowDocumentAmount(orm, stored)).amountInCurrency, 690.345);
  const health = JSON.stringify(await getOk<Q>(h, '/api/accounting/reports/health-check'));
  is('the old draft on the health page', new RegExp(`\\{"id":${draftId},"code":"پیش‌نویس[^}]*?"amount":([^,]+),`).exec(health)?.[1], '690.345');

  // correcting its price: the sheet speaks the unit of the invoice, and the difference is exact too
  const { sheet, currentVersion } = { ...s, currentVersion: async (id: number) => Number((await h.q('SELECT version FROM documents WHERE id = $1', [id]))[0].version) };
  const priced = await s.item();
  await ok('its second unit', save(priced, { second_unit: 'دانه', second_unit_ratio: '30' }));
  const wrongPrice = await s.post('receipt', [{ itemId: priced, quantity: 100, unit_price: 7001, ...PIECES }]);
  const [shown] = (await sheet(wrongPrice)).lines;
  is('line of the correction sheet', JSON.stringify([shown.quantity, shown.enteredQuantity, shown.enteredUnit, shown.unitPrice, shown.issuedUnitPrice]), JSON.stringify([3.3333, 100, 'دانه', 7001, 7001]));
  const correctTo = async (unitPrice: number | string, more: Q = PIECES) => h.post(`/api/documents/${wrongPrice}/price-corrections`, {
    version: await currentVersion(wrongPrice), date: s.f.today, reason: 'price of the invoice', lines: [{ documentItemId: shown.documentItemId, unitPrice, discount: 0, ...more }],
  });
  await refused('a correction that does not say its unit', '422 PURCHASE_CORRECTION_UNIT', correctTo(7003, {}));
  await refused('a correction in another unit', '422 PURCHASE_CORRECTION_UNIT', correctTo(7003, { enteredUnit: 'جین' }));
  await ok('the correction', correctTo(7003));
  const after = await sheet(wrongPrice);
  is('after the correction', JSON.stringify([after.lines[0].unitPrice, after.corrections[0].amount, after.corrections[0].lines[0].oldUnitPrice, after.corrections[0].lines[0].newUnitPrice]), JSON.stringify([7003, 200, 7001, 7003]));
  is('payable after it', (await getOk<Q>(h, `/api/documents/${wrongPrice}`)).payableAmount, 700_300);

  // the larger unit second: a carton of 12 is a ratio of one twelfth
  const boxed = await withUnit('0.083333333333', 'کارتن');
  await s.post('receipt', [{ itemId: boxed, quantity: 5, unit_price: 1200, enteredUnit: 'کارتن' }]);
  is('five cartons', await itemNow(h, boxed), '60 x 100');

  // without a second unit, and with its own unit named, nothing changes
  const plain = await s.item();
  const same = await s.post('receipt', [{ itemId: plain, quantity: 7, unit_price: 500 }]);
  is('an item without a second unit', JSON.stringify([await itemNow(h, plain), (await lines(same))[0].unit]), JSON.stringify(['7 x 500', null]));
  await books('after the units', plain, '7 x 500', []);
  return 'the stock moved in the main unit and every amount stayed the one that was written';
}

async function allStockCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, withUnit, lines, undo, ok, send } = { ...(await unitSetup(h, wrong)), send: (body: Q) => h.post('/api/documents', body) };
  const { createTestWarehouse } = await import('../fixtures/factories.js');
  const other = String((await createTestWarehouse({ name: `second unit warehouse ${h.tag}` })).code);
  const item = await withUnit('3');
  const quantity = async () => String(await itemNow(h, item)).split(' ')[0];
  for (let i = 0; i < 3; i++) await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 900, ...PIECES }]);
  // 3.3333, 3.3334, 3.3333: thirty pieces are ten
  is('three purchases of ten', await quantity(), '10');
  const over = await send(s.f.doc('remittance', 'final', [{ itemId: item, quantity: 31, ...PIECES }]));
  if (over.status < 400) wrong.push(`one more than the stock answered ${over.status}`);
  // two lines of one document take all of it
  const used = await s.post('remittance', [{ itemId: item, quantity: 12, ...PIECES }, { itemId: item, quantity: 18, ...PIECES }]);
  is('after using thirty in two lines', await quantity(), '0');
  is('its lines', JSON.stringify((await lines(used)).map(l => [l.quantity, l.written])), JSON.stringify([['4.0000', 12], ['6.0000', 18]]));
  await undo('voiding it', used);
  is('after the void', await quantity(), '10');

  const moved = await h.post('/api/inventory/transfer', { itemId: item, fromLocation: s.f.wh, toLocation: other, quantity: 30, date: s.f.today, ...PIECES, enteredRatio: '3' });
  await ok('the transfer', Promise.resolve(moved));
  const left = await h.q(`SELECT coalesce(sum(s.current_stock), 0)::float8 AS n FROM item_warehouse_stocks s JOIN warehouses w ON w.id = s.warehouse_id WHERE s.item_id = $1 AND w.code = $2`, [item, s.f.wh]);
  is('left in the source', left[0].n, 0);
  const transfer = Number(((moved.body as Q).data as Q).transferDocId);
  is('line of the transfer', JSON.stringify((await lines(transfer)).map(l => [l.quantity, l.written, l.unit])), JSON.stringify([['10.0000', 30, 'دانه']]));

  // counting thirty finds no difference; counting 27 finds one main unit missing
  const count = (physical: number, book: number) => ({ docType: 'audit', refNumber: 'auto', status: 'final', date: s.f.today, location: other, items: [{ itemId: item, quantity: physical, physical_stock: physical, system_stock: book, location: other, ...PIECES }] });
  const kardex = async () => Number((await h.q('SELECT count(*)::int AS n FROM transactions WHERE item_id = $1', [item]))[0].n);
  const rows = await kardex();
  await ok('a count that agrees', send(count(30, 10)));
  is('Kardex rows of a count that agrees', await kardex(), rows);
  await ok('a count of less', send(count(27, 10)));
  is('after the count of less', await quantity(), '9');
  await s.post('waste', [{ itemId: item, quantity: 27, location: other, ...PIECES }]);
  is('after the waste', await quantity(), '0');
  wrong.push(...await s.problems('after everything left'));
  return 'the stock came to zero each time, and a count that agrees moved nothing';
}

async function rulesCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, save, withUnit, refused, lines, ok, itemRow } = await unitSetup(h, wrong);
  const item = await s.item();
  const main = String((await itemRow(item)).unit);
  await refused('a ratio without a name', '422 ITEM_SECOND_UNIT', save(item, { second_unit: '', second_unit_ratio: '4' }));
  await refused('a name without a ratio', '422 ITEM_SECOND_UNIT', save(item, { second_unit: 'دانه', second_unit_ratio: '' }));
  await refused('a ratio of zero', '422 ITEM_SECOND_UNIT', save(item, { second_unit: 'دانه', second_unit_ratio: '0' }));
  await refused('the main unit twice', '422 ITEM_SECOND_UNIT', save(item, { second_unit: main, second_unit_ratio: '4' }));
  is('a ratio that is not a number', (await save(item, { second_unit: 'دانه', second_unit_ratio: 'x' })).status, 400);
  const weighed = await s.item();
  await ok('the unit of a new item', save(weighed, { unit: 'کیلوگرم' }));
  await refused('a wrong standard ratio', '422 ITEM_SECOND_UNIT', save(weighed, { second_unit: 'گرم', second_unit_ratio: '100' }));
  await ok('the standard ratio', save(weighed, { second_unit: 'گرم', second_unit_ratio: '۱۰۰۰' }));

  const used = await withUnit('4');
  const first = await s.post('receipt', [{ itemId: used, quantity: 8, unit_price: 100, ...PIECES }]);
  await ok('a new ratio', save(used, { second_unit_ratio: '8' }));
  is('the first receipt under the new ratio', JSON.stringify((await lines(first)).map(l => [l.quantity, l.ratio])), JSON.stringify([['2.0000', 4]]));
  is('its stock', await itemNow(h, used), '2 x 400');
  await refused('a form with the old ratio', '409 ITEM_SECOND_UNIT_CHANGED', h.post('/api/documents', s.f.doc('receipt', 'final', [{ itemId: used, quantity: 8, unit_price: 100, ...PIECES, enteredRatio: 4 }])));
  await refused('a unit the item has not', '422 LINE_UNIT_UNKNOWN', h.post('/api/documents', s.f.doc('receipt', 'final', [{ itemId: used, quantity: 8, unit_price: 100, enteredUnit: 'جین' }])));
  await refused('a quantity below the stock decimals', '422 LINE_QUANTITY_TOO_SMALL', h.post('/api/documents', s.f.doc('receipt', 'final', [{ itemId: used, quantity: '0.0001', unit_price: 100, ...PIECES }])));
  const second = await s.post('receipt', [{ itemId: used, quantity: 8, unit_price: 100, ...PIECES }]);
  is('the next receipt', JSON.stringify((await lines(second)).map(l => [l.quantity, l.ratio])), JSON.stringify([['1.0000', 8]]));
  await refused('another main unit of a used item', '422 ITEM_UNIT_CHANGE_UNCONFIRMED', save(used, { unit: 'بسته' }));
  await ok('an edit that says nothing of it', save(used, { color: 'red' }));
  is('the second unit after that edit', JSON.stringify([(await itemRow(used)).second_unit, Number((await itemRow(used)).second_unit_ratio)]), JSON.stringify(['دانه', 8]));
  // the item Excel file: a new main unit that the second one does not fit is refused with the row
  const inFile = await s.item();
  await ok('its units', save(inFile, { unit: 'کیلوگرم', second_unit: 'گرم', second_unit_ratio: '1000' }));
  const { code, name } = await itemRow(inFile);
  const excel = await importItemFile((url, body) => h.post(url, body as Q) as never, { applyStock: false, rows: [{ 'کد کالا': code, 'نام کالا': name, 'واحد': 'گرم' }] });
  is('the Excel row with the second unit as the main one', `${String(((excel.body as Q).errors as unknown[])?.length)} ${JSON.stringify(excel.body).includes('واحد دوم')} ${(await itemRow(inFile)).unit}`, '1 true کیلوگرم');
  await ok('taking it off', save(used, { second_unit: '', second_unit_ratio: '' }));
  is('the item without it', JSON.stringify([(await itemRow(used)).second_unit, (await itemRow(used)).second_unit_ratio]), '[null,null]');
  wrong.push(...await s.problems('after the rules'));
  return 'the second unit was checked beside the main one, and a new ratio left the recorded documents as they were';
}

async function importCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, withUnit, lines, itemRow } = await unitSetup(h, wrong);
  const [item, made] = [await withUnit('30', 'دانه', 'product'), await withUnit('6', 'دانه', 'product')];
  const [a, b] = [await itemRow(item), await itemRow(made)];
  const { testSupplier } = await import('../fixtures/factories.js');
  const supplier = Number((await h.q('SELECT id FROM customers WHERE name = $1', [await testSupplier(`units ${h.tag}`)]))[0].id);
  const run = async (rows: Q[], commit: boolean) => {
    const res = await h.post('/api/inventory/history-import', { commit, rows });
    const body = res.body as Q;
    return (body.code === 'HISTORY_IMPORT_NOT_POSTED' ? body.details : body) as StockImportResult;
  };
  const text = (r: StockImportResult) => r.rows.map(x => `${x.rowNo} ${x.status} ${x.message ?? ''}`.trim()).join(' | ');
  const row = (rowNo: number, kind: string, quantity: string, more: Q = {}) => ({ sheet: 'S', rowNo, kind, date: s.f.today, itemCode: a.code, quantity, ...more });
  const rows = [
    row(2, 'purchase', '100', { unit: 'دانه', unitCost: '7001', supplierId: supplier, slipRef: '1' }),
    row(3, 'purchase', '2', { unit: a.unit, unitCost: '210030', supplierId: supplier, slipRef: '1' }),
    row(4, 'production', '60', { unit: 'دانه', unitCost: '100' }),
    row(5, 'waste', '30', { unit: ' دانه ' }),
    row(6, 'conversion_out', '30', { unit: 'دانه', invoiceRef: '5' }),
    row(7, 'conversion_in', '12', { unit: 'دانه', invoiceRef: '5', itemCode: b.code }),
  ];
  const unknown = await run([...rows, row(8, 'waste', '1', { unit: 'جین' })], true);
  is('a unit the item has not', `${unknown.committed} ${unknown.okCount} ${unknown.errorCount} ${text(unknown).includes('جین')}`, 'false 6 1 true');
  const posted = await run(rows, true);
  is('the post', `${posted.committed} ${text(posted)}`, 'true 2 ok | 3 ok | 4 ok | 5 ok | 6 ok | 7 ok');
  is('stock after it', `${String(await itemNow(h, item)).split(' ')[0]} ${String(await itemNow(h, made)).split(' ')[0]}`, '5.3333 2');
  const [receipt] = await h.q(`SELECT DISTINCT document_id AS id FROM transactions WHERE item_id = $1 AND document_type = 'receipt'`, [item]);
  is('lines of the receipt', JSON.stringify((await lines(Number(receipt.id))).map(l => [l.quantity, l.amount, l.written, l.unit])), JSON.stringify([['3.3333', 700_100, 100, 'دانه'], ['2.0000', 420_060, null, null]]));
  is('the same rows again', (await run(rows, false)).duplicateCount, 6);
  const rest = await run([row(9, 'consumption', '160', { unit: 'دانه' })], true);
  is('using all that is left', `${rest.committed} ${text(rest)}`, 'true 9 ok');
  is('stock at the end', String(await itemNow(h, item)).split(' ')[0], '0');
  // opening stock with its price in the second unit
  const opened = await withUnit('30');
  const opening = await run([row(2, 'opening', '100', { itemCode: (await itemRow(opened)).code, date: '1405-01-01', unit: 'دانه', unitCost: '7001' })], true);
  is('the opening', `${opening.committed} ${text(opening)}`, 'true 2 ok');
  is('its stock', String(await itemNow(h, opened)).split(' ')[0], '3.3333');
  const [value] = await h.q(`SELECT round(quantity * unit_price)::float8 AS n FROM transactions WHERE item_id = $1`, [opened]);
  if (Math.abs(Number(value.n) - 700_100) > 1) wrong.push(`the opening is worth ${value.n}, expected 700100`);
  // rows the stock turned a last decimal differently (3.3334) are still known the next time
  const again = await withUnit('30');
  const twice = [row(2, 'purchase', '100', { itemCode: (await itemRow(again)).code, unit: 'دانه', unitCost: '10', supplierId: supplier, slipRef: '8' }), row(3, 'purchase', '40', { itemCode: (await itemRow(again)).code, unit: 'دانه', unitCost: '10', supplierId: supplier, slipRef: '9' })];
  is('two purchases', String((await run(twice, true)).committed), 'true');
  is('their lines', JSON.stringify((await h.q('SELECT quantity::text AS n FROM transactions WHERE item_id = $1 ORDER BY id', [again])).map(r => r.n)), JSON.stringify(['3.3333', '1.3334']));
  is('the two again', (await run(twice, false)).duplicateCount, 2);
  wrong.push(...await s.problems('after the import'));
  return 'every kind of row took its unit; an unknown one refused the file';
}

async function piecesCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, ok, withUnit, lines } = await unitSetup(h, wrong);
  const one = (itemId: number, quantity = 1) => [{ itemId, quantity, unit_price: 900, ...PIECES }];
  const now = async (id: number) => String(await itemNow(h, id)).split(' ')[0];
  for (const [ratio, pieces, whole] of [['24', 24, '1'], ['44', 11, '0.25']] as const) {
    const item = await withUnit(ratio);
    for (let i = 0; i < pieces; i++) await s.post('receipt', one(item));
    is(`${pieces} pieces of ${ratio} bought one by one`, await now(item), whole);
    for (let i = 0; i < pieces; i++) await s.post('remittance', one(item));
    is(`${pieces} pieces of ${ratio} used one by one`, await now(item), '0');
  }
  // drafts: written while the stock was another one
  const item = await withUnit('3');
  const draft = async (type: string, quantity: number) => {
    const res = await h.post('/api/documents', s.f.doc(type, 'draft', [{ location: s.f.wh, ...one(item, quantity)[0] }]));
    if (res.status !== 200) throw new Error(`the draft ${type} answered ${res.status} ${JSON.stringify(res.body)}`);
    return Number((res.body as Q).docId);
  };
  const shown = async (id: number) => JSON.stringify((await lines(id)).map(l => [l.quantity, l.amount, l.written, l.unit]));
  const [bought, used] = [await draft('receipt', 4), await draft('remittance', 1)];
  is('the draft purchase', await shown(bought), JSON.stringify([['1.3333', 3600, 4, 'دانه']]));
  await ok('editing it', h.put(`/api/documents/${bought}`, { version: Number((await h.q('SELECT version FROM documents WHERE id = $1', [bought]))[0].version), items: [{ location: s.f.wh, ...one(item, 10)[0] }] }));
  is('the edited draft', await shown(bought), JSON.stringify([['3.3333', 9000, 10, 'دانه']]));
  await s.post('receipt', one(item, 10));
  await ok('finalizing the purchase', h.put(`/api/documents/${bought}/finalize`, {}));
  is('the final purchase', `${await shown(bought)} ${await now(item)}`, `${JSON.stringify([['3.3334', 9000, 10, 'دانه']])} 6.6667`);
  await ok('finalizing the use', h.put(`/api/documents/${used}/finalize`, {}));
  is('the final use', `${(await lines(used))[0].quantity} ${await now(item)}`, '0.3334 6.3333');
  await s.post('remittance', one(item, 19));
  is('after the other nineteen', await now(item), '0');
  // three pieces on three lines of one document: 0.3333, 0.3334 and 0.3333
  const listed = await withUnit('3');
  const three = await s.post('receipt', [...one(listed), ...one(listed), ...one(listed)]);
  is('three lines of one piece', `${(await lines(three)).map(l => l.quantity).join()} ${await now(listed)}`, '0.3333,0.3334,0.3333 1');
  // an exact second unit is never rounded: a fifth of a gram is not lost
  const weighed = await withUnit('1000', 'گرم');
  const grams = (quantity: number) => [{ itemId: weighed, quantity, unit_price: 100, enteredUnit: 'گرم' }];
  for (let i = 0; i < 5; i++) await s.post('receipt', grams(10.2));
  is('five times 10.2 grams', await now(weighed), '0.051');
  await s.post('remittance', grams(10));
  is('after using ten', await now(weighed), '0.041');
  await s.post('remittance', grams(41));
  is('after using the rest', await now(weighed), '0');
  // a use of an earlier day meets the stock of that day
  const dated = await withUnit('3');
  const on = (days: number) => ({ date: addDaysIso(s.f.today, days) });
  await s.post('receipt', one(dated), on(-5));
  await s.post('receipt', one(dated), on(-1));
  await s.post('remittance', one(dated), on(-3));
  is('after a use of an earlier day', await now(dated), '0.3334');
  await s.post('remittance', one(dated));
  is('after the last piece', await now(dated), '0');
  // several uses of an earlier day, on lines of one document and one by one, add up too
  const older = await withUnit('3');
  await s.post('receipt', one(older, 6), on(-5));
  await s.post('receipt', one(older), on(-1));
  await s.post('remittance', [...one(older, 2), ...one(older, 2), ...one(older, 2)], on(-3));
  is('after three uses of an earlier day', await now(older), '0.3333');
  const singles = await withUnit('24');
  await s.post('receipt', one(singles, 24), on(-30));
  await s.post('receipt', one(singles, 5), on(-1));
  for (let i = 0; i < 12; i++) await s.post('remittance', one(singles), on(-20));
  is('after twelve single uses of an earlier day', await now(singles), '0.7083');
  await s.post('remittance', one(singles, 17));
  is('after the seventeen left', await now(singles), '0');
  // a use of an earlier day fits the day after it too, on every way out
  const { createTestWarehouse } = await import('../fixtures/factories.js');
  const other = String((await createTestWarehouse({ name: `second unit pieces ${h.tag}` })).code);
  const target = await s.item();
  const forgotten: Array<[string, (id: number, date: string) => Promise<unknown>]> = [
    ['a remittance', (id, date) => s.post('remittance', one(id), { date })],
    ['a transfer', (id, date) => ok('the backdated transfer', h.post('/api/inventory/transfer', { itemId: id, fromLocation: s.f.wh, toLocation: other, quantity: 1, date, ...PIECES }))],
    ['a conversion', (id, date) => ok('the backdated conversion', h.post('/api/documents/conversions', { date, consumed: [{ itemId: id, quantity: 1, location: s.f.wh, ...PIECES }], made: [{ itemId: target, quantity: 1, location: s.f.wh }] }))],
  ];
  for (const [what, record] of forgotten) {
    const id = await withUnit('3');
    await s.post('receipt', one(id, 2), on(-5));
    await s.post('remittance', one(id), on(-1));
    const over = await h.post('/api/documents', { ...s.f.doc('remittance', 'final', [{ location: s.f.wh, ...one(id, 2)[0] }]), ...on(-3) });
    if (over.status < 400) wrong.push(`two pieces before ${what} answered ${over.status}, one is left on the later day`);
    await record(id, on(-3).date);
    const [left] = await h.q(`SELECT coalesce(sum(s.current_stock), 0)::float8 AS n FROM item_warehouse_stocks s JOIN warehouses w ON w.id = s.warehouse_id WHERE s.item_id = $1 AND w.code = $2`, [id, s.f.wh]);
    is(`left after ${what} of an earlier day`, left.n, 0);
  }
  // the made goods of a conversion come in beside their stock
  const [raw, made] = [await s.item(), await withUnit('3')];
  await s.post('receipt', [{ itemId: raw, quantity: 2, unit_price: 900 }]);
  for (let i = 0; i < 2; i++) await ok(`conversion ${i + 1}`, h.post('/api/documents/conversions', { date: s.f.today, consumed: [{ itemId: raw, quantity: 1, location: s.f.wh }], made: [{ itemId: made, quantity: 1, location: s.f.wh, ...PIECES }] }));
  is('two made pieces', await now(made), '0.6667');
  wrong.push(...await s.problems('after the pieces'));
  return 'the pieces added up, and the last one left zero';
}

async function returnsCase(h: Harness, wrong: string[]): Promise<string> {
  const { withUnit } = await unitSetup(h, wrong);
  const { s, is, refused, giveBack, send, payable, sheetOf } = await returnSetup(h, wrong);
  const item = await withUnit('0.083333333333', 'کارتن');
  s.count(item);
  // five cartons of 12 at 100.007 euros: 500.035, and 8.3339166667 a piece
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 5, unit_price: '100.007', enteredUnit: 'کارتن' }], { currency: 'EUR', exchangeRate: 900_000 });
  is('owed for the cartons', await payable(receipt), 500.035);
  await refused('a return in the second unit', '422 LINE_UNIT_DOCUMENT_TYPE', send(receipt, [{ itemId: item, quantity: 1, enteredUnit: 'کارتن' }]));
  const back = await giveBack('returning two cartons', receipt, [[item, 24]]);
  is('the amount of the return', (await sheetOf(receipt)).returns.map(r => [r.id, r.amount]).join(), `${back},200.014`);
  is('owed after it', await payable(receipt), 300.021);
  // the price as a form shows it, at four decimals
  is('one piece at the shown price', (await send(receipt, [{ itemId: item, quantity: 1, unit_price: '8.3339' }])).status, 200);
  await giveBack('returning the rest', receipt, [[item, 35]]);
  is('owed at the end', await payable(receipt), 0);
  is('stock at the end', String(await itemNow(h, item)).split(' ')[0], '0');
  wrong.push(...await s.problems('after the returns'));
  return 'the supplier was charged exactly what the invoice said';
}
