import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { PurchaseCorrectionPreview } from '../../lib/documents/purchaseCorrection.js';
import type { PurchaseCostSheet } from '../../lib/documents/purchaseCost.js';
import type { AgingReport } from '../../lib/reports/agingReport.js';
import type { PurchaseReport } from '../../lib/reports/purchaseReport.js';
import { brief } from './documentEntryTests.js';
import { flowSetup } from './purchaseCorrectionFlowTests.js';
import { correct, getOk, itemNow, type Q } from './purchaseCorrectionV12Tests.js';
import { createProject, runReservationCases } from './stockReservationTests.js';

/**
 * v12: what a purchase costs beside its price (freight, unloading), owed to its own party and spread over the goods of the
 * receipt, also after a part of them left; and the first cost of goods that a stock count found. Through the real Express
 * routes; after every step the stock value equals the ledger and every voucher balances.
 */
export async function runPurchaseCostTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_purchase_cost_freight_v12',
      'v12: freight recorded after a part of the goods was sold goes to the stock and the cost of sales, is owed to the carrier and not to the supplier, stays through a price correction and is taken back whole',
      ['purchase_cost', 'inventory', 'documents', 'reports'], freightCase],
    ['reg_purchase_cost_shares_v12',
      'v12: a cost is spread in whole rials by value or by quantity, in rials or in a foreign currency at its own rate, over the lines that have a price',
      ['purchase_cost', 'currency', 'inventory'], sharesCase],
    ['reg_purchase_cost_refusals_v12',
      'v12: a cost needs the permission, a supplier on the list, an amount, the version the user saw and a day after the last movement; it is taken back once',
      ['purchase_cost', 'permission', 'occ'], refusalsCase],
    ['reg_count_cost_v12',
      'v12: goods a stock count found without a cost get their first cost on the count: they can be sold, a purchase made meanwhile keeps its share, and the count is voided after the cost is set back to zero',
      ['purchase_cost', 'inventory', 'stock_count'], foundGoodsCase],
    ['reg_count_cost_twice_v12',
      'v12: goods found by two counts of one item stand at the cost of the first until they get their own, and go back to it; a count that also missed some, and goods a project gave back, can be set to zero and leave nothing on any account; goods missed without a cost come back without one',
      ['purchase_cost', 'inventory', 'stock_count', 'projects'], foundTwiceCase],
  ]);
}

const M = 1_000_000;
const codeOf = (res: { body?: unknown }) => (res.body as { code?: string })?.code;

export async function costSetup(h: Harness, wrong: string[]) {
  const base = await flowSetup(h, wrong);
  const { testSupplier } = await import('../fixtures/factories.js');
  const carrierName = await testSupplier(`P7 carrier ${h.tag}`);
  const [carrier] = await h.q(`SELECT id FROM customers WHERE name = $1 AND is_deleted = 0`, [carrierName]);
  const carrierId = Number(carrier.id);
  const url = (documentId: number, more = '') => `/api/documents/${documentId}/purchase-costs${more}`;
  const sheet = (documentId: number) => getOk<PurchaseCostSheet>(h, url(documentId));
  const body = async (documentId: number, cost: Q) => ({ version: (await sheet(documentId)).version, title: 'freight', partyId: carrierId, basis: 'value', currency: 'IRR', ...cost });
  return {
    ...base, carrierId, carrierName, sheet, url,
    preview: async (documentId: number, cost: Q) => h.post(url(documentId, '/preview'), await body(documentId, cost)),
    add: async (documentId: number, cost: Q, session = h.admin) => h.post(url(documentId), await body(documentId, cost), session),
    cancel: async (documentId: number, costId: number, extra: Q = {}) =>
      h.post(url(documentId, `/${costId}/cancel`), { version: (await sheet(documentId)).version, reason: 'entered twice', ...extra }),
    /** what the open payables list says is owed to the carrier */
    owed: async () => {
      const report = await getOk<AgingReport>(h, `/api/reports/aging?kind=payable&asOf=${base.s.f.today}&partyId=${carrierId}`);
      return Number(report.totals.balance);
    },
    refused: async (what: string, expected: string, attempt: Promise<{ status: number; body?: unknown }>) => {
      const res = await attempt;
      if (`${res.status} ${codeOf(res)}` !== expected) wrong.push(`${what} answered ${brief(res)}, expected ${expected}`);
    },
  };
}

