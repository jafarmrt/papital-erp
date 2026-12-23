import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { ProcurementOrder } from '../../types.js';
import type { PurchaseReport } from '../../lib/reports/purchaseReport.js';
import type { SalesReport } from '../../lib/reports/salesReport.js';
import { testSupplier } from '../fixtures/factories.js';
import { brief } from './documentEntryTests.js';
import { approvedRequisition, fixture as procurementFixture, formRow } from './procurementRequisitionTests.js';
import { accountCodes, correct, expectThat, getOk, itemNow, setup, type Q } from './purchaseCorrectionV12Tests.js';
import { createProject, runReservationCases } from './stockReservationTests.js';

/**
 * v12: a purchase price corrected after its goods left the stock, came back or were counted. The stock and every account must
 * end where the right price from the start would have left them, before and after what is undone later.
 */
export async function runPurchaseCorrectionFlowTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_purchase_correction_returned_goods_v12',
      'v12: goods sold and returned before the correction carry its share on both rows: undoing the return or returning the rest leaves the right cost of sales and stock',
      ['purchase_correction', 'inventory', 'reports'], returnedGoodsCase],
    ['reg_purchase_correction_average_goods_v12',
      'v12: goods found at a count, donated goods and returns without an invoice came in at the average cost, so they follow the corrected price, also when the item is sold out',
      ['purchase_correction', 'inventory', 'donated'], averageGoodsCase],
    ['reg_purchase_correction_project_account_v12',
      'v12: the share of a project leaves the account it was posted to, whatever became of the project since, and goods of a corrected price come back to the last rial',
      ['purchase_correction', 'projects', 'allocation'], projectAccountCase],
    ['reg_purchase_correction_order_v12',
      'v12: who issued an order does not raise its price above the approved estimate by a correction, and the order list shows the corrected amount',
      ['purchase_correction', 'procurement'], orderCase],
    ['reg_purchase_correction_readers_v12',
      'v12: the average purchase price of a period counts its own receipts only, a voided receipt is entered again with its own day, and the vouchers a void settles the stock with are not deleted by hand',
      ['purchase_correction', 'reports', 'vouchers'], readersCase],
  ]);
}

const M = 1_000_000;

/** a setup with the short steps these cases repeat */
async function flowSetup(h: Harness, wrong: string[]) {
  const s = await setup(h);
  const is = expectThat(wrong);
  const codes = await accountCodes();
  const ok = async (what: string, attempt: Promise<{ status: number; body?: unknown }>) => {
    const res = await attempt;
    if (res.status >= 300) wrong.push(`${what} answered ${brief(res)}`);
  };
  return {
    s, is, codes, ok,
    price: async (what: string, receipt: number, unitPrice: number, more: { discount?: number } = {}) =>
      ok(what, correct(h, s, receipt, [{ documentItemId: (await s.sheet(receipt)).lines[0].documentItemId, unitPrice, ...more }])),
    undo: (what: string, documentId: number) => ok(what, h.del(`/api/documents/${documentId}`)),
    async books(when: string, item: number, stock: string, accounts: Array<[string, number]>) {
      is(`stock ${when}`, await itemNow(h, item), stock);
      for (const [code, balance] of accounts) is(`account ${code} ${when}`, await s.balance(code), balance);
      wrong.push(...await s.problems(when));
    },
  };
}

