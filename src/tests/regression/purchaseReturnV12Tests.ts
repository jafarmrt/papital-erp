import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { PurchaseReturnSheet } from '../../lib/documents/purchaseReturn.js';
import type { AgingReport } from '../../lib/reports/agingReport.js';
import { costSetup } from './purchaseCostV12Tests.js';
import { correct, getOk, itemNow, type Q } from './purchaseCorrectionV12Tests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12: goods of a receipt that go back to their supplier, through the real Express routes. The supplier's account goes back
 * by what they were bought for, and the goods that stay keep their own cost; after every step the stock value equals the
 * ledger, the Kardex replay gives the same average and every voucher balances (`invariantProblems`).
 */
export async function runPurchaseReturnTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_purchase_return_partial_v12',
      'v12: a part of a receipt and later the rest goes back to the supplier: the goods that stay keep their own cost, the receipt owes less, a void brings the goods and the debt back',
      ['purchase_return', 'inventory', 'documents'], partialCase],
    ['reg_purchase_return_refusals_v12',
      'v12: a return needs its receipt, its permission, its terms and its day; no more goes back than came in at a price and is still in the warehouse; a receipt with a return is neither voided nor repriced',
      ['purchase_return', 'permission', 'documents'], refusalsCase],
    ['reg_purchase_return_currency_v12',
      'v12: goods bought in a foreign currency go back at the rate of the receipt, and a return that closes the supplier\'s balance leaves no rials behind',
      ['purchase_return', 'currency', 'accounting'], currencyCase],
    ['reg_purchase_return_costs_v12',
      'v12: freight the supplier does not give back, before or after the return, a corrected price, and goods whose cost the stock no longer holds: the rest goes to the stock difference account',
      ['purchase_return', 'purchase_cost', 'inventory'], costsCase],
    ['reg_purchase_return_rounding_v12',
      'v12: fractions of a rial in the cost of goods of a dollar receipt do not stop their return, and a large quantity that goes back leaves the few that stay at the average the Kardex replay gives',
      ['purchase_return', 'currency', 'inventory'], roundingCase],
  ]);
}

const M = 1_000_000;
const RETURN = 'purchase_return';
const PAYABLES = '3001';

export async function returnSetup(h: Harness, wrong: string[]) {
  const base = await costSetup(h, wrong);
  const { s } = base;
  const sheetOf = (receipt: number) => getOk<PurchaseReturnSheet>(h, `/api/documents/${receipt}/purchase-return`);
  const send = (receipt: number | null, lines: Q[], extra: Q = {}, session = h.admin) =>
    h.post('/api/documents', { docType: RETURN, status: 'final', refNumber: 'auto', date: s.f.today, items: lines, returnOfDocumentId: receipt, ...extra }, session);
  return {
    ...base, sheetOf, send,
    /** sends the goods back at the terms of the receipt and gives the id of the return */
    giveBack: async (what: string, receipt: number, lines: Array<[number, number]>, extra: Q = {}) => {
      const res = await send(receipt, lines.map(([itemId, quantity]) => ({ itemId, quantity })), extra);
      await base.ok(what, Promise.resolve(res));
      return Number((res.body as { docId?: unknown })?.docId);
    },
    payable: async (receipt: number) => Number((await getOk<Q>(h, `/api/documents/${receipt}`)).remainingAmount),
    owedTo: async (partyId: number) => Number((await getOk<AgingReport>(h, `/api/reports/aging?kind=payable&asOf=${s.f.today}&partyId=${partyId}`)).totals.balance),
  };
}