async function freightCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, codes, ok, books, undo, preview, add, cancel, sheet, owed, refused } = await costSetup(h, wrong);
  const [dear, cheap] = [await s.item('product'), await s.item()];
  const purchases = () => getOk<PurchaseReport>(h, `/api/reports/purchases?from=${s.f.today}&to=${s.f.today}`);
  const receipt = await s.post('receipt', [{ itemId: dear, quantity: 10, unit_price: 3 * M }, { itemId: cheap, quantity: 5, unit_price: 2 * M }]);
  await s.post('invoice', [{ itemId: dear, quantity: 2, unit_price: 5 * M }]);
  const before = await purchases();
  const owedBefore = (await getOk<Q>(h, `/api/documents/${receipt}`)).payableAmount;

  const seen = await preview(receipt, { amount: 4 * M });
  const effect = seen.body as PurchaseCorrectionPreview;
  is('preview', `${seen.status} ${effect.amount} ${effect.stockRial} ${effect.used?.map(u => u.amount).join()} ${effect.items?.map(i => `${i.averageBefore}>${i.averageAfter}`).join()}`,
    `200 ${4 * M} ${3.4 * M} ${0.6 * M} ${3 * M}>${3.3 * M},${2 * M}>${2.2 * M}`);
  is('stock after the preview', await itemNow(h, dear), `8 x ${3 * M}`);

  await ok('the freight', add(receipt, { amount: 4 * M, title: 'freight of the truck' }));
  await books('after the freight', dear, `8 x ${3.3 * M}`, [[codes.sale, 6.6 * M]]);
  is('stock of the other line', await itemNow(h, cheap), `5 x ${2.2 * M}`);
  is('owed to the carrier', await owed(), 4 * M);
  is('owed for the receipt', (await getOk<Q>(h, `/api/documents/${receipt}`)).payableAmount, owedBefore);
  const after = await purchases();
  is('purchase report', `${after.totals.net} ${after.totals.correction} ${after.ledger?.unexplained}`, `${before.totals.net} ${before.totals.correction} ${before.ledger?.unexplained}`);
  is('price of the lines', (await s.sheet(receipt)).lines.map(l => l.unitPrice).join(), `${3 * M},${2 * M}`);
  is('price corrections of the document', (await s.sheet(receipt)).corrections.length, 0);
  const voucher = await h.q(`SELECT v.id, v.reference_module AS module FROM journal_vouchers v JOIN purchase_corrections p ON p.voucher_id = v.id WHERE p.document_id = $1`, [receipt]);
  is('voucher of the freight', voucher.map(v => v.module).join(), 'purchase_cost');
  await refused('deleting its voucher', '409 VOUCHER_HAS_SOURCE', h.del(`/api/accounting/vouchers/${voucher[0]?.id}`));
  is('text of its voucher', (await h.q(`SELECT description AS text FROM journal_vouchers WHERE id = $1`, [voucher[0]?.id]))[0]?.text?.toString().split('، ')[1], 'freight of the truck');

  // goods that come back bring their freight with them, and the price is corrected without losing it
  const back = await s.post('invoice', [{ itemId: dear, quantity: 1, unit_price: 5 * M }]);
  await undo('voiding a later sale', back);
  const priced = (await s.sheet(receipt)).lines[0].documentItemId;
  await ok('the price correction', correct(h, s, receipt, [{ documentItemId: priced, unitPrice: 3.1 * M }]));
  await books('after the price correction', dear, `8 x ${3.4 * M}`, [[codes.sale, 6.8 * M]]);
  await refused('marking a line with freight as donated', '422 PURCHASE_CORRECTION_PRICED_LINE_DONATED', correct(h, s, receipt, [{ documentItemId: priced, unitPrice: 0, donated: true }]));

  const [cost] = (await sheet(receipt)).costs;
  is('cost in the list', `${cost?.title} ${cost?.amount} ${cost?.currency} ${cost?.goodsRial} ${cost?.canceled}`, `freight of the truck ${4 * M} IRR ${4 * M} false`);
  await ok('taking the freight back', cancel(receipt, cost.id));
  await books('after taking the freight back', dear, `8 x ${3.1 * M}`, [[codes.sale, 6.2 * M]]);
  is('stock of the other line at the end', await itemNow(h, cheap), `5 x ${2 * M}`);
  is('owed to the carrier at the end', await owed(), 0);
  is('costs in the list at the end', (await sheet(receipt)).costs.map(c => `${c.amount} ${c.canceled} ${c.canceledByName === c.createdByName} ${Number(c.cancelVoucherNumber) > Number(c.voucherNumber)}`).join(), `${4 * M} true true true`);
  await refused('taking it back again', '409 PURCHASE_COST_CANCELED', cancel(receipt, cost.id));
  const [taken] = await h.q(`SELECT voucher_id AS id FROM purchase_corrections WHERE cancels_id = $1`, [cost.id]);
  const kept = await h.del(`/api/accounting/vouchers/${taken?.id}`);
  if (kept.status !== 409 || !JSON.stringify(kept.body).includes('هزینه را دوباره ثبت کنید')) wrong.push(`deleting the voucher of a cost taken back answered ${brief(kept)}, expected the way to record it again`);
  await ok('the price back', correct(h, s, receipt, [{ documentItemId: priced, unitPrice: 3 * M }]));
  for (const invoice of (await h.q(`SELECT DISTINCT d.id FROM documents d JOIN document_items i ON i.document_id = d.id WHERE d.type = 'invoice' AND d.is_deleted = 0 AND i.item_id = $1`, [dear])).map(r => Number(r.id))) {
    await undo('voiding the sale', invoice);
  }
  await undo('voiding the receipt', receipt);
  wrong.push(...await s.problems('after voiding the receipt'));
  return 'freight of 4,000,000 on two lines: stock, cost of sales and the carrier, there and back';
}

