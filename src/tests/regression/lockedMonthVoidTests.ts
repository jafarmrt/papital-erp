import type { TestCaseResult } from '../types.js';
import { LOCKED_PERIOD_HEADER, encodeLockedPeriodReason } from '../../lib/accounting/accountingLock.js';
import type { ReportLedgerCheck } from '../../lib/reports/ledgerCheck.js';
import type { InventoryValueReport } from '../../lib/reports/inventoryValueReport.js';
import type { PurchaseReport } from '../../lib/reports/purchaseReport.js';
import type { SalesReport } from '../../lib/reports/salesReport.js';
import type { VatReport } from '../../lib/reports/vatReport.js';
import { createHarness, type Harness } from '../security/workflowTestHarness.js';
import { daysBefore } from './agingTestKit.js';
import { docVersion } from './documentEntryTests.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase } from './fiscalClosingTests.js';
import { flowSetup } from './purchaseCorrectionFlowTests.js';
import { getOk } from './purchaseCorrectionV12Tests.js';

/**
 * v12: a document voided after its day was locked stays in the reports of its own day and is taken back on the day of the
 * void, as the ledger does; on a day that is not locked a void leaves the day, as before. The stock value of a locked day
 * keeps the goods of the document in the same way.
 */
const M = 1_000_000;

export async function lockedMonth(h: Harness, wrong: string[]) {
  const kit = await flowSetup(h, wrong);
  const day = (n: number) => daysBefore(kit.s.f.today, n);
  const approveAll = async () => {
    const drafts = await h.q(`SELECT id FROM journal_vouchers WHERE status = 'draft' AND is_deleted = 0`);
    await kit.ok('approving the vouchers', h.post('/api/accounting/vouchers/batch-approve', { ids: drafts.map(v => Number(v.id)) }));
  };
  return {
    ...kit, day, approveAll,
    today: kit.s.f.today,
    // all but the number of documents voided later, which the month does tell
    same: (label: string, before: Record<string, unknown>, after: Record<string, unknown>) => {
      const text = (report: unknown) => JSON.stringify(report, (key, value) => (key === 'laterVoidedCount' ? undefined : value));
      for (const [url, was] of Object.entries(before)) kit.is(`${label}, ${url}`, text(after[url]), text(was));
    },
    read: async (urls: string[]) => Object.fromEntries(await Promise.all(urls.map(async url => [url, await getOk<unknown>(h, url)] as const))),
    lock: async (lockDate: string | null) => {
      const [{ version }] = await h.q('SELECT version FROM accounting_lock');
      await kit.ok(`lock ${lockDate}`, h.put('/api/accounting/lock', { lockDate, version: Number(version), reason: 'the return was sent' }));
    },
  };
}

export const ledgerLine = (l: ReportLedgerCheck | null) =>
  l && [Number(l.difference), Number(l.unexplained), l.voided.rows.map(r => `${r.type} ${Number(r.ledger)}`).join()].join(' | ');

