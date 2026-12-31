import type { TestCaseResult } from '../types.js';
import { createHarness, type Harness, type ShouldRun } from '../security/workflowTestHarness.js';
import type { OpeningCorrectionPreview, OpeningCorrectionSheet } from '../../lib/documents/openingCorrection.js';
import type { OldOpeningList } from '../../lib/historyImport/oldOpening.js';
import type { StockImportResult, StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import type { InventoryValueReport } from '../../lib/reports/inventoryValueReport.js';
import { brief } from './documentEntryTests.js';
import { inFiscalSandbox } from './fiscalClosingTests.js';
import { accountCodes, expectThat, getOk, itemNow, setup, type Q } from './purchaseCorrectionV12Tests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12: the price of opening stock put right after the goods moved, through the real Express routes. Red before this change: the
 * routes did not exist (404), and no other way changed the price of an opening row.
 */
export async function runOpeningCorrectionTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_opening_correction_replay_v12',
      'v12: 800 opened at 500,000 instead of 50,000 with 150 used since: 650 worth 32,500,000 stay, the consumption gives 67,500,000 back and the opening capital 360,000,000, in a draft voucher of its own; the shared opening voucher stays, and the next correction takes it all back',
      ['opening_correction', 'inventory', 'accounting', 'history_import'], replayCase],
    ['reg_opening_correction_rows_v12',
      'v12: an item that opened in two warehouses keeps the price of the other row; goods that come back later bring the corrected cost, and the item is not taken back as an old opening',
      ['opening_correction', 'inventory'], rowsCase],
    ['reg_opening_correction_refusals_v12',
      'v12: another price of opening stock needs the permission, the version the user saw, a real price, a day after the last movement and an approved item',
      ['opening_correction', 'permission', 'occ'], refusalsCase],
    ['reg_opening_correction_locked_v12',
      'v12: another price of opening stock is not dated on a locked day of the accounts, and is on the first open one',
      ['opening_correction', 'lock'], (_h, wrong) => inFiscalSandbox(() => lockedCase(wrong))],
  ]);
}

const IMPORT = '/api/inventory/history-import';
const urlOf = (itemId: number) => `/api/items/${itemId}/opening-corrections`;
const sheetOf = (h: Harness, itemId: number) => getOk<OpeningCorrectionSheet>(h, urlOf(itemId));

async function importRows(h: Harness, rows: Array<Omit<StockImportRow, 'rowNo' | 'sheet'>>) {
  const res = await h.post(IMPORT, { commit: true, rows: rows.map((row, place) => ({ rowNo: place + 2, sheet: 'ورود به انبار', ...row })) });
  if (res.status >= 300 || !(res.body as StockImportResult).committed) throw new Error(`the import answered ${res.status} ${JSON.stringify(res.body).slice(0, 600)}`);
}

const codeOfItem = async (h: Harness, itemId: number) => String((await h.q(`SELECT code FROM items WHERE id = $1`, [itemId]))[0].code);

/** opening stock entered by the import of the warehouse history */
export const openedWith = async (h: Harness, itemId: number, quantity: number, unitCost: number) =>
  importRows(h, [{ date: '1405-01-01', kind: 'opening', itemCode: await codeOfItem(h, itemId), quantity: String(quantity), unitCost: String(unitCost) }]);

/** the unit price of every row, or of the rows named, at the version of the item now */
export async function correctOpening(h: Harness, itemId: number, unitPrice: number, extra: Q = {}, session = h.admin) {
  const { version, lines } = await sheetOf(h, itemId);
  return h.post(urlOf(itemId), { version, reason: 'typed one zero too many', lines: lines.map(l => ({ transactionId: l.transactionId, unitPrice })), ...extra }, session);
}

async function capitalCode() {
  const { AccountMappingService } = await import('../../services/accounting/accountMapping.service.js');
  return String((await AccountMappingService.getOpeningCapitalAccount())?.code);
}