async function sharesCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, ok, books, add, cancel, sheet, owed, refused } = await costSetup(h, wrong);
  const items = [await s.item(), await s.item(), await s.item()];
  // the third line came without a price: it is donated and takes no share
  const receipt = await s.post('receipt', [
    { itemId: items[0], quantity: 1, unit_price: 700_000 }, { itemId: items[1], quantity: 2, unit_price: 350_000 }, { itemId: items[2], quantity: 7, unit_price: 100_000 },
  ]);
  const average = async (index: number) => (await itemNow(h, items[index])).split(' x ')[1];
  const averages = async () => [await average(0), await average(1), await average(2)].join();
  await ok('a cost by value', add(receipt, { amount: 1_000_000 }));
  await books('after a cost by value', items[0], '1 x 1033334', []);
  is('averages by value', await averages(), `1033334,${(700_000 + 333_333) / 2},${fixed((700_000 + 333_333) / 7)}`);
  await ok('a cost by quantity', add(receipt, { amount: 1_000_000, basis: 'quantity', title: 'unloading' }));
  is('averages by quantity', await averages(), `1133334,${(700_000 + 333_333 + 200_000) / 2},${fixed((700_000 + 333_333 + 700_000) / 7)}`);
  is('owed for both', await owed(), 2_000_000);
  wrong.push(...await s.problems('after two costs'));

  await ok('a foreign cost', add(receipt, { amount: 12.5, currency: 'EUR', exchangeRate: 612_345.67, title: 'customs' }));
  const foreign = (await sheet(receipt)).costs[0];
  is('foreign cost', `${foreign.amount} ${foreign.currency} ${foreign.exchangeRate} ${foreign.goodsRial}`, '12.5 EUR 612345.67 7654321');
  wrong.push(...await s.problems('after the foreign cost'));
  await refused('voiding the receipt with its costs', '409 DOCUMENT_HAS_PURCHASE_COST', h.del(`/api/documents/${receipt}`));
  await ok('taking the foreign cost back', cancel(receipt, foreign.id));
  is('averages after taking the foreign cost back', await averages(), `1133334,${(700_000 + 333_333 + 200_000) / 2},${fixed((700_000 + 333_333 + 700_000) / 7)}`);
  is('owed after taking it back', await owed(), 2_000_000);
  wrong.push(...await s.problems('after taking the foreign cost back'));

  const [priced, free, length] = [await s.item(), await s.item(), await s.item()];
  await h.q(`UPDATE items SET unit = 'متر' WHERE id = $1`, [length]);
  await s.post('receipt', [{ itemId: free, quantity: 4, unit_price: 50_000 }]);
  const mixed = await s.post('receipt', [{ itemId: priced, quantity: 2, unit_price: 100_000 }, { itemId: free, quantity: 4, unit_price: 0, donated: true }]);
  await ok('a cost beside donated goods', add(mixed, { amount: 10_000 }));
  is('the priced line', await itemNow(h, priced), '2 x 105000');
  is('the donated line', await itemNow(h, free), '8 x 50000');
  // the donated line gets a price, takes a cost, and is then no gift until the cost is taken back
  const gift = (await s.sheet(mixed)).lines[1].documentItemId;
  await ok('a price for the donated line', correct(h, s, mixed, [{ documentItemId: gift, unitPrice: 60_000 }]));
  await ok('a cost of both lines', add(mixed, { amount: 44_000, title: 'unloading' }));
  await refused('marking a line with a cost as donated', '422 PURCHASE_CORRECTION_DONATED_WITH_COST', correct(h, s, mixed, [{ documentItemId: gift, unitPrice: 0, donated: true }]));
  const donated = await s.post('receipt', [{ itemId: free, quantity: 1, unit_price: 0, donated: true }]);
  await refused('a cost of donated goods alone', '422 PURCHASE_COST_NO_PRICED_LINE', add(donated, { amount: 10_000 }));
  // the supplier's row keeps the rate of the document where the rials fit it
  const plain = await s.post('receipt', [{ itemId: priced, quantity: 3, unit_price: 12.34 }], { currency: 'EUR', exchangeRate: 612_345.67 });
  const [supplierRow] = await h.q(`SELECT i.exchange_rate::float8 AS rate FROM journal_voucher_items i JOIN journal_vouchers v ON v.id = i.voucher_id WHERE v.source_document_id = $1 AND i.is_deleted = 0 AND i.detailed_type = 'supplier'`, [plain]);
  is('rate of the supplier', supplierRow?.rate, 612_345.67);
  const units = await s.post('receipt', [{ itemId: priced, quantity: 2, unit_price: 100_000 }, { itemId: length, quantity: 4, unit_price: 10_000 }]);
  await refused('by quantity over two units', '422 PURCHASE_COST_MIXED_UNITS', add(units, { amount: 10_000, basis: 'quantity' }));
  // a line worth less than half a rial takes no cost
  const tiny = await s.post('receipt', [{ itemId: await s.item(), quantity: 0.0001, unit_price: 1000 }]);
  await refused('a cost of a line worth nothing', '422 PURCHASE_COST_NO_PRICED_LINE', add(tiny, { amount: 10_000 }));
  wrong.push(...await s.problems('at the end'));
  return 'whole rials by value and by quantity, 12.5 EUR, donated lines left out';
}
const fixed = (value: number) => Number(value.toFixed(4));