async function salesCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, ok, undo, day, today, approveAll, same, read, lock } = await lockedMonth(h, wrong);
  const [stocked, sold, returned, lockedTo, open] = [day(60), day(40), day(38), day(20), day(5)];
  const [a, b] = [await s.item('product'), await s.item('product')];
  await s.post('receipt', [{ itemId: a, quantity: 50, unit_price: 2 * M }, { itemId: b, quantity: 50, unit_price: 1 * M }], { date: stocked });
  const sale = (lines: Array<Record<string, unknown>>, date: string, extra = {}) => s.post('invoice', lines, { date, vatPercent: 10, ...extra });
  const kept = await sale([{ itemId: a, quantity: 3, unit_price: 5 * M }], sold);
  // a draft whose first lines were replaced before it was finalized
  const drafted = await h.post('/api/documents', s.f.doc('invoice', 'draft', [{ itemId: b, quantity: 9, unit_price: 9 * M, location: s.f.wh }], { date: sold }));
  const wrongOne = Number((drafted.body as { docId?: number }).docId);
  await ok('changing the lines of the draft', h.put(`/api/documents/${wrongOne}`, {
    ...s.f.doc('invoice', 'draft', [
      { itemId: a, quantity: 2, unit_price: 5 * M, discount: 1 * M, location: s.f.wh }, { itemId: b, quantity: 4, unit_price: 3 * M, location: s.f.wh },
    ], { date: sold, vatPercent: 10, serviceChargeAmount: 700_000 }), version: await docVersion(h, wrongOne),
  }));
  await ok('finalizing it', h.put(`/api/documents/${wrongOne}/finalize`, {}));
  // it was an order of the online shop
  await h.q(`INSERT INTO woocommerce_order_logs (wc_order_id, erp_document_id, status) VALUES ($1, $2, 'processed')`, [`lock-${h.tag}`, wrongOne]);
  const back = await s.post('return', [{ itemId: a, quantity: 1, unit_price: 5 * M }], { date: returned, returnOfDocumentId: kept });
  // goods bought at twice the price after the sale: the void takes back the cost of its own sale
  await s.post('receipt', [{ itemId: a, quantity: 50, unit_price: 4 * M }], { date: day(30) });
  const late = await sale([{ itemId: a, quantity: 1, unit_price: 7 * M }], open);
  await approveAll();

  const own = `from=${sold}&to=${returned}`;
  const reported = [
    `/api/reports/sales?${own}&groupBy=item`, `/api/reports/sales?${own}&groupBy=customer&thenBy=item`, `/api/reports/sales?${own}&groupBy=period&period=month`,
    `/api/reports/sales?${own}&groupBy=channel&itemId=${b}`, `/api/reports/vat?${own}`,
    ...[sold, returned, lockedTo].map(asOf => `/api/reports/inventory-value?asOf=${asOf}`),
  ];
  const before = await read(reported);
  const first = before[reported[0]] as SalesReport;
  // 3 x 5 + (2 x 5 - 1) + 4 x 3 = 36 sold, 5 of it came back
  is('its online sales', (before[reported[3]] as SalesReport).rows.map(r => [r.group.key, r.quantity].join(' ')).join('; '), 'online 4');
  is('the month before the voids', [first.totals.net, first.totals.netAfterReturns, first.totals.cost, ledgerLine(first.ledger)].join(), [36 * M, 31 * M, 12 * M, '0 | 0 | '].join());
  await lock(lockedTo);
  await undo('voiding the wrong invoice', wrongOne);
  await undo('voiding the return', back);
  await undo('voiding the invoice of an open day', late);
  // the order is paid again and links to its new invoice
  await h.q('UPDATE woocommerce_order_logs SET erp_document_id = $1 WHERE erp_document_id = $2', [late, wrongOne]);
  const after = await read(reported);
  same('a reported month after the voids', before, after);
  is('documents of the month voided later', [reported[0], reported[4]].map(url => (after[url] as SalesReport | VatReport).totals.laterVoidedCount).join(), '2,2');

  const now = await getOk<SalesReport>(h, `/api/reports/sales?from=${today}&to=${today}&groupBy=item`);
  const t = now.totals;
  // the invoice takes 21 back and the return gives 5; their cost 8 back and 2 again; the VAT 2.1 back and 0.5 again
  is('the day of the voids', [t.invoiceCount, t.returnCount, t.net, t.returnAmount, t.voidedCount, t.voidedAmount, t.netAfterReturns, t.cost, t.vat, t.voidedVat, t.serviceCharge, t.voidedServiceCharge, t.laterVoidedCount].join(),
    [0, 0, 0, 0, 2, -16 * M, -16 * M, -6 * M, 0, -1.6 * M, 0, -700_000, 0].join());
  is('its rows', now.rows.map(r => [r.group.key === String(a) ? 'a' : 'b', r.quantity, r.returnQuantity, r.voidedQuantity, r.voidedAmount].join(' ')).join('; '),
    `a 0 0 -1 ${-4 * M}; b 0 0 -4 ${-12 * M}`);
  // the ledger of the day has the same; only the invoice of the open day is named, it left its own month
  is('its ledger line', ledgerLine(now.ledger), `${7 * M} | 0 | invoice ${-7 * M}`);
  is('the open day', (await getOk<SalesReport>(h, `/api/reports/sales?from=${open}&to=${open}`)).totals.invoiceCount, 0);
  const whole = await getOk<SalesReport>(h, `/api/reports/sales?from=${sold}&to=${today}&groupBy=period&period=month`);
  is('all the days', [whole.totals.net, whole.totals.netAfterReturns, whole.totals.cost, ledgerLine(whole.ledger)].join(), [36 * M, 15 * M, 6 * M, '0 | 0 | '].join());
  // the void is on the month of today, 40 days after the invoice; the invoice and its return may be of two months themselves
  is('the last month', whole.rows.at(-1)?.netAfterReturns, -16 * M);
  // the goods of the void alone are no best sellers, neither on its day nor over all the days
  is('the best selling goods', [now, whole].map(report => report.topItems.map(r => [r.quantity, r.netAfterReturns].join(' ')).join('; ')).join(' | '), ` | 3 ${15 * M}`);

  const vat = await getOk<VatReport>(h, `/api/reports/vat?from=${today}&to=${today}`);
  is('VAT of the day of the voids', [vat.totals.salesVat, vat.totals.voidedCount, vat.totals.voidedBase, vat.totals.voidedVat, vat.totals.netVat].join(),
    [0, 2, -16 * M, -1.6 * M, -1.6 * M].join());
  is('its documents', vat.documents.map(d => [d.id === back ? 'return' : 'invoice', d.voided, d.date === today, d.vat].join(' ')).join('; '),
    `invoice true true ${2.1 * M}; return true true ${0.5 * M}`);
  is('its differences', vat.comparison?.rows.map(r => [r.kind, r.document?.id === late, r.difference].join(' ')).join('; '), `document_voided true ${-0.7 * M}`);
  const all = await getOk<VatReport>(h, `/api/reports/vat?from=${sold}&to=${today}`);
  is('VAT of all the days', [all.totals.netVat, all.comparison?.difference, all.total].join(), [1.5 * M, 0, 5].join());

  await lock(null);
  same('a reported month after the lock is off', before, await read(reported));
  return 'the reported month kept its sales, cost, VAT and ledger line; the voids stand on their own day';
}