async function replayCase(h: Harness, wrong: string[]): Promise<string> {
  const s = await setup(h);
  const is = expectThat(wrong);
  const { AccountMappingService } = await import('../../services/accounting/accountMapping.service.js');
  const [capital, consumption] = [await capitalCode(), String((await AccountMappingService.getUnassignedConsumptionAccount())?.code)];
  const [item, other] = [await s.item(), await s.item()];
  const [code, otherCode] = [await codeOfItem(h, item), await codeOfItem(h, other)];
  await importRows(h, [
    { date: '1405-01-01', kind: 'opening', itemCode: code, quantity: '800', unitCost: '500000' },
    { date: '1405-01-01', kind: 'opening', itemCode: otherCode, quantity: '10', unitCost: '7000' },
    { date: '1405-04-02', kind: 'consumption', itemCode: code, quantity: '50' },
    { date: '1405-04-21', kind: 'consumption', itemCode: code, quantity: '100' },
  ]);
  const books = async () => `${await itemNow(h, item)}; capital ${await s.balance(capital)}, used ${await s.balance(consumption)}`;
  /** the opening rows and the voucher the two items share, to the last column */
  const entered = async () => JSON.stringify([
    await h.q(`SELECT * FROM transactions WHERE item_id = $1 AND type = 'in' ORDER BY id`, [item]),
    await h.q(`SELECT v.*, vi.account_id, vi.debit::text, vi.credit::text FROM journal_vouchers v JOIN journal_voucher_items vi ON vi.voucher_id = v.id
                WHERE v.id IN (SELECT voucher_id FROM item_opening_voucher_items WHERE item_id = $1) ORDER BY vi.id`, [item]),
    await h.q(`SELECT * FROM item_opening_voucher_items WHERE item_id = ANY($1) ORDER BY item_id`, [[item, other]]),
  ]);
  const [before, enteredBefore] = [await books(), await entered()];
  is('before', before, '650 x 500000; capital -400070000, used 75000000');

  const sheet = await sheetOf(h, item);
  is('sheet', `${sheet.lines.length} ${sheet.lines[0]?.quantity} x ${sheet.lines[0]?.unitPrice} on ${sheet.lines[0]?.date}, from ${sheet.earliestDate}, ${sheet.corrections.length}`, '1 800 x 500000 on 2026-03-21, from 2026-07-12, 0');
  const input = { version: sheet.version, date: sheet.earliestDate, reason: 'یک صفر اضافه بود', lines: [{ transactionId: sheet.lines[0].transactionId, unitPrice: '50000' }] };
  const seen = await h.post(`${urlOf(item)}/preview`, input);
  const preview = seen.body as OpeningCorrectionPreview;
  is('preview', `${seen.status} ${preview.goodsRial} ${preview.stockRial} ${preview.used?.map(u => u.amount).join()} ${preview.stockQuantity} ${preview.averageBefore}>${preview.averageAfter}`,
    '200 -360000000 -292500000 -67500000 650 500000>50000');
  is('after the preview', `${await books()} ${(await sheetOf(h, item)).version === sheet.version}`, `${before} true`);

  const res = await h.post(urlOf(item), input);
  if (res.status !== 201) throw new Error(`the correction answered ${brief(res)}`);
  is('after the correction', await books(), '650 x 50000; capital -40070000, used 7500000');
  is('what was entered', await entered(), enteredBefore);
  wrong.push(...await s.problems('after the correction'));
  const recorded = (await sheetOf(h, item)).corrections[0];
  is('record', `${recorded?.reason} ${recorded?.date} ${recorded?.voucherStatus} ${recorded?.lines[0]?.oldUnitPrice}>${recorded?.lines[0]?.newUnitPrice} ${recorded?.createdByName !== ''}`, 'یک صفر اضافه بود 2026-07-12 draft 500000>50000 true');
  const rows = await h.q(`SELECT a.code, (vi.debit - vi.credit)::float8 AS n, v.reference_module AS module, v.voucher_type AS type FROM purchase_corrections p JOIN journal_vouchers v ON v.id = p.voucher_id
    JOIN journal_voucher_items vi ON vi.voucher_id = v.id JOIN accounts a ON a.id = vi.account_id WHERE p.id = $1 ORDER BY n`, [recorded.id]);
  is('voucher', rows.map(r => `${r.n}`).join(), '-292500000,-67500000,360000000');
  is('voucher of its own', `${rows[0]?.module} ${rows[0]?.type} ${rows.at(-1)?.code === capital}`, 'opening_correction general true');
  const [voucher] = await h.q(`SELECT voucher_id AS id FROM purchase_corrections WHERE id = $1`, [recorded.id]);
  const removed = await h.del(`/api/accounting/vouchers/${voucher.id}`);
  is('deleting the voucher by hand', `${removed.status} ${(removed.body as { code?: string }).code}`, '409 VOUCHER_HAS_SOURCE');
  const [audit] = await h.q(`SELECT count(*)::int AS n FROM activity_logs WHERE entity = 'opening_correction' AND entity_id = $1`, [String(recorded.id)]);
  is('audit rows', audit.n, 1);

  // the readers: the Kardex window, the stock value of a day before and after, and the health of the opening vouchers
  const kardex = await getOk<{ item: { hasOpeningStock: boolean }; entries: Array<{ type: string; totalAmount: number; runningWac: number }> }>(h, `/api/inventory/item-kardex/${item}`);
  is('Kardex', `${kardex.item.hasOpeningStock} ${kardex.entries.at(-1)?.type} ${kardex.entries.at(-1)?.totalAmount} ${kardex.entries.at(-1)?.runningWac}`, 'true value -292500000 50000');
  const valueOn = async (day: string) => (await getOk<InventoryValueReport>(h, `/api/reports/inventory-value?asOf=${day}&export=true`)).rows.filter(r => r.itemId === item).map(r => `${r.quantity} x ${r.unitCost}`).join();
  is('stock value of the days', `${await valueOn('2026-07-11')}; ${await valueOn('2026-07-12')}`, '750 x 500000; 650 x 50000');
  const { findOpeningVoucherMismatches } = await import('../../services/inventory/itemOpeningValue.js');
  is('opening vouchers against the Kardex', (await findOpeningVoucherMismatches()).filter(m => m.itemId === item).length, 0);

  // the replay goes on after the correction, from its day
  await importRows(h, [{ date: '1405-05-10', kind: 'consumption', itemCode: code, quantity: '10' }]);
  is('used later', await books(), '640 x 50000; capital -40070000, used 8000000');
  // and back: the difference of the goods that left before is taken back with them
  const back = await correctOpening(h, item, 500_000);
  if (back.status !== 201) wrong.push(`the way back answered ${brief(back)}`);
  is('after the way back', await books(), '640 x 500000; capital -400070000, used 80000000');
  wrong.push(...await s.problems('after the way back'));
  return '800 at 50,000 instead of 500,000: stock 292,500,000 and consumption 67,500,000 less, opening capital 360,000,000 less, and back';
}