async function refusalsCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, add, cancel, sheet, refused, url, carrierId } = await costSetup(h, wrong);
  const item = await s.item();
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 5, unit_price: 200_000 }]);
  const buyer = await h.sessionWith(['documents.create', 'documents.view', 'warehouse.view', 'accounting.view']);
  const forbidden = await add(receipt, { amount: 10_000 }, buyer);
  is('a user without the permission', forbidden.status, 403);
  await refused('an old version', '409 OCC_CONFLICT', add(receipt, { amount: 10_000, version: 999 }));
  for (const [what, cost] of [['no amount', { amount: 0 }], ['a negative amount', { amount: -5 }], ['a part of a rial', { amount: 10.5 }], ['no title', { amount: 10_000, title: ' ' }],
    ['no party', { amount: 10_000, partyId: null }], ['another way to spread', { amount: 10_000, basis: 'weight' }], ['a foreign amount without a rate', { amount: 10, currency: 'EUR' }]] as Array<[string, Q]>) {
    const res = await add(receipt, cost);
    if (res.status !== 422 && res.status !== 400) wrong.push(`${what} answered ${brief(res)}, expected a refusal`);
  }
  await refused('a day after today', '422 PURCHASE_CORRECTION_FUTURE_DATE', add(receipt, { amount: 10_000, date: '2099-01-01' }));
  await refused('a day before the receipt', '422 PURCHASE_CORRECTION_BACKDATED', add(receipt, { amount: 10_000, date: '2026-04-01' }));
  const [customer] = await h.q(`INSERT INTO customers (name, party_type, phone, version, is_deleted) VALUES ($1, 'customer', '', 1, 0) RETURNING id`, [`P7 buyer ${h.tag}`]);
  const [gone] = await h.q(`INSERT INTO customers (name, party_type, phone, version, is_deleted) VALUES ($1, 'supplier', '', 1, 1) RETURNING id`, [`P7 gone ${h.tag}`]);
  await refused('a party that only buys', '422 DOCUMENT_PARTY_KIND_MISMATCH', add(receipt, { amount: 10_000, partyId: Number(customer.id) }));
  await refused('a deleted party', '422 DOCUMENT_PARTY_INVALID', add(receipt, { amount: 10_000, partyId: Number(gone.id) }));
  const sale = await s.post('invoice', [{ itemId: item, quantity: 1, unit_price: 300_000 }]);
  await refused('the costs of an invoice', '422 PURCHASE_CORRECTION_NOT_PURCHASE', h.get(url(sale)));
  is('recorded so far', (await h.q(`SELECT COUNT(*)::int AS n FROM purchase_corrections WHERE document_id = $1`, [receipt]))[0]?.n, 0);

  const done = await add(receipt, { amount: 10_000 });
  is('a right cost', done.status, 201);
  const [cost] = (await sheet(receipt)).costs;
  await refused('a cost of another document', '404 PURCHASE_COST_NOT_FOUND', cancel(await s.post('receipt', [{ itemId: item, quantity: 1, unit_price: 200_000 }]), cost.id));
  await refused('taking it back before the last movement', '422 PURCHASE_CORRECTION_BACKDATED', cancel(receipt, cost.id, { date: '2026-04-01' }));
  const removed = await h.del(`/api/customers/${carrierId}`);
  if (removed.status < 400) wrong.push(`deleting a party that is owed the freight answered ${brief(removed)}, expected a refusal`);
  wrong.push(...await s.problems('at the end'));
  return 'permission, version, amount, title, party, spread, rate and day refused; another document and a party in use too';
}