async function partialCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, codes, books, undo, giveBack, sheetOf, payable, owedTo } = await returnSetup(h, wrong);
  const item = await s.item('product');
  const dear = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 1 * M }]);
  const [{ party }] = await h.q(`SELECT party_id AS party FROM documents WHERE id = $1`, [dear]);
  await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 2 * M }]);
  const before = await owedTo(Number(party));
  await books('before the return', item, '20 x 1500000', [[PAYABLES, -30 * M], [codes.count, 0]]);

  const first = await giveBack('returning 4', dear, [[item, 4]]);
  await books('after returning 4', item, '16 x 1625000', [[PAYABLES, -26 * M], [codes.count, 0]]);
  is('the receipt owes after the return', await payable(dear), 6 * M);
  is('the supplier is owed after the return', before - await owedTo(Number(party)), 4 * M);
  const sheet = await sheetOf(dear);
  is('sheet', JSON.stringify([sheet.payable, sheet.goods.map(g => [g.received, g.returned, g.unitPrice, g.places.map(p => p.quantity)]), sheet.returns.map(r => [r.id, r.amount])]),
    JSON.stringify([6 * M, [[10, 4, 1 * M, [16]]], [[first, 4 * M]]]));

  const rest = await giveBack('returning the rest', dear, [[item, 6]]);
  await books('after returning the rest', item, '10 x 2000000', [[PAYABLES, -20 * M], [codes.count, 0]]);
  is('the receipt owes after it all went back', await payable(dear), 0);
  await undo('voiding the first return', first);
  await books('after voiding the first return', item, '14 x 1714285.7143', [[PAYABLES, -24 * M]]);
  is('the receipt owes after the void', await payable(dear), 4 * M);
  await undo('voiding the other return', rest);
  await books('after voiding both', item, '20 x 1500000', [[PAYABLES, -30 * M], [codes.count, 0]]);
  await undo('voiding the receipt itself', dear);
  await books('after voiding the receipt', item, '10 x 2000000', [[PAYABLES, -20 * M]]);

  // all of an item goes back: nothing stays and the next receipt starts clean
  const only = await s.item();
  const receipt = await s.post('receipt', [{ itemId: only, quantity: 3, unit_price: 100_000, discount: 1 }]);
  await giveBack('returning everything', receipt, [[only, 1]]);
  await giveBack('returning everything else', receipt, [[only, 2]]);
  is('the receipt with a discount owes', await payable(receipt), 0);
  is('stock of the item', String(await itemNow(h, only)).split(' ')[0], 0);
  wrong.push(...await s.problems('after everything went back'));
  await s.post('receipt', [{ itemId: only, quantity: 5, unit_price: 70_000 }]);
  is('stock after the next receipt', await itemNow(h, only), '5 x 70000');
  return '4 of 10 went back at 1,000,000 out of an average of 1,500,000; both returns voided again, there and back';
}