async function rowsCase(h: Harness, wrong: string[]): Promise<string> {
  const s = await setup(h);
  const is = expectThat(wrong);
  const capital = await capitalCode();
  const { sale } = await accountCodes();
  const { createTestWarehouse } = await import('../fixtures/factories.js');
  const second = await createTestWarehouse();
  const item = await s.item('product');
  const code = await codeOfItem(h, item);
  await importRows(h, [
    { date: '1405-01-01', kind: 'opening', itemCode: code, quantity: '60', unitCost: '1000', warehouse: s.f.wh },
    { date: '1405-01-01', kind: 'opening', itemCode: code, quantity: '40', unitCost: '1000', warehouse: String(second.code) },
  ]);
  const invoice = await s.post('invoice', [{ itemId: item, quantity: 20, unit_price: 9_000 }]);
  const { version, lines } = await sheetOf(h, item);
  is('rows', lines.map(l => l.quantity).join(), '60,40');
  // 60 at 500 and 40 at 1,000 are worth 700 each
  const first = await h.post(urlOf(item), { version, reason: 'the first row alone', lines: [{ transactionId: lines[0].transactionId, unitPrice: 500 }] });
  if (first.status !== 201) throw new Error(`the correction answered ${brief(first)}`);
  is('stock', `${await itemNow(h, item)}; capital ${await s.balance(capital)}, sold ${await s.balance(sale)}`, '80 x 700; capital -70000, sold 14000');
  is('prices', (await sheetOf(h, item)).lines.map(l => `${l.enteredUnitPrice}>${l.unitPrice}`).join(), '1000>500,1000>1000');
  wrong.push(...await s.problems('after the first row'));
  // both rows at once
  const both = await correctOpening(h, item, 200);
  is('both rows', `${both.status} ${await itemNow(h, item)}; capital ${await s.balance(capital)}`, '201 80 x 200; capital -20000');
  const voided = await h.del(`/api/documents/${invoice}`);
  is('after the void of the sale', `${voided.status} ${await itemNow(h, item)}; sold ${await s.balance(sale)}`, '200 100 x 200; sold 0');
  wrong.push(...await s.problems('after the void of the sale'));

  // an opening of the item form is corrected too, and then no longer taken back as an old opening
  const { orm } = await import('../../db/drizzle.js');
  const { ItemCatalogService } = await import('../../services/items/itemCatalog.service.js');
  const { ItemOpeningService } = await import('../../services/inventory/itemOpening.service.js');
  const openedByForm = async (n: number) => {
    const id = Number((await orm.transaction(tx => ItemCatalogService.createItem({
      type: 'raw_material', code: `OC-${h.tag}-${n}`, name: `ERP-TEST-MARKER opening ${n} ${h.tag}`, unit: 'عدد', category: '', weighted_average_cost: 1500, [`stock_${s.f.wh}`]: 4,
    }, { username: 'reg' }, tx, { canEnterStock: true }))).insertedId);
    await ItemOpeningService.issueItemOpeningVoucher(id, {});
    s.count(id);
    return id;
  };
  const withdrawable = async (id: number) => (await getOk<OldOpeningList>(h, `${IMPORT}/old-openings`)).items.find(i => i.itemId === id)?.withdrawable;
  const old = await openedByForm(0);
  const oldOpening = () => withdrawable(old);
  const free = await oldOpening();
  const formed = await correctOpening(h, old, 1_200);
  is('opening of the item form', `${free} ${formed.status} ${await itemNow(h, old)} ${await oldOpening()}`, 'true 201 4 x 1200 false');

  // corrected while none of it was in stock, so the correction has no Kardex row; then everything that moved is voided
  const gone = await openedByForm(1);
  const left = await s.post('remittance', [{ itemId: gone, quantity: 4, unit_price: 0 }]);
  const next = await s.post('receipt', [{ itemId: gone, quantity: 4, unit_price: 1_000 }]);
  const late = await correctOpening(h, gone, 500);
  const valueRows = Number((await h.q(`SELECT count(*)::int AS n FROM transactions WHERE item_id = $1 AND type = 'value'`, [gone]))[0].n);
  for (const id of [next, left]) {
    const undone = await h.del(`/api/documents/${id}`);
    if (undone.status >= 300) throw new Error(`the void answered ${brief(undone)}`);
  }
  is('an opening corrected when all of it was gone', `${late.status} ${valueRows} ${await itemNow(h, gone)} ${await withdrawable(gone)}`, '201 0 4 x 500 false');
  const taken = await h.post(`${IMPORT}/old-openings/withdraw`, { itemIds: [gone] });
  is('taking it back', `${taken.status} ${(taken.body as { code?: string }).code}`, '409 OLD_OPENING_NOT_WITHDRAWABLE');
  wrong.push(...await s.problems('after an opening corrected when all of it was gone'));

  // the rule of an opening row is written twice, for a query and for a row already read
  const { sql } = await import('drizzle-orm');
  const { OPENING_KARDEX_ROW, isOpeningKardexRow } = await import('../../services/inventory/itemOpeningValue.js');
  const refs = ['ثبت اولیه کالا', 'ثبت موجودی افتتاحیه', 'درون‌ریزی اکسل', 'شمارش', null];
  const kinds = ['in', 'out'].flatMap(type => ['audit', 'receipt', null].flatMap(documentType => refs.flatMap(documentRef =>
    ['موجودی اولیه از فایل اکسل', 'other', null].map(notes => ({ type, documentType, documentRef, notes })))));
  const read = await orm.execute(sql`SELECT t.place FROM (SELECT ordinality AS place, 0 AS is_deleted, j->>'type' AS type, j->>'documentType' AS document_type, j->>'documentRef' AS document_ref, j->>'notes' AS notes
      FROM jsonb_array_elements(${JSON.stringify(kinds)}::jsonb) WITH ORDINALITY AS list(j, ordinality)) t WHERE ${OPENING_KARDEX_ROW} ORDER BY t.place`);
  is('opening rows by the two rules', kinds.flatMap((row, place) => (isOpeningKardexRow(row) ? [place + 1] : [])).join(), read.rows.map(r => Number(r.place)).join());
  return 'one row of two, then both; the void of the sale brought 20 back at 200';
}