async function foundGoodsCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, codes, ok, books, undo, refused } = await costSetup(h, wrong);
  const item = await s.item('product');
  const count = (physical: number, system: number, itemId = item) => s.post('audit', [{ itemId, quantity: physical, physical_stock: physical, system_stock: system }], { location: s.f.wh });
  const found = await count(10, 0);
  const sale = (quantity: number) => h.post('/api/documents', s.f.doc('invoice', 'final', [{ itemId: item, quantity, unit_price: 500_000, location: s.f.wh }]));
  const early = await sale(1);
  if (early.status !== 400 && early.status !== 422) wrong.push(`selling goods without a cost answered ${brief(early)}, expected a refusal`);
  else if (!JSON.stringify(early.body).includes('شمارش')) wrong.push(`the refusal does not name the way out: ${brief(early)}`);

  const sheet = await s.sheet(found);
  is('lines of the count', sheet.lines.map(l => `${l.quantity} at ${l.unitPrice}`).join(), '10 at 0');
  const line = sheet.lines[0]?.documentItemId;
  const cost = (unitPrice: number) => correct(h, s, found, [{ documentItemId: line, unitPrice }]);
  // a purchase of the same goods before the count got its cost: the average was cut in half until then
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 100_000 }]);
  is('average with goods without a cost', await itemNow(h, item), '20 x 50000');
  await ok('the first cost', cost(80_000));
  await books('after the first cost', item, '20 x 90000', [[codes.count, -800_000]]);
  is('paid documents', (await h.q(`SELECT COALESCE(SUM(amount), 0)::float8 AS n FROM purchase_corrections WHERE document_id = $1`, [found]))[0]?.n, 0);
  const sold = await sale(5);
  is('the sale', sold.status, 200);
  await ok('a better cost', cost(100_000));
  await books('after a better cost', item, '15 x 100000', [[codes.count, -1 * M], [codes.sale, 500_000]]);
  await refused('goods of a count as donated', '422 PURCHASE_CORRECTION_COUNT_DONATED', correct(h, s, found, [{ documentItemId: line, unitPrice: 0, donated: true }]));
  await refused('voiding the count with its cost', '409 DOCUMENT_HAS_PRICE_CORRECTION', h.del(`/api/documents/${found}`));

  // back to nothing: the count is voided as before
  await undo('voiding the sale', Number((sold.body as Q).docId));
  await undo('voiding the receipt', receipt);
  await books('with the found goods alone', item, '10 x 100000', [[codes.count, -1 * M]]);
  await ok('the cost back to zero', cost(0));
  await books('after the cost went back to zero', item, '10 x 0', [[codes.count, 0]]);
  await undo('voiding the count', found);
  wrong.push(...await s.problems('after voiding the count'));

  // goods sold at the found cost would come back worthless, so the cost is not set to zero while they are out
  const gone = await s.item('product');
  const second = await count(3, 0, gone);
  const goneLine = (await s.sheet(second)).lines[0]?.documentItemId;
  const goneCost = (unitPrice: number) => correct(h, s, second, [{ documentItemId: goneLine, unitPrice }]);
  await ok('the cost of the second count', goneCost(80_000));
  const all = await s.post('invoice', [{ itemId: gone, quantity: 3, unit_price: 500_000 }]);
  await refused('zero for goods that were sold', '409 PURCHASE_CORRECTION_COUNT_USED', goneCost(0));
  await s.post('receipt', [{ itemId: gone, quantity: 5, unit_price: 100_000 }]);
  await refused('zero for sold goods with others in the stock', '409 PURCHASE_CORRECTION_COUNT_USED', goneCost(0));
  // a sale and its return that both stand can be voided one after the other
  const back = await s.post('return', [{ itemId: gone, quantity: 3, unit_price: 500_000 }], { returnOfDocumentId: all });
  await refused('zero for sold goods that were returned', '409 PURCHASE_CORRECTION_COUNT_USED', goneCost(0));
  await undo('voiding the return', back);
  await undo('voiding the sale of all', all);
  await ok('zero after they came back', goneCost(0));
  await books('after the second count went back to zero', gone, '8 x 62500', []);
  await undo('voiding the second count', second);
  await books('with the bought goods alone', gone, '5 x 100000', []);

  // goods that were found and lost before anyone gave them a cost do not stand in the way of the ones found later
  const lost = await s.item();
  await count(3, 0, lost);
  await count(0, 3, lost);
  const third = await count(5, 0, lost);
  await ok('the cost of goods found after others were lost', correct(h, s, third, [{ documentItemId: (await s.sheet(third)).lines[0]?.documentItemId, unitPrice: 80_000 }]));
  await books('after their cost', lost, '5 x 80000', []);

  // goods that have an average came in at it, so their count has nothing to price
  const known = await s.item();
  await s.post('receipt', [{ itemId: known, quantity: 5, unit_price: 10_000 }]);
  is('lines of a count of goods with a cost', (await s.sheet(await count(7, 5, known))).lines.length, 0);
  return 'found at 0, priced at 80,000 then 100,000, sold, set back and voided';
}