async function returnedGoodsCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, codes, price, undo, books } = await flowSetup(h, wrong);
  const item = await s.item('product');
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 10 * M }]);
  // two lines of the same goods on one invoice
  const invoice = await s.post('invoice', [{ itemId: item, quantity: 2, unit_price: 3 * M }, { itemId: item, quantity: 2, unit_price: 3 * M }]);
  const first = await s.post('return', [{ itemId: item, quantity: 3, unit_price: 3 * M }], { returnOfDocumentId: invoice });
  await price('the correction', receipt, 1 * M);
  await books('after the correction', item, '9 x 1000000', [[codes.sale, 1 * M]]);
  const sales = await getOk<SalesReport>(h, `/api/reports/sales?from=${s.f.today}&to=${s.f.today}&itemId=${item}`);
  is('cost in the sales report', sales.totals.cost, 1 * M);
  const rest = await s.post('return', [{ itemId: item, quantity: 1, unit_price: 3 * M }], { returnOfDocumentId: invoice });
  await books('after returning the rest', item, '10 x 1000000', [[codes.sale, 0]]);
  await undo('voiding the first return', first);
  await books('after voiding the first return', item, '7 x 1000000', [[codes.sale, 3 * M]]);
  await undo('voiding the second return', rest);
  await undo('voiding the invoice', invoice);
  await books('after voiding everything', item, '10 x 1000000', [[codes.sale, 0]]);

  // 5 of the dear goods sold, returned and sold again: undoing the return would take more than the one unit left was worth
  const drained = await s.item('product');
  const dear = await s.post('receipt', [{ itemId: drained, quantity: 10, unit_price: 10 * M }]);
  const sold = await s.post('invoice', [{ itemId: drained, quantity: 5, unit_price: 3 * M }]);
  await s.post('receipt', [{ itemId: drained, quantity: 10, unit_price: 1 * M }]);
  const back = await s.post('return', [{ itemId: drained, quantity: 5, unit_price: 3 * M }], { returnOfDocumentId: sold });
  await s.post('invoice', [{ itemId: drained, quantity: 14, unit_price: 3 * M }]);
  const [cost, difference] = [await s.balance(codes.sale) - 77 * M, await s.balance(codes.count)];
  await undo('voiding the return of the dear goods', back);
  const [costThen, differenceThen] = [await s.balance(codes.sale), await s.balance(codes.count)];
  for (const [unitPrice, stock, sale, count] of [[1 * M, '1 x 1000000', cost + 19 * M, difference], [10 * M, '1 x 5500000', costThen, differenceThen], [1 * M, '1 x 1000000', cost + 19 * M, difference]] as const) {
    await price(`correcting the dear goods to ${unitPrice}`, dear, unitPrice);
    await books(`with the dear goods at ${unitPrice}`, drained, stock, [[codes.sale, sale], [codes.count, count]]);
  }
  return 'returned, returned again, undone: every step at 1,000,000 a unit, there and back';
}

async function averageGoodsCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, codes, price, undo, books } = await flowSetup(h, wrong);
  const item = await s.item('product');
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 10 * M }]);
  const count = (physical: number, system: number) => s.post('audit', [{ itemId: item, quantity: physical, physical_stock: physical, system_stock: system }], { location: s.f.wh });
  await count(8, 10);
  await count(11, 8);
  const donated = await s.post('receipt', [{ itemId: item, quantity: 2, unit_price: 0, donated: true }]);
  // donated goods that were entered by mistake and undone move nothing
  await undo('voiding a donated receipt', await s.post('receipt', [{ itemId: item, quantity: 4, unit_price: 0, donated: true }]));
  await price('the correction', receipt, 1 * M);
  await books('after the correction', item, '13 x 1000000', [[codes.donated, -2 * M], [codes.count, -1 * M]]);
  await undo('voiding the donated receipt', donated);
  await books('after voiding the donated receipt', item, '11 x 1000000', [[codes.donated, 0]]);

  const soldOut = await s.item('product');
  const all = await s.post('receipt', [{ itemId: soldOut, quantity: 5, unit_price: 10 * M }]);
  await s.post('invoice', [{ itemId: soldOut, quantity: 5, unit_price: 3 * M }]);
  await price('correcting sold out goods', all, 1 * M);
  await books('after correcting sold out goods', soldOut, '0 x 1000000', [[codes.sale, 5 * M]]);
  await s.post('return', [{ itemId: soldOut, quantity: 1, unit_price: 3 * M }]);
  await books('after a return without an invoice', soldOut, '1 x 1000000', [[codes.sale, 4 * M]]);
  return 'count surplus, donated goods and a return without an invoice at the corrected cost, sold out or not';
}