async function refusalsCase(h: Harness, wrong: string[]): Promise<string> {
  const s = await setup(h);
  const item = await s.item();
  await openedWith(h, item, 5, 3_000);
  await s.post('remittance', [{ itemId: item, quantity: 1, unit_price: 0 }]);
  const refused = async (what: string, expected: string, attempt: Promise<{ status: number; body?: unknown }>) => {
    const res = await attempt;
    const got = `${res.status} ${(res.body as { code?: string } | undefined)?.code ?? ''}`.trim();
    if (!got.startsWith(expected)) wrong.push(`${what} answered ${brief(res)}, expected ${expected}`);
  };
  const buyer = await h.sessionWith(['warehouse.view', 'warehouse.in', 'warehouse.out', 'warehouse.history_import', 'accounting.view']);
  await refused('a user without the permission', '403', correctOpening(h, item, 2_000, {}, buyer));
  await refused('no version', '400', correctOpening(h, item, 2_000, { version: undefined }));
  await refused('an old version', '409 OCC_CONFLICT', correctOpening(h, item, 2_000, { version: 999 }));
  await refused('no reason', '400', correctOpening(h, item, 2_000, { reason: ' ' }));
  await refused('a price of zero', '400', correctOpening(h, item, 0));
  await refused('the same price', '422 PURCHASE_CORRECTION_NOTHING_CHANGED', correctOpening(h, item, 3_000));
  await refused('a day after today', '422 PURCHASE_CORRECTION_FUTURE_DATE', correctOpening(h, item, 2_000, { date: '2099-01-01' }));
  await refused('a day before the last movement', '422 PURCHASE_CORRECTION_BACKDATED', correctOpening(h, item, 2_000, { date: '2026-04-01' }));
  const [{ transactionId }] = (await sheetOf(h, item)).lines;
  const neighbour = await s.item();
  await openedWith(h, neighbour, 5, 3_000);
  const others = (await sheetOf(h, neighbour)).lines.map(l => ({ transactionId: l.transactionId, unitPrice: 2_000 }));
  await refused('a row of another item', '422 PURCHASE_CORRECTION_LINE_UNKNOWN', correctOpening(h, item, 2_000, { lines: others }));
  await h.q(`UPDATE items SET weighted_average_cost = 2500 WHERE id = $1`, [neighbour]);
  await refused('an average the Kardex does not make', '409 OPENING_CORRECTION_AVERAGE_MISMATCH', correctOpening(h, neighbour, 2_000));
  await h.q(`UPDATE items SET weighted_average_cost = 3000 WHERE id = $1`, [neighbour]);
  // as old data may hold it: entered at zero, with an average typed on the card
  const entered = (price: number) => h.q(`UPDATE transactions SET unit_price = $2, total_price = quantity * $2 WHERE id = $1`, [others[0].transactionId, price]);
  await entered(0);
  await refused('an average no row of the Kardex holds', '409 OPENING_CORRECTION_AVERAGE_NOT_IN_KARDEX', correctOpening(h, neighbour, 3_000));
  await entered(3_000);
  const emptied = await s.item();
  await openedWith(h, emptied, 5, 3_000);
  await s.post('remittance', [{ itemId: emptied, quantity: 5, unit_price: 0 }]);
  await h.q(`UPDATE transactions SET unit_price = 0, total_price = 0 WHERE item_id = $1`, [emptied]);
  await refused('the same with nothing in stock', '409 OPENING_CORRECTION_AVERAGE_NOT_IN_KARDEX', correctOpening(h, emptied, 3_000));
  await h.q(`UPDATE transactions SET unit_price = 3000, total_price = quantity * 3000 WHERE item_id = $1`, [emptied]);
  const bought = await s.item();
  await s.post('receipt', [{ itemId: bought, quantity: 5, unit_price: 200_000 }]);
  await refused('an item without opening stock', '404 OPENING_CORRECTION_NO_OPENING', h.get(urlOf(bought)));

  // two users with the same sheet: the second one looks again
  const { version } = await sheetOf(h, item);
  const input = { version, reason: 'at the same time', lines: [{ transactionId, unitPrice: 2_000 }] };
  const answers = (await Promise.all([h.post(urlOf(item), input), h.post(urlOf(item), { ...input, reason: 'and again' })])).map(r => r.status).sort().join();
  if (answers !== '201,409') wrong.push(`two corrections at once answered ${answers}, expected 201,409`);
  wrong.push(...await s.problems('after two corrections at once'));

  // the item's definition waits for its approval
  const [definition] = await h.q(`INSERT INTO workflow_definitions (code, title, entity_type, version, is_active) VALUES ($1, $1, 'item', 1, 0) RETURNING id`, [`OC-${h.tag}`]);
  const [state] = await h.q(`INSERT INTO workflow_states (workflow_definition_id, state_key, title, state_type, step_order) VALUES ($1, 'a', 'a', 'initial', 1) RETURNING id`, [definition.id]);
  const [instance] = await h.q(`INSERT INTO workflow_instances (workflow_definition_id, entity_type, entity_id, current_state_id, status) VALUES ($1, 'item', $2, $3, 'IN_PROGRESS') RETURNING id`, [definition.id, String(item), state.id]);
  await refused('an item whose definition waits', '409 OPENING_CORRECTION_ITEM_PENDING', correctOpening(h, item, 1_000));
  await h.q(`DELETE FROM workflow_instances WHERE id = $1`, [instance.id]);
  await h.q(`DELETE FROM workflow_states WHERE id = $1`, [state.id]);
  await h.q(`DELETE FROM workflow_definitions WHERE id = $1`, [definition.id]);
  return 'permission, version, reason, price, day, other rows and a waiting item refused';
}