async function purchaseCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, price, undo, day, today, approveAll, same, read, lock } = await lockedMonth(h, wrong);
  const [bought, corrected, lockedTo, open] = [day(40), day(35), day(20), day(5)];
  const item = await s.item();
  await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 1 * M }], { date: bought });
  const twice = await s.post('receipt', [{ itemId: item, quantity: 5, unit_price: 3 * M, discount: 1 * M }], { date: bought });
  const fixed = await s.post('receipt', [{ itemId: item, quantity: 5, unit_price: 2 * M }], { date: bought });
  await price('a correction in the month', fixed, 4 * M, { date: corrected });
  const late = await s.post('receipt', [{ itemId: item, quantity: 1, unit_price: 6 * M }], { date: open });
  await approveAll();

  const own = `from=${bought}&to=${corrected}`;
  const reported = [
    `/api/reports/purchases?${own}&groupBy=item`, `/api/reports/purchases?${own}&groupBy=supplier&thenBy=item`, `/api/reports/purchases?${own}&groupBy=period&period=month&itemId=${item}`,
    ...[bought, corrected, lockedTo].map(asOf => `/api/reports/inventory-value?asOf=${asOf}`),
  ];
  const before = await read(reported);
  const first = before[reported[0]] as PurchaseReport;
  is('the month before the voids', [first.totals.net, first.rows[0].averageUnitPrice, ledgerLine(first.ledger)].join(), [44 * M, 2.2 * M, '0 | 0 | '].join());
  await lock(lockedTo);
  await price('the correction goes back', fixed, 2 * M);
  await approveAll();
  for (const [what, id] of [['the receipt entered twice', twice], ['the corrected receipt', fixed], ['the receipt of an open day', late]] as const) await undo(`voiding ${what}`, id);
  const after = await read(reported);
  same('a reported month after the voids', before, after);
  is('documents of the month voided later', (after[reported[0]] as PurchaseReport).totals.laterVoidedCount, 2);

  const now = await getOk<PurchaseReport>(h, `/api/reports/purchases?from=${today}&to=${today}&groupBy=item`);
  is('the day of the voids', [now.totals.documentCount, now.totals.gross, now.totals.correction, now.totals.voidedCount, now.totals.voidedAmount, now.totals.net].join(),
    [0, 0, -10 * M, 2, -24 * M, -34 * M].join());
  is('its row', [now.rows[0].quantity, now.rows[0].voidedQuantity, now.rows[0].averageUnitPrice].join(), [0, -10, ''].join());
  is('its ledger line', ledgerLine(now.ledger), `${6 * M} | 0 | receipt ${-6 * M}`);
  const whole = await getOk<PurchaseReport>(h, `/api/reports/purchases?from=${bought}&to=${today}&groupBy=item`);
  is('all the days', [whole.totals.net, whole.rows[0].averageUnitPrice, whole.topItems[0].quantity, ledgerLine(whole.ledger)].join(), [10 * M, 1 * M, 10, '0 | 0 | '].join());
  const months = (await getOk<PurchaseReport>(h, `/api/reports/purchases?from=${bought}&to=${today}&groupBy=period&period=month`)).rows;
  is('month by month', [months.reduce((sum, r) => sum + Number(r.net), 0), months.at(-1)?.net].join(), [10 * M, -34 * M].join());
  // the stock of today is what stands: ten at one million
  const stock = await getOk<InventoryValueReport>(h, `/api/reports/inventory-value?asOf=${today}`);
  is('the stock value today', [Math.round(Number(stock.totals.value)), Math.round(Number(stock.ledger?.difference))].join(), [10 * M, 0].join());
  return 'the reported month kept its purchases and average price; the voids stand on their own day';
}