async function projectAccountCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, codes, ok, price, undo, books } = await flowSetup(h, wrong);
  const newProject = () => createProject(h, { sections: [], manualPurchaseItems: [], isFinalized: false });
  const cancel = (id: number) => h.q(`UPDATE production_projects SET status = 'cancelled' WHERE id = $1`, [id]);

  // corrected while the project is open, voided after it was cancelled, and the other way round
  for (const [label, corrected, cancelled] of [['open', 1, 2], ['cancelled', 2, 1]] as const) {
    const item = await s.item();
    const [wip, variance] = [await s.balance(codes.wip), await s.balance(codes.variance)];
    const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 1 * M }]);
    const project = await newProject();
    const remittance = await s.post('remittance', [{ itemId: item, quantity: 4, unit_price: 0 }], { projectId: project });
    for (const step of [1, 2]) {
      if (step === cancelled) await cancel(project);
      if (step === corrected) await price(`the correction of a project ${label}`, receipt, 2 * M);
    }
    is(`share of a project ${label}`, `${await s.balance(codes.wip) - wip} ${await s.balance(codes.variance) - variance}`, label === 'open' ? `${8 * M} 0` : `${4 * M} ${4 * M}`);
    await undo(`voiding the remittance of a project ${label}`, remittance);
    await books(`after voiding the remittance of a project ${label}`, item, '10 x 2000000', [[codes.wip, wip], [codes.variance, variance]]);
  }

  // a third of 20,000,000 is not a whole rial
  const item = await s.item();
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 3, unit_price: 10 * M }]);
  const project = await newProject();
  const wip = await s.balance(codes.wip);
  for (let n = 0; n < 2; n++) await ok('the allocation', h.post('/api/inventory/allocations/allocate', { projectId: project, allocations: [{ itemId: item, quantity: 1 }] }));
  await price('a correction that leaves a part of a rial', receipt, 10 * M, { discount: 10 * M });
  const allocations = await h.q(`SELECT id FROM project_bom_allocations WHERE project_id = $1 ORDER BY id`, [project]);
  const listed = await getOk<{ allocations: Array<{ cost: number }> }>(h, `/api/inventory/allocations?projectId=${project}`);
  is('cost of the allocations', listed.allocations.map(a => a.cost).join(), '6666667,6666667');
  for (const { id } of allocations) await ok('the release', h.post(`/api/inventory/allocations/${id}/release`, { reason: 'not needed' }));
  is('work in progress after the releases', await s.balance(codes.wip), wip);
  wrong.push(...await s.problems('after the releases'));
  return 'share on the account of its day, back to the last rial';
}

async function orderCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await procurementFixture(h);
  const supplier = await testSupplier(`correction ${h.tag}`);
  const correctionKeys = ['accounting.view', 'accounting.purchase_correction', 'documents.view'];
  const buyer = await h.sessionWith(['procurement.view', 'procurement.order', 'procurement.approve', 'warehouse.view', 'warehouse.in', 'documents.edit', 'documents.finalize', ...correctionKeys]);
  const approver = await h.sessionWith(['procurement.view', 'procurement.approve', 'documents.edit', ...correctionKeys]);
  const item = await f.item();
  const requisition = await approvedRequisition(h, f, [formRow(item, 1, 1000)]);
  const ordered = await h.post(`/api/procurement/requisitions/${requisition.id}/convert-to-orders`, {
    orderGroups: [{ supplierName: supplier, targetWarehouse: f.wh, docType: 'receipt', status: 'draft', items: [{ itemId: item.id, quantity: 1, unitPrice: 1000, unit: 'عدد' }] }],
  }, buyer);
  const order = Number((ordered.body as { data?: { createdDocuments?: Array<{ id: number }> } }).data?.createdDocuments?.[0]?.id);
  if (!order) throw new Error(`setup: the order answered ${brief(ordered)}`);
  // another user who changes the note of the order has no part in its price
  const edited = await h.put(`/api/documents/${order}`, { notes: 'waits at the door', version: Number((await h.q(`SELECT version FROM documents WHERE id = $1`, [order]))[0].version) }, approver);
  if (edited.status >= 300) throw new Error(`setup: the edit of the note answered ${brief(edited)}`);
  const delivered = await f.deliver(order, buyer);
  if (delivered.status >= 300) throw new Error(`setup: the delivery answered ${brief(delivered)}`);
  const at = async (unitPrice: number, session: typeof buyer) => {
    const sheet = (await h.get(`/api/documents/${order}/price-corrections`, session)).body as { version: number; lines: Array<{ documentItemId: number }> };
    return h.post(`/api/documents/${order}/price-corrections`, { version: sheet.version, reason: 'the bill came later', lines: [{ documentItemId: sheet.lines[0].documentItemId, unitPrice, discount: 0 }] }, session);
  };
  const refused = await at(10_000, buyer);
  if (refused.status < 400) wrong.push(`the issuer of the order raised its price ten times: ${brief(refused)}`);
  const byAnother = await at(10_000, approver);
  if (byAnother.status >= 300) wrong.push(`an approver who had no part in the order answered ${brief(byAnother)}`);
  const orders = await getOk<{ data: ProcurementOrder[] }>(h, `/api/procurement/orders?requisitionId=${requisition.id}`);
  const row = orders.data.find(o => o.id === order);
  expectThat(wrong)('order list', `${row?.totalAmount} ${row?.priceCorrection} ${row?.items[0]?.unitPrice}`, '10000 9000 1000');
  return 'issuer refused, another approver accepted, order list at 10,000';
}