async function refusalsCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, send, refused, giveBack, books, ok, undo, add, sheetOf, carrierId, carrierName } = await returnSetup(h, wrong);
  const [item, free, other] = [await s.item('product'), await s.item(), await s.item()];
  await s.post('receipt', [{ itemId: free, quantity: 5, unit_price: 1 * M }]);
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 1 * M }, { itemId: free, quantity: 5, unit_price: 0, donated: true }]);
  await s.post('receipt', [{ itemId: other, quantity: 5, unit_price: 1 * M }]);
  const lines = (quantity: number, itemId = item, more: Q = {}) => [{ itemId, quantity, ...more }];
  await refused('a return without a receipt', '422 PURCHASE_RETURN_WITHOUT_RECEIPT', send(null, lines(1)));
  await refused('a draft return', '422 PURCHASE_RETURN_FINAL_ONLY', send(receipt, lines(1), { status: 'draft' }));
  await refused('more than came in', '422 PURCHASE_RETURN_TOO_MUCH', send(receipt, lines(11)));
  await refused('more than came in, in two lines', '422 PURCHASE_RETURN_TOO_MUCH', send(receipt, [...lines(6), ...lines(5)]));
  await refused('donated goods', '422 PURCHASE_RETURN_DONATED', send(receipt, lines(1, free)));
  // a receipt of before the question «donated?», with goods whose price was not written
  const setDonated = (donated: number) => h.q('UPDATE document_items SET donated = $3 WHERE document_id = $1 AND item_id = $2', [receipt, free, donated]);
  await setDonated(0);
  await refused('goods without a price', '422 PURCHASE_RETURN_NO_PRICE', send(receipt, lines(1, free)));
  const unpricedOf = async () => (await sheetOf(receipt)).unpriced.map(g => [g.itemId, g.donated]);
  is('the window about goods without a price', JSON.stringify(await unpricedOf()), JSON.stringify([[free, false]]));
  await setDonated(1);
  is('the window about donated goods', JSON.stringify(await unpricedOf()), JSON.stringify([[free, true]]));
  await refused('goods of another receipt', '422 PURCHASE_RETURN_NOT_ON_RECEIPT', send(receipt, lines(1, other)));
  await refused('another price', '422 PURCHASE_RETURN_TERMS', send(receipt, lines(1, item, { unit_price: 2 * M })));
  await refused('a discount', '422 PURCHASE_RETURN_TERMS', send(receipt, lines(1, item, { unit_price: 1 * M, discount: 5 })));
  const dollars = await s.post('receipt', [{ itemId: item, quantity: 1, unit_price: 1 }], { currency: 'USD', exchangeRate: 1 * M });
  await refused('another rate', '422 PURCHASE_RETURN_TERMS', send(dollars, lines(1), { currency: 'USD', exchangeRate: 2 * M }));
  await h.q('UPDATE documents SET exchange_rate = NULL WHERE id = $1', [dollars]);
  await refused('a dollar receipt without a rate', '422 PURCHASE_RETURN_NO_RATE', send(dollars, lines(1)));
  await h.q('UPDATE documents SET exchange_rate = $2 WHERE id = $1', [dollars, 1 * M]);
  await undo('voiding the dollar receipt', dollars);
  await refused('another currency', '422 PURCHASE_RETURN_TERMS', send(receipt, lines(1), { currency: 'USD', exchangeRate: 500_000 }));
  const yesterday = new Date(Date.parse(`${s.f.today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  await refused('a day before the receipt', '422 PURCHASE_RETURN_BEFORE_RECEIPT', send(receipt, lines(1), { date: yesterday }));
  const invoice = await s.post('invoice', [{ itemId: item, quantity: 8, unit_price: 3 * M }]);
  await refused('goods of an invoice', '422 PURCHASE_RETURN_SOURCE', send(invoice, lines(1)));
  await refused('an unknown receipt', '422 PURCHASE_RETURN_SOURCE', send(2_000_000_000, lines(1)));
  const short = await send(receipt, lines(5));
  is('goods that were sold', short.status, 400);
  const promised = await s.post('invoice', [{ itemId: item, quantity: 1, unit_price: 3 * M }], { status: 'proforma' });
  const reserved = await send(receipt, lines(2));
  is('goods promised to a customer', [reserved.status, JSON.stringify(reserved.body).includes('INSUFFICIENT_STOCK')].join(' '), '400 true');
  await ok('letting the promise go', h.del(`/api/documents/${promised}`));
  const [{ party }] = await h.q('SELECT party_id AS party FROM documents WHERE id = $1', [receipt]);
  await refused('another supplier', '422 RETURN_PARTY_MISMATCH', send(receipt, lines(1), { partyId: carrierId }));
  // a receipt of before the parties had numbers knows its supplier by name only
  await h.q('UPDATE documents SET party_id = NULL WHERE id = $1', [receipt]);
  await refused('another supplier of an old receipt', '422 RETURN_PARTY_MISMATCH', send(receipt, lines(1), { partyId: carrierId, buyerName: carrierName }));
  const [{ name }] = await h.q('SELECT buyer_name AS name FROM documents WHERE id = $1', [receipt]);
  await h.q('UPDATE documents SET buyer_name = NULL WHERE id = $1', [receipt]);
  is('the window of a receipt without a supplier', (await sheetOf(receipt)).hasSupplier, false);
  await refused('a receipt without a supplier', '422 PURCHASE_RETURN_WITHOUT_SUPPLIER', send(receipt, lines(1)));
  await h.q('UPDATE documents SET party_id = $2, buyer_name = $3 WHERE id = $1', [receipt, Number(party), name]);
  const stranger = await h.sessionWith(['warehouse.in', 'documents.view']);
  is('a session without the stock-out permission', (await send(receipt, lines(1), {}, stranger)).status, 403);
  await books('after the refusals', item, '2 x 1000000', [[PAYABLES, -20 * M]]);

  const returned = await giveBack('a price as the receipt has it', receipt, [[item, 1]], { currency: 'IRR' });
  await refused('voiding the receipt', '409 DOCUMENT_HAS_ACTIVE_RETURNS', h.del(`/api/documents/${receipt}`));
  const { lines: sheetLines } = await s.sheet(receipt);
  await refused('correcting the price', '409 DOCUMENT_HAS_ACTIVE_RETURNS', correct(h, s, receipt, [{ documentItemId: sheetLines[0].documentItemId, unitPrice: 2 * M }]));
  await ok('freight after the return', add(receipt, { amount: 1000 }));
  const recorder = await h.sessionWith(['warehouse.out', 'documents.view']);
  is('voiding the return without the permission to void stock documents', (await h.del(`/api/documents/${returned}`, recorder)).status, 403);
  await ok('voiding the return', h.del(`/api/documents/${returned}`, await h.sessionWith(['documents.void_stock', 'documents.view'])));
  await refused('voiding it twice', '404 NOT_FOUND', h.del(`/api/documents/${returned}`));

  const together = await Promise.all([send(receipt, lines(2)), send(receipt, lines(2)), send(receipt, lines(2))]);
  is('three returns of the last 2 at once', together.filter(r => r.status === 200).length, 1);
  wrong.push(...await s.problems('after the returns sent together'));
  return 'every refusal by its code, nothing written; of three returns at once one stands';
}

async function currencyCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, codes, books, undo, giveBack, payable } = await returnSetup(h, wrong);
  const item = await s.item();
  const usd = (exchangeRate: number) => ({ currency: 'USD', exchangeRate });
  const inRials = async (when: string, expected: number) => {
    const [row] = await h.q(
      `SELECT COALESCE(SUM((vi.debit - vi.credit) * COALESCE(NULLIF(vi.exchange_rate, 0), 1)), 0)::float8 AS n FROM journal_voucher_items vi
         JOIN journal_vouchers v ON v.id = vi.voucher_id JOIN accounts a ON a.id = vi.account_id
        WHERE v.is_deleted = 0 AND vi.is_deleted = 0 AND v.id > $1 AND a.code = $2`, [s.mark.voucherIdAfter, PAYABLES]);
    is(`payables in rials ${when}`, row?.n, expected);
  };
  const low = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 5 }], usd(1 * M));
  await books('after the receipt', item, '10 x 5000000', [[PAYABLES, -50]]);
  await inRials('after the receipt', -50 * M);
  await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 5 }], usd(2 * M));
  await giveBack('returning 4 of the first', low, [[item, 4]]);
  await books('after returning 4', item, '16 x 8125000', [[PAYABLES, -80], [codes.count, 0]]);
  await inRials('after returning 4', -130 * M);
  is('the receipt owes in dollars', await payable(low), 30);
  const rest = await giveBack('returning the rest', low, [[item, 6]]);
  await books('after returning the rest', item, '10 x 10000000', [[PAYABLES, -50], [codes.count, 0]]);
  await inRials('after returning the rest', -100 * M);
  await undo('voiding the last return', rest);
  await books('after voiding it', item, '16 x 8125000', [[PAYABLES, -80], [codes.count, 0]]);
  await inRials('after voiding it', -130 * M);
  return 'dollars go back at the rate of their own receipt';
}

async function costsCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, codes, ok, price, books, undo, giveBack, add, payable } = await returnSetup(h, wrong);
  // freight before the return: the supplier gives the price back, the carrier does not
  const item = await s.item('product');
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 1 * M }]);
  await ok('freight', add(receipt, { amount: 1 * M }));
  const returned = await giveBack('returning 4 with freight', receipt, [[item, 4]]);
  await books('after returning 4', item, '6 x 1100000', [[codes.count, 400_000]]);
  is('the receipt owes', await payable(receipt), 6 * M);
  // more freight after it: the part of the goods that went back is a loss, the rest is in the stock
  await ok('more freight', add(receipt, { amount: 1 * M }));
  await books('after more freight', item, '6 x 1200000', [[codes.count, 800_000]]);
  await undo('voiding the return', returned);
  await books('after voiding the return', item, '10 x 1200000', [[codes.count, 0]]);

  // the price of the receipt was corrected before the goods went back
  const fixed = await s.item();
  const wrongPrice = await s.post('receipt', [{ itemId: fixed, quantity: 10, unit_price: 10 * M }]);
  await price('the correction', wrongPrice, 1 * M);
  await giveBack('returning goods of the corrected price', wrongPrice, [[fixed, 10]]);
  is('the corrected receipt owes', await payable(wrongPrice), 0);
  is('stock of the corrected goods', String(await itemNow(h, fixed)).split(' ')[0], 0);
  await books('after they all went back', item, '10 x 1200000', [[codes.count, 0]]);

  // dear goods sold at the average, so the stock is worth less than what the last ones cost
  const mixed = await s.item();
  const dear = await s.post('receipt', [{ itemId: mixed, quantity: 10, unit_price: 10 * M }]);
  await s.post('receipt', [{ itemId: mixed, quantity: 90, unit_price: 1 * M }]);
  await s.post('remittance', [{ itemId: mixed, quantity: 90, unit_price: 0 }]);
  const back = await giveBack('returning all of the dear goods', dear, [[mixed, 10]]);
  await books('after the dear goods went back', mixed, '0 x 1900000', [[codes.count, -81 * M]]);
  await undo('voiding the return of the dear goods', back);
  await books('after voiding it', mixed, '10 x 1900000', [[codes.count, 0]]);

  // cheap goods mostly sold at the average: the one unit that stays is a dear one, and what the sales did not take is on the
  // difference. In two lines of 50 it is 7,000,000 less what the 4 decimals of the average between the lines leave.
  const sold = await s.item();
  const cheap = await s.post('receipt', [{ itemId: sold, quantity: 100, unit_price: 3 * M }]);
  await s.post('receipt', [{ itemId: sold, quantity: 100, unit_price: 7 * M }]);
  await s.post('remittance', [{ itemId: sold, quantity: 99, unit_price: 0 }]);
  const away = await giveBack('returning all of the cheap goods', cheap, [[sold, 50], [sold, 50]]);
  await books('after the cheap goods went back', sold, '1 x 6999999.9987', [[codes.count, 198 * M]]);
  await ok('freight of the cheap goods', add(cheap, { amount: 1 * M }));
  await books('after a late freight of them', sold, '1 x 6999999.9987', [[codes.count, 198.505 * M]]);
  await undo('voiding the return of the cheap goods', away);
  await books('after voiding that', sold, `101 x ${5.005 * M}`, [[codes.count, 0]]);
  return 'freight stays with the buyer: 400,000 of it is a loss of the stock when 4 of 10 go back';
}

async function roundingCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, codes, ok, books, undo, giveBack, add } = await returnSetup(h, wrong);
  const countOf = async () => Number((await h.q(
    `SELECT COALESCE(SUM(vi.debit - vi.credit), 0)::float8 AS n FROM journal_voucher_items vi JOIN journal_vouchers v ON v.id = vi.voucher_id JOIN accounts a ON a.id = vi.account_id
      WHERE v.is_deleted = 0 AND vi.is_deleted = 0 AND a.code = $1`, [codes.count]))[0]?.n);
  // freight that does not divide: units at 1,005,000.2 and 1,005,000.1 rials
  const [raw, product] = [await s.item(), await s.item('product')];
  const both = await s.post('receipt', [{ itemId: raw, quantity: 10, unit_price: 1 }, { itemId: product, quantity: 10, unit_price: 1 }], { currency: 'USD', exchangeRate: 1 * M });
  await ok('the freight', add(both, { amount: 100_003 }));
  for (const [ofRaw, ofProduct] of [[1, 3], [2, 3], [2, 1], [1, 1]]) {
    const what = `${ofRaw} and ${ofProduct} of a dollar receipt`;
    const back = await giveBack(`returning ${what}`, both, [[raw, ofRaw], [product, ofProduct]]);
    await books(`after returning ${what}`, raw, `${10 - ofRaw} x 1005000.2`, [[codes.count, 5000 * (ofRaw + ofProduct)]]);
    await undo(`voiding the return of ${what}`, back);
  }
  // two kinds at 1,000,000.5 rials: rounded to the rial each, they are a rial more than the supplier's, which is no difference of the stock
  const kinds = [await s.item(), await s.item('product')];
  const halves = await s.post('receipt', kinds.map(itemId => ({ itemId, quantity: 3, unit_price: 1 })), { currency: 'USD', exchangeRate: 1_000_000.5 });
  const pair = await giveBack('returning one of each kind', halves, kinds.map((itemId): [number, number] => [itemId, 1]));
  const rows = await h.q(
    `SELECT a.code, (vi.debit - vi.credit)::float8 AS n FROM journal_voucher_items vi JOIN journal_vouchers v ON v.id = vi.voucher_id JOIN accounts a ON a.id = vi.account_id
      WHERE v.source_document_id = $1 AND v.is_deleted = 0 AND vi.is_deleted = 0 AND a.code = $2`, [pair, codes.count]);
  is('rows of the stock difference for a rounding of one rial', rows.length, 0);
  // and in rials a cost of one rial beside the price is a difference
  const cents = await s.item();
  const rials = await s.post('receipt', [{ itemId: cents, quantity: 100, unit_price: 1000 }]);
  await ok('10 rials of freight', add(rials, { amount: 10 }));
  const before = await countOf();
  await giveBack('returning 10 of them', rials, [[cents, 10]]);
  is('the stock difference of one rial of freight', await countOf() - before, 1);
  // one of the units sold before was half of this receipt, at half a rial
  const mixed = await s.item('product');
  await s.post('receipt', [{ itemId: mixed, quantity: 2, unit_price: 1_000_001 }]);
  const dollars = await s.post('receipt', [{ itemId: mixed, quantity: 2, unit_price: 3 }], { currency: 'USD', exchangeRate: 1.25 * M });
  await s.post('invoice', [{ itemId: mixed, quantity: 1, unit_price: 9 * M }]);
  await giveBack('returning both dollar units', dollars, [[mixed, 2]]);
  await books('after both dollar units went back', mixed, '1 x 1000001', []);

  // 50,000 go back and one stays: the Kardex keeps 4 decimals of a unit cost, and the average follows what it keeps
  const small = await s.item('product');
  const cheap = await s.post('receipt', [{ itemId: small, quantity: 50_000, unit_price: 1237 }]);
  await s.post('receipt', [{ itemId: small, quantity: 70_000, unit_price: 7653 }]);
  await s.post('invoice', [{ itemId: small, quantity: 69_999, unit_price: 9000 }]);
  await giveBack('returning all 50,000', cheap, [[small, 50_000]]);
  wrong.push(...await s.problems('after 50,000 went back'));
  return 'every return stands, and the engine and the replay agree';
}