/** What is not kept: a voucher that was still a draft leaves its day with the document. Goods without a report keep their stock value. */
async function leftOutCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, ok, undo, day, today, approveAll, lock } = await lockedMonth(h, wrong);
  const [sold, lockedTo] = [day(40), day(20)];
  const item = await s.item('product');
  await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 1 * M }], { date: day(60) });
  const invoice = await s.post('invoice', [{ itemId: item, quantity: 2, unit_price: 3 * M }], { date: sold });
  const remittance = await s.post('remittance', [{ itemId: item, quantity: 1 }], { date: sold });
  await approveAll();
  await lock(lockedTo);
  const stockOn = async (asOf: string) => (await getOk<InventoryValueReport>(h, `/api/reports/inventory-value?asOf=${asOf}`)).totals.value;
  is('the stock value of the locked day', await stockOn(lockedTo), 7 * M);
  await h.q(`UPDATE journal_vouchers SET status = 'draft' WHERE source_document_id = $1`, [invoice]);
  const { default: request } = await import('supertest');
  await ok('voiding with a reason', request(h.app as never).delete(`/api/documents/${invoice}`).set('Cookie', h.admin.cookie).set('x-csrf-token', h.admin.csrfToken)
    .set(LOCKED_PERIOD_HEADER, encodeLockedPeriodReason('فاکتور اشتباه')));
  is('the stock value after its void', await stockOn(lockedTo), 9 * M);
  await undo('voiding a remittance', remittance);
  is('documents kept on their day', (await h.q('SELECT id FROM documents WHERE void_counted_on IS NOT NULL')).map(d => d.id).join(), remittance);
  is('the stock value of the locked day and of today', [await stockOn(lockedTo), await stockOn(today)].join(), [9 * M, 10 * M].join());
  for (const range of [`from=${sold}&to=${sold}`, `from=${today}&to=${today}`]) {
    const report = await getOk<SalesReport>(h, `/api/reports/sales?${range}`);
    is(`sales ${range}`, [report.total, report.totals.netAfterReturns, ledgerLine(report.ledger)].join(), [0, 0, '0 | 0 | '].join());
  }
  return 'a document whose draft voucher was deleted leaves its day, a remittance keeps its goods out until its void';
}

async function projectCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, undo, day, approveAll, lock } = await lockedMonth(h, wrong);
  const { createProject } = await import('./stockReservationTests.js');
  const project = await createProject(h, {});
  const item = await s.item('product');
  await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 1 * M }], { date: day(60) });
  await s.post('invoice', [{ itemId: item, quantity: 1, unit_price: 3 * M }], { date: day(40), projectId: project });
  const profit = async () => JSON.stringify(await getOk<unknown>(h, `/api/reports/project-profit/${project}`));
  const before = await profit();
  const wrongOne = await s.post('invoice', [{ itemId: item, quantity: 2, unit_price: 3 * M }], { date: day(40), projectId: project });
  is('the profit with the second invoice is another one', await profit() !== before, true);
  await approveAll();
  await lock(day(20));
  await undo('voiding the wrong invoice', wrongOne);
  is('the profit after its void', await profit(), before);
  return 'the project counts only the invoice that stands';
}

type LockedCase = [string, string, (h: Harness, wrong: string[]) => Promise<string>];

/** each case in a fiscal sandbox with its own server and users */
export async function runLockedCases(shouldRun: ShouldRun, cases: LockedCase[]): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  for (const [id, name, run] of cases) {
    if (!shouldRun(id, 'accounting', 'lock', 'reports', 'void', 'package7')) continue;
    await runCase(results, id, name, () => inFiscalSandbox(async () => {
      const h = await createHarness();
      const wrong: string[] = [];
      try {
        const details = await run(h, wrong);
        assertNoProblems(wrong);
        return details;
      } finally {
        await h.cleanup();
      }
    }));
  }
  return results;
}

export async function runLockedMonthVoidTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runLockedCases(shouldRun, [
    ['reg_locked_month_void_sales_v12', 'v12: an invoice and a return voided after their month was locked stay in its sales and VAT reports and are taken back on the day of the void, as in the ledger', salesCase],
    ['reg_locked_month_void_purchases_v12', 'v12: a receipt voided after its month was locked stays in its purchase report, with its average price, and is taken back on the day of the void', purchaseCase],
    ['reg_locked_month_void_left_out_v12', 'v12: a document whose voucher was still a draft leaves its locked day with it, and a voided remittance keeps the stock value of the day', leftOutCase],
    ['reg_locked_month_void_project_v12', 'v12: the profit of a project counts neither an invoice voided after its month was locked nor its void', projectCase],
  ]);
}