async function readersCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, price, undo, ok } = await flowSetup(h, wrong);
  const { recentDocumentCount } = await import('../../services/inventory/dashboardMovementStats.js');
  const dayBefore = (days: number) => new Date(Date.parse(s.f.today) - days * 86_400_000).toISOString().slice(0, 10);
  const [old, now] = [dayBefore(100), s.f.today];
  const item = await s.item();
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 5 * M }], { date: old });
  const documents = await recentDocumentCount(7);
  await price('the correction', receipt, 1 * M);
  is('documents of the last week', await recentDocumentCount(7), documents);

  // the correction stands in the period of its day, without an average price of its own; the range has them both
  const byPeriod = await getOk<PurchaseReport>(h, `/api/reports/purchases?from=${old}&to=${now}&groupBy=period&period=month&itemId=${item}`);
  is('average price by period', byPeriod.rows.map(r => `${r.net}/${r.averageUnitPrice}`).join(), `${50 * M}/${5 * M},${-40 * M}/null`);
  is('average price of the range', `${byPeriod.totals.net}/${byPeriod.totals.averageUnitPrice}`, `${10 * M}/${1 * M}`);

  // put back to its own price and voided, the receipt is entered again with its own day
  await price('the correction back', receipt, 5 * M);
  await undo('voiding the receipt', receipt);
  await ok('entering the receipt again', h.post('/api/documents', s.f.doc('receipt', 'final', [{ itemId: item, quantity: 10, unit_price: 1 * M, location: s.f.wh }], { date: old })));
  is('stock of the receipt entered again', await itemNow(h, item), '10 x 1000000');

  // a void that settles the stock with the ledger, and goods that come back after a correction
  const settled = await s.item();
  await s.post('receipt', [{ itemId: settled, quantity: 2, unit_price: 1 * M }]);
  const dear = await s.post('receipt', [{ itemId: settled, quantity: 2, unit_price: 9 * M }]);
  await s.post('waste', [{ itemId: settled, quantity: 1, unit_price: 0 }]);
  await undo('voiding the dear receipt', dear);
  const corrected = await s.post('receipt', [{ itemId: settled, quantity: 5, unit_price: 9 * M }]);
  const waste = await s.post('waste', [{ itemId: settled, quantity: 1, unit_price: 0 }]);
  await price('the second correction', corrected, 1 * M);
  await undo('voiding the waste', waste);
  const vouchers = await h.q(
    `SELECT id, reference_number AS ref FROM journal_vouchers WHERE id > $1 AND is_deleted = 0 AND reference_number ~ '^(VOID-RESIDUE-|PRICE-SHARE-)' ORDER BY id`, [s.mark.voucherIdAfter]);
  is('settling vouchers', vouchers.map(v => String(v.ref).replace(/-[^-]*$/, '')).map(ref => ref.split('-').slice(0, 2).join('-')).join(), 'VOID-RESIDUE,PRICE-SHARE');
  for (const { id, ref } of vouchers) {
    const res = await h.del(`/api/accounting/vouchers/${id}`);
    if (res.status !== 409) wrong.push(`deleting ${ref} answered ${brief(res)}, expected 409`);
    else if ((res.body as Q).code !== 'VOUCHER_HAS_SOURCE') wrong.push(`deleting ${ref} was refused as ${String((res.body as Q).code)}`);
  }
  wrong.push(...await s.problems('at the end'));
  return 'period averages, the day of a voided receipt, the count of documents and the settling vouchers';
}
