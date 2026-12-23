import type { TestCaseResult } from '../types.js';
import type { InventoryValueReport } from '../../lib/reports/inventoryValueReport.js';
import type { PurchaseReport } from '../../lib/reports/purchaseReport.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { ledgerLine, lockedMonth, runLockedCases } from './lockedMonthVoidTests.js';
import { getOk, type Q } from './purchaseCorrectionV12Tests.js';

/**
 * v12: goods that went back to their supplier in the purchase report, its ledger line and the stock value of a day: on the
 * day of the return, at what they were bought for, and taken back on the day of the void once their month was locked.
 */
export async function runPurchaseReturnReportTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runLockedCases(shouldRun, [
    ['reg_purchase_return_report_v12', 'v12: a return to the supplier has columns of its own in the purchase report, in rials and in the currency of the receipt, never changes the average price and agrees with the ledger', reportCase],
    ['reg_purchase_return_locked_v12', 'v12: a return voided after its month was locked stays in that month, in its purchase report and stock value, and comes back on the day of the void', lockedCase],
  ]);
}

const M = 1_000_000;

async function kit(h: Harness, wrong: string[]) {
  const base = await lockedMonth(h, wrong);
  return {
    ...base,
    giveBack: async (receipt: number, itemId: number, quantity: number, date: string) => {
      const res = await h.post('/api/documents', { docType: 'purchase_return', status: 'final', refNumber: 'auto', date, returnOfDocumentId: receipt, items: [{ itemId, quantity }] });
      await base.ok('the return', Promise.resolve(res));
      return Number((res.body as { docId?: unknown }).docId);
    },
    purchases: (query: string) => getOk<PurchaseReport>(h, `/api/reports/purchases?${query}`),
  };
}

const figures = (a: PurchaseReport['totals']) => [a.documentCount, a.quantity, a.gross, a.returnCount, a.returnQuantity, a.returnAmount, a.net, a.averageUnitPrice].join(' ');

async function reportCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, ok, day, today, giveBack, purchases } = await kit(h, wrong);
  const [bought, returned] = [day(9), day(4)];
  const [item, dollars] = [await s.item(), await s.item()];
  const freight = async (receipt: number) => {
    const [{ party }] = await h.q('SELECT party_id AS party FROM documents WHERE id = $1', [receipt]);
    const { version } = await getOk<Q>(h, `/api/documents/${receipt}/purchase-costs`);
    return h.post(`/api/documents/${receipt}/purchase-costs`, { version, title: 'freight', partyId: Number(party), basis: 'value', currency: 'IRR', amount: 2 * M, date: bought });
  };
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 2 * M, discount: 1 * M }], { date: bought });
  await ok('freight', freight(receipt));
  await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 4 * M }], { date: bought });
  const foreign = await s.post('receipt', [{ itemId: dollars, quantity: 10, unit_price: 5 }], { date: bought, currency: 'USD', exchangeRate: 1 * M });
  await giveBack(receipt, item, 4, returned);
  await giveBack(foreign, dollars, 10, returned);

  const all = await purchases(`from=${bought}&to=${today}&groupBy=item`);
  // 4 of 10 bought at 1,900,000 net each; the freight on them stays with the buyer
  is('the item', figures(all.rows.find(r => r.group.key === String(item))!), [2, 20, 60 * M, 1, 4, 7.6 * M, 51.4 * M, 2_950_000].join(' '));
  is('the foreign item in rials', figures(all.rows.find(r => r.group.key === String(dollars))!), [1, 10, 50 * M, 1, 10, 50 * M, 0, 5 * M].join(' '));
  is('the total', [all.totals.documentCount, all.totals.returnCount, all.totals.returnAmount, all.totals.net].join(' '), [3, 2, 57.6 * M, 51.4 * M].join(' '));
  is('its ledger line', ledgerLine(all.ledger), '0 | 0 | ');
  is('the accounts of its ledger line', all.ledger?.accounts.some(a => String(a.code).startsWith('30')), false);
  const own = await purchases(`from=${bought}&to=${today}&groupBy=item&currency=USD`);
  is('in dollars', [figures(own.rows[0]), ledgerLine(own.ledger)].join(' / '), [[1, 10, 50, 1, 10, 50, 0, 5].join(' '), '0 | 0 | '].join(' / '));
  const later = await purchases(`from=${returned}&to=${today}&groupBy=item`);
  is('the day of the return alone', [figures(later.rows.find(r => r.group.key === String(item))!), later.topItems.length, later.topSuppliers.length, ledgerLine(later.ledger)].join(' / '),
    [[0, 0, 0, 1, 4, 7.6 * M, -7.6 * M, ''].join(' '), 0, 0, '0 | 0 | '].join(' / '));
  const before = await purchases(`from=${bought}&to=${day(5)}&groupBy=item`);
  is('the days before it', [before.totals.returnCount, before.totals.net, ledgerLine(before.ledger)].join(' '), [0, 109 * M, '0 | 0 | '].join(' '));
  return 'columns of their own, net purchases less 57,600,000, average price as bought';
}

async function lockedCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, undo, day, today, approveAll, same, read, lock, giveBack, purchases } = await kit(h, wrong);
  const [bought, returned, lockedTo, open] = [day(40), day(35), day(20), day(5)];
  const item = await s.item();
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 1 * M }], { date: bought });
  await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 3 * M }], { date: bought });
  const back = await giveBack(receipt, item, 4, returned);
  const late = await giveBack(receipt, item, 1, open);
  await approveAll();
  const own = `from=${bought}&to=${lockedTo}`;
  const reported = [
    `/api/reports/purchases?${own}&groupBy=item`, `/api/reports/purchases?${own}&groupBy=period&period=month&itemId=${item}`,
    ...[bought, returned, lockedTo].map(asOf => `/api/reports/inventory-value?asOf=${asOf}`),
  ];
  const before = await read(reported);
  is('the month before the voids', figures((before[reported[0]] as PurchaseReport).rows[0]), [2, 20, 40 * M, 1, 4, 4 * M, 36 * M, 2 * M].join(' '));
  is('its stock value', (before[reported[4]] as InventoryValueReport).totals.value, 36 * M);
  await lock(lockedTo);
  await undo('voiding the return', back);
  await undo('voiding the return of an open day', late);
  same('the locked month after the voids', before, await read(reported));
  const now = await purchases(`from=${today}&to=${today}&groupBy=item`);
  is('the day of the void', [now.totals.returnCount, now.totals.voidedCount, now.totals.voidedQuantity ?? now.rows[0].voidedQuantity, now.totals.voidedAmount, now.totals.net].join(' '), [0, 1, 4, 4 * M, 4 * M].join(' '));
  is('its ledger line', ledgerLine(now.ledger), `${-1 * M} | 0 | purchase_return ${1 * M}`);
  const whole = await purchases(`from=${bought}&to=${today}&groupBy=item`);
  is('all the days', [whole.totals.net, ledgerLine(whole.ledger)].join(' '), [40 * M, '0 | 0 | '].join(' '));
  is('the stock value of today', (await getOk<InventoryValueReport>(h, `/api/reports/inventory-value?asOf=${today}`)).totals.value, 40 * M);
  wrong.push(...await s.problems('after the voids'));
  return 'the locked month keeps its return; the day of the void gives it back';
}