/** in a schema of its own, so the lock holds no other test */
async function lockedCase(wrong: string[]): Promise<string> {
  const h = await createHarness();
  try {
    const s = await setup(h);
    const item = await s.item();
    await openedWith(h, item, 5, 3_000);
    await h.q(`UPDATE journal_vouchers SET status = 'approved' WHERE status = 'draft' AND is_deleted = 0`);
    const locked = await h.put('/api/accounting/lock', { lockDate: '2026-04-30', version: 1 });
    if (locked.status >= 300) throw new Error(`the lock answered ${brief(locked)}`);
    const { earliestDate, startDate } = await sheetOf(h, item);
    if (`${earliestDate} ${startDate}` !== '2026-03-21 2026-05-01') wrong.push(`the window starts at ${startDate}, the last movement is on ${earliestDate}`);
    for (const [date, expected] of [['2026-04-30', '409 ACCOUNTS_LOCKED'], ['2026-05-01', '201']]) {
      const res = await correctOpening(h, item, 1_000, { date });
      const got = `${res.status} ${(res.body as { code?: string } | undefined)?.code ?? ''}`.trim();
      if (got !== expected) wrong.push(`a correction on ${date} answered ${brief(res)}, expected ${expected}`);
    }
    return 'refused on the locked day, recorded on the day after it';
  } finally {
    await h.cleanup();
  }
}