async function foundTwiceCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, codes, ok, books, undo, refused } = await costSetup(h, wrong);
  const line = (itemId: number, physical: number, system: number, location = s.f.wh) => ({ itemId, quantity: physical, physical_stock: physical, system_stock: system, location });
  const count = (...lines: Q[]) => s.post('audit', lines);
  const price = async (document: number, unitPrice: number) => correct(h, s, document, [{ documentItemId: (await s.sheet(document)).lines[0]?.documentItemId, unitPrice }]);

  const twice = await s.item();
  const [one, two] = [await count(line(twice, 7, 0)), await count(line(twice, 12, 7))];
  await ok('the cost of the first ones', price(one, 600_000));
  await books('both at the cost of the first ones', twice, '12 x 600000', [[codes.count, -7.2 * M]]);
  await ok('a cost for the second ones', price(two, 300_000));
  await books('each at its own cost', twice, '12 x 475000', [[codes.count, -5.7 * M]]);
  await ok('a better cost for the first ones', price(one, 500_000));
  await ok('the second ones without a cost of their own', price(two, 0));
  await books('both at the cost of the first ones again', twice, '12 x 500000', [[codes.count, -6 * M], [codes.donated, 0]]);
  await undo('voiding the count of the second ones', two);
  await books('with the first ones alone', twice, '7 x 500000', [[codes.count, -3.5 * M]]);
  await ok('the first ones back to zero', price(one, 0));
  await books('without a cost', twice, '7 x 0', [[codes.count, 0]]);
  await undo('voiding the count of the first ones', one);

  // the second ones entered at the average of the first: when nothing stands behind that any more they have no cost either
  const later = await s.item();
  const first = await count(line(later, 5, 0));
  await ok('a cost before the second count', price(first, 80_000));
  const second = await count(line(later, 10, 5));
  await ok('a lower cost', price(first, 40_000));
  await books('all at the lower cost', later, '10 x 40000', [[codes.count, -400_000]]);
  await ok('no cost', price(first, 0));
  await books('all without a cost', later, '10 x 0', [[codes.count, 0]]);
  await undo('voiding the second count', second);
  await undo('voiding the first count', first);

  // one count found three in a warehouse and missed three in another: the missed ones come back only with that count itself
  const { createTestWarehouse } = await import('../fixtures/factories.js');
  const other = String((await createTestWarehouse({ name: `P7 second warehouse ${h.tag}` })).code);
  for (const bought of [false, true]) {
    const moved = await s.item();
    const [before, both] = [await count(line(moved, 5, 0), line(moved, 5, 0, other)), await count(line(moved, 8, 5), line(moved, 2, 5, other))];
    for (const unitPrice of bought ? [100_000] : [100_000, 50_000]) await ok('a cost for the ones found', price(both, unitPrice));
    const receipt = bought ? await s.post('receipt', [{ itemId: moved, quantity: 10, unit_price: 50_000 }]) : null;
    const stock = bought ? '20 x 25000' : '10 x 0';
    await ok('no cost for the ones found', price(both, 0));
    await books('without a cost for the ones found', moved, stock, [[codes.count, 0]]);
    await undo('voiding the count that found and missed', both);
    await books('as before that count', moved, stock, [[codes.count, 0]]);
    if (receipt) await undo('voiding the receipt', receipt);
    await undo('voiding the count before it', before);
    await books('with nothing left', moved, '0 x 0', [[codes.count, 0]]);
  }

  // missed before anyone gave the item a cost, and back after a purchase: they come back without one
  const early = await s.item();
  await count(line(early, 5, 0));
  const missed = await count(line(early, 3, 5));
  const dear = await s.post('receipt', [{ itemId: early, quantity: 5, unit_price: 80_000 }]);
  await books('with the bought goods', early, '8 x 50000', [[codes.count, 0]]);
  await undo('voiding the count that missed two', missed);
  await books('with the two back', early, '10 x 40000', [[codes.count, 0]]);
  await ok('a dearer receipt', correct(h, s, dear, [{ documentItemId: (await s.sheet(dear)).lines[0]?.documentItemId, unitPrice: 160_000 }]));
  await books('after the dearer receipt', early, '10 x 80000', [[codes.count, 0]]);

  // the average is stored to 4 decimals: what a voided receipt leaves of goods without a cost is nothing, not the old average
  const free = await s.item();
  const five = await count(line(free, 5, 0));
  const odd = await s.post('receipt', [{ itemId: free, quantity: 6, unit_price: 10_001 }]);
  await ok('a cost beside bought goods', price(five, 61_111));
  await ok('and none again', price(five, 0));
  await undo('voiding the receipt with an odd average', odd);
  await books('the goods without a cost alone', free, '5 x 0', [[codes.count, 0]]);

  // a later count missed all of them: with nothing in stock their cost is not set to zero until that count is voided
  await ok('a cost before all are missed', price(five, 80_000));
  const none = await count(line(free, 0, 5));
  await refused('zero with nothing in stock', '409 PURCHASE_CORRECTION_COUNT_USED', price(five, 0));
  await undo('voiding the count that missed all', none);
  await ok('zero with all of them back', price(five, 0));
  await undo('voiding the count that found them', five);
  await books('with none left', free, '0 x 0', [[codes.count, 0]]);

  // goods in a project come back by its release, and stay for good
  const used = await s.item();
  const found = await count(line(used, 7, 0));
  await ok('a cost for goods a project takes', price(found, 80_001));
  const project = await createProject(h, { sections: [], manualPurchaseItems: [], isFinalized: false });
  await ok('the allocation', h.post('/api/inventory/allocations/allocate', { projectId: project, allocations: [{ itemId: used, quantity: 3 }] }));
  await refused('zero while the project has some', '409 PURCHASE_CORRECTION_COUNT_USED', price(found, 0));
  const [allocation] = await h.q(`SELECT MAX(id) AS id FROM project_bom_allocations WHERE item_id = $1`, [used]);
  await ok('the release', h.post(`/api/inventory/allocations/${allocation.id}/release`, { reason: 'not needed' }));
  await ok('zero after the release', price(found, 0));
  await books('after the release', used, '7 x 0', [[codes.count, 0]]);
  wrong.push(...await s.problems('at the end'));
  return 'two counts priced, set back and voided; found and missed in one count; allocated and released';
}
