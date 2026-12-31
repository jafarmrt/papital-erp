import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { InvariantScope } from '../invariants/businessInvariants.js';
import type { PurchaseCorrectionPreview, PurchaseCorrectionSheet } from '../../lib/documents/purchaseCorrection.js';
import type { PurchaseReport } from '../../lib/reports/purchaseReport.js';
import type { SalesReport } from '../../lib/reports/salesReport.js';
import { brief, fixture, type Fixture } from './documentEntryTests.js';
import { createProject, globalSection, runReservationCases } from './stockReservationTests.js';

/**
 * v12: a purchase price put right after the goods entered the stock, through the real Express routes with real sessions. After
 * every step the stock value equals the ledger, the Kardex replay gives the same average cost and every voucher balances
 * (`invariantProblems`).
 */
export async function runPurchaseCorrectionTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_purchase_correction_after_sale_v12',
      'v12: a receipt price ten times too high is corrected after a part was sold: the stock, the cost of sales, the supplier and the reports follow, and goods that come back later bring the corrected cost',
      ['purchase_correction', 'inventory', 'documents', 'reports'], afterSaleCase],
    ['reg_purchase_correction_project_v12',
      'v12: the share of goods a project took goes to its work in progress, and a released allocation or a voided remittance brings it back',
      ['purchase_correction', 'projects', 'allocation'], projectCase],
    ['reg_purchase_correction_zero_price_v12',
      'v12: a line received without a price gets its price later, or is marked as really donated; a foreign receipt is corrected in its own currency',
      ['purchase_correction', 'donated', 'currency'], zeroPriceCase],
    ['reg_purchase_correction_refusals_v12',
      'v12: a correction needs its own permission, the version the user saw, a real change and a day after the last movement of the goods; the average cost of a moved item is not typed on its card',
      ['purchase_correction', 'permission', 'occ'], refusalsCase],
  ]);
}

interface Line { documentItemId: number; unitPrice: number; discount?: number; donated?: boolean }
export type Q = Record<string, unknown>;

const codeOf = (res: { body?: unknown }) => (res.body as { code?: string })?.code;

export async function setup(h: Harness) {
  const f = await fixture(h);
  const { createTestItem } = await import('../fixtures/factories.js');
  const { watermarks, invariantProblems } = await import('../invariants/scenarioHelpers.js');
  const mark = await watermarks();
  const itemIds: number[] = [];
  const scope = (): InvariantScope => ({ ...mark, itemIds });
  return {
    f, mark,
    /** an item the test made itself, for the checks of `problems` */
    count: (id: number) => { itemIds.push(id); },
    async item(type: 'product' | 'raw_material' = 'raw_material') {
      const { id } = await createTestItem({ type, stocks: {}, weightedAverageCost: 0 } as never);
      itemIds.push(Number(id));
      return Number(id);
    },
    async post(type: string, lines: Q[], extra: Q = {}) {
      const res = await h.post('/api/documents', f.doc(type, 'final', lines.map(l => ({ location: f.wh, ...l })), extra));
      if (res.status !== 200) throw new Error(`setup: ${type} answered ${brief(res)}`);
      return Number((res.body as { docId?: unknown }).docId);
    },
    async sheet(documentId: number) {
      const res = await h.get(`/api/documents/${documentId}/price-corrections`);
      if (res.status !== 200) throw new Error(`the correction sheet answered ${brief(res)}`);
      return res.body as PurchaseCorrectionSheet;
    },
    problems: (when: string) => invariantProblems(scope(), when),
    async balance(code: string) {
      const [row] = await h.q(
        `SELECT COALESCE(SUM(vi.debit - vi.credit), 0)::float8 AS n FROM journal_voucher_items vi JOIN journal_vouchers v ON v.id = vi.voucher_id JOIN accounts a ON a.id = vi.account_id
          WHERE v.is_deleted = 0 AND vi.is_deleted = 0 AND v.id > $1 AND a.code = $2`, [mark.voucherIdAfter, code]);
      return Number(row?.n ?? 0);
    },
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;

export const itemNow = async (h: Harness, id: number) => {
  const [row] = await h.q(`SELECT current_stock::float8 AS stock, weighted_average_cost::float8 AS wac FROM items WHERE id = $1`, [id]);
  return `${row?.stock} x ${row?.wac}`;
};

/** corrects the lines at the version of the document now */
export async function correct(h: Harness, s: Setup, documentId: number, lines: Line[], extra: Q = {}, session = h.admin) {
  const { version } = await s.sheet(documentId);
  return h.post(`/api/documents/${documentId}/price-corrections`, { version, reason: 'typed one zero too many', lines: lines.map(l => ({ discount: 0, ...l })), ...extra }, session);
}

export const expectThat = (wrong: string[]) => (label: string, got: unknown, expected: unknown) => {
  if (String(got) !== String(expected)) wrong.push(`${label}: got ${String(got)}, expected ${String(expected)}`);
};

export async function getOk<T>(h: Harness, url: string): Promise<T> {
  const res = await h.get(url);
  if (res.status !== 200) throw new Error(`GET ${url} answered ${brief(res)}`);
  return res.body as T;
}

const purchases = (h: Harness, f: Fixture, more = '') => getOk<PurchaseReport>(h, `/api/reports/purchases?from=${f.today}&to=${f.today}${more}`);

export async function accountCodes() {
  const { AccountMappingService } = await import('../../services/accounting/accountMapping.service.js');
  const [sale, wip, variance, donated, count] = await Promise.all([
    AccountMappingService.getCostOfGoodsSoldAccount(), AccountMappingService.getWorkInProgressAccount(),
    AccountMappingService.getProductionVarianceAccount(), AccountMappingService.getDonatedGoodsIncomeAccount(),
    AccountMappingService.getInventoryCountDifferenceAccount(),
  ]);
  return { sale: String(sale?.code), wip: String(wip?.code), variance: String(variance?.code), donated: String(donated?.code), count: String(count?.code) };
}

/** 10 units at 10,000,000 instead of 1,000,000, 2 of them sold before anyone noticed */
async function afterSaleCase(h: Harness, wrong: string[]): Promise<string> {
  const s = await setup(h);
  const is = expectThat(wrong);
  const codes = await accountCodes();
  const item = await s.item('product');
  const before = await purchases(h, s.f);
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 10_000_000 }]);
  const invoice = await s.post('invoice', [{ itemId: item, quantity: 2, unit_price: 3_000_000 }]);
  const [line] = (await s.sheet(receipt)).lines;
  const { version } = await s.sheet(receipt);

  // the preview says what the record does, and writes nothing
  const preview = await h.post(`/api/documents/${receipt}/price-corrections/preview`, { version, reason: 'preview', lines: [{ documentItemId: line.documentItemId, unitPrice: 1_000_000, discount: 0 }] });
  const seen = preview.body as PurchaseCorrectionPreview;
  is('preview', `${preview.status} ${seen.amount} ${seen.stockRial} ${seen.used?.map(u => u.amount).join()} ${seen.items?.[0]?.averageBefore}>${seen.items?.[0]?.averageAfter}`,
    '200 -90000000 -72000000 -18000000 10000000>1000000');
  is('stock after the preview', await itemNow(h, item), '8 x 10000000');

  const res = await correct(h, s, receipt, [{ documentItemId: line.documentItemId, unitPrice: 1_000_000 }]);
  if (res.status !== 200 && res.status !== 201) throw new Error(`the correction answered ${brief(res)}`);
  is('stock after the correction', await itemNow(h, item), '8 x 1000000');
  is('cost of sales', await s.balance(codes.sale), 2_000_000);
  wrong.push(...await s.problems('after the correction'));

  // what the supplier is owed, on the document, in its list and for treasury
  const doc = await getOk<Q>(h, `/api/documents/${receipt}`);
  is('document amounts', `${doc.totalAmount} ${doc.correctedAmount} ${doc.payableAmount} ${doc.remainingAmount}`, '100000000 -90000000 10000000 10000000');
  const { readDocumentPayableAndSettled } = await import('../../services/documents/documentRemainingAmount.js');
  const { orm } = await import('../../db/drizzle.js');
  is('payable of treasury', (await readDocumentPayableAndSettled(orm, receipt))?.payable.toString(), '10000000');

  // the reports: the purchase of the day, its ledger line, and the profit of the sale
  const report = await purchases(h, s.f);
  is('purchase report', `${Number(report.totals.net) - Number(before.totals.net)} ${Number(report.totals.correction) - Number(before.totals.correction)} ${report.totals.documentCount - before.totals.documentCount}`, '10000000 -90000000 1');
  is('ledger line of the purchase report', Number(report.ledger?.unexplained), Number(before.ledger?.unexplained));
  const byItem = await purchases(h, s.f, `&groupBy=item&itemId=${item}`);
  is('average purchase price', byItem.rows[0]?.averageUnitPrice, 1_000_000);
  const sales = async () => (await getOk<SalesReport>(h, `/api/reports/sales?from=${s.f.today}&to=${s.f.today}&itemId=${item}`)).totals;
  is('cost in the sales report', (await sales()).cost, 2_000_000);

  // the Kardex shows the correction as a row that moves no goods
  const kardex = await getOk<{ entries: Array<{ type: string; quantity: number; totalAmount: number; runningBalance: number; runningWac: number }>; summary: { totalIn: number; totalOut: number } }>(h, `/api/inventory/item-kardex/${item}`);
  const last = kardex.entries.at(-1);
  is('Kardex row', `${last?.type} ${last?.quantity} ${last?.totalAmount} ${last?.runningBalance} ${last?.runningWac} ${kardex.summary.totalIn}/${kardex.summary.totalOut}`, 'value 0 -72000000 8 1000000 10/2');

  // the receipt is not voided while its price is corrected; a unit that comes back, then the whole sale, come at the corrected cost
  const voidRefused = await h.del(`/api/documents/${receipt}`);
  if (voidRefused.status < 400) wrong.push(`the void of a used and corrected receipt answered ${brief(voidRefused)}, expected a refusal`);
  const returned = await s.post('return', [{ itemId: item, quantity: 1, unit_price: 3_000_000 }], { returnOfDocumentId: invoice });
  is('stock after the return', await itemNow(h, item), '9 x 1000000');
  is('cost of sales after the return', await s.balance(codes.sale), 1_000_000);
  is('cost in the sales report after the return', (await sales()).cost, 1_000_000);
  wrong.push(...await s.problems('after the return'));
  for (const [what, id] of [['return', returned], ['invoice', invoice]] as const) {
    const undone = await h.del(`/api/documents/${id}`);
    if (undone.status !== 200) wrong.push(`voiding the ${what} answered ${brief(undone)}`);
    wrong.push(...await s.problems(`after voiding the ${what}`));
  }
  is('stock after the voids', await itemNow(h, item), '10 x 1000000');
  is('cost of sales after the voids', await s.balance(codes.sale), 0);

  // corrected back to its own price, the receipt is voided as any other
  const refused = await h.del(`/api/documents/${receipt}`);
  is('void of the corrected receipt', `${refused.status} ${codeOf(refused)}`, '409 DOCUMENT_HAS_PRICE_CORRECTION');
  const back = await correct(h, s, receipt, [{ documentItemId: line.documentItemId, unitPrice: 10_000_000 }]);
  if (back.status >= 400) wrong.push(`the correction back answered ${brief(back)}`);
  is('stock after the correction back', await itemNow(h, item), '10 x 10000000');
  wrong.push(...await s.problems('after the correction back'));
  const gone = await h.del(`/api/documents/${receipt}`);
  if (gone.status !== 200) wrong.push(`voiding the receipt answered ${brief(gone)}`);
  wrong.push(...await s.problems('after voiding the receipt'));
  is('corrections of the document', (await h.q(`SELECT COUNT(*)::int AS n FROM purchase_corrections WHERE document_id = $1`, [receipt]))[0]?.n, 2);
  return 'stock 8 x 1,000,000, cost of sales 2,000,000, supplier 10,000,000, reports and Kardex the same, returned and voided goods at the corrected cost';
}

async function projectCase(h: Harness, wrong: string[]): Promise<string> {
  const s = await setup(h);
  const is = expectThat(wrong);
  const codes = await accountCodes();
  const item = await s.item();
  const [row] = await h.q(`SELECT code, name, unit FROM items WHERE id = $1`, [item]);
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 500_000 }]);
  const project = await createProject(h, { sections: globalSection([{ itemCode: String(row.code), name: String(row.name), unit: String(row.unit), requiredQty: 6 }]), manualPurchaseItems: [], isFinalized: false });
  const remittance = await s.post('remittance', [{ itemId: item, quantity: 2, unit_price: 0 }], { projectId: project });
  const allocated = await h.post('/api/inventory/allocations/allocate', { projectId: project, allocations: [{ itemId: item, quantity: 3 }] });
  if (allocated.status >= 400) throw new Error(`setup: the allocation answered ${brief(allocated)}`);
  const [allocation] = await h.q(`SELECT id FROM project_bom_allocations WHERE project_id = $1 ORDER BY id DESC LIMIT 1`, [project]);
  is('work in progress before', await s.balance(codes.wip), 2_500_000);

  const [line] = (await s.sheet(receipt)).lines;
  const res = await correct(h, s, receipt, [{ documentItemId: line.documentItemId, unitPrice: 600_000 }]);
  if (res.status >= 400) throw new Error(`the correction answered ${brief(res)}`);
  is('stock after the correction', await itemNow(h, item), '5 x 600000');
  is('work in progress after the correction', await s.balance(codes.wip), 3_000_000);
  wrong.push(...await s.problems('after the correction'));
  const materials = await getOk<{ totalCost: number; rows: Array<{ cost: number }> }>(h, `/api/projects/${project}/issued-materials`);
  is('materials of the project', `${materials.totalCost} ${materials.rows.map(r => r.cost).sort((a, b) => a - b).join()}`, '3000000 1200000,1800000');

  const released = await h.post(`/api/inventory/allocations/${allocation.id}/release`, { reason: 'not needed' });
  if (released.status >= 400) wrong.push(`the release answered ${brief(released)}`);
  is('stock after the release', await itemNow(h, item), '8 x 600000');
  is('work in progress after the release', await s.balance(codes.wip), 1_200_000);
  wrong.push(...await s.problems('after the release'));
  const undone = await h.del(`/api/documents/${remittance}`);
  if (undone.status !== 200) wrong.push(`voiding the remittance answered ${brief(undone)}`);
  is('stock after the void', await itemNow(h, item), '10 x 600000');
  is('work in progress after the void', await s.balance(codes.wip), 0);
  wrong.push(...await s.problems('after the void'));
  return 'project share on the work in progress, brought back by the release and the void';
}

async function zeroPriceCase(h: Harness, wrong: string[]): Promise<string> {
  const s = await setup(h);
  const is = expectThat(wrong);
  const codes = await accountCodes();
  const item = await s.item();
  await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 100_000 }]);
  // entered as donated goods: at the average cost, against income
  const free = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 0, donated: true }]);
  is('income before', await s.balance(codes.donated), -1_000_000);
  const [line] = (await s.sheet(free)).lines;
  const priced = await correct(h, s, free, [{ documentItemId: line.documentItemId, unitPrice: 160_000 }]);
  if (priced.status >= 400) throw new Error(`pricing the line answered ${brief(priced)}`);
  is('stock after the price', await itemNow(h, item), '20 x 130000');
  is('income after the price', await s.balance(codes.donated), 0);
  is('owed for the line', (await getOk<Q>(h, `/api/documents/${free}`)).payableAmount, 1_600_000);
  wrong.push(...await s.problems('after the price of a free line'));
  // it was free after all
  const donated = await correct(h, s, free, [{ documentItemId: line.documentItemId, unitPrice: 0, donated: true }]);
  if (donated.status >= 400) wrong.push(`marking it donated answered ${brief(donated)}`);
  is('stock as donated goods', await itemNow(h, item), '20 x 100000');
  is('income as donated goods', await s.balance(codes.donated), -1_000_000);
  wrong.push(...await s.problems('after marking it donated'));

  const foreign = await s.item();
  const euro = await s.post('receipt', [{ itemId: foreign, quantity: 4, unit_price: 30 }], { currency: 'EUR', exchangeRate: 500_000 });
  const [euroLine] = (await s.sheet(euro)).lines;
  const res = await correct(h, s, euro, [{ documentItemId: euroLine.documentItemId, unitPrice: 25, discount: 10 }]);
  if (res.status >= 400) throw new Error(`the foreign correction answered ${brief(res)}`);
  is('foreign stock', await itemNow(h, foreign), '4 x 11250000');
  const doc = await getOk<Q>(h, `/api/documents/${euro}`);
  is('foreign amounts', `${doc.correctedAmount} ${doc.payableAmount}`, '-30 90');
  is('purchase report in euro', (await purchases(h, s.f, `&currency=EUR&itemId=${foreign}`)).totals.net, 90);
  const inRials = await purchases(h, s.f, '&currency=EUR');
  is('ledger line in euro', Number(inRials.ledger?.unexplained), 0);
  wrong.push(...await s.problems('after the foreign correction'));
  // the cost of a line is rounded by itself before and after, so what twenty of them change by is 14 rials off the supplier's row
  const many = await s.post('receipt', Array.from({ length: 20 }, () => ({ itemId: foreign, quantity: 1, unit_price: 2.1 })), { currency: 'EUR', exchangeRate: 612_347 });
  const all = await correct(h, s, many, (await s.sheet(many)).lines.map(l => ({ documentItemId: l.documentItemId, unitPrice: 2.2 })));
  if (all.status >= 400) wrong.push(`twenty foreign lines corrected at once answered ${brief(all)}`);
  wrong.push(...await s.problems('after the correction of twenty foreign lines'));
  return 'free line priced and marked donated, 4 at 30 EUR corrected to 25 EUR less 10';
}

async function refusalsCase(h: Harness, wrong: string[]): Promise<string> {
  const s = await setup(h);
  const item = await s.item();
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 5, unit_price: 200_000 }]);
  const [line] = (await s.sheet(receipt)).lines;
  const refused = async (what: string, expected: string, attempt: Promise<{ status: number; body?: unknown }>) => {
    const res = await attempt;
    if (`${res.status} ${codeOf(res)}` !== expected) wrong.push(`${what} answered ${brief(res)}, expected ${expected}`);
  };
  const at = (unitPrice: number, extra: Q = {}) => correct(h, s, receipt, [{ documentItemId: line.documentItemId, unitPrice }], extra);

  const buyer = await h.sessionWith(['documents.create', 'documents.view', 'warehouse.view', 'accounting.view']);
  const forbidden = await correct(h, s, receipt, [{ documentItemId: line.documentItemId, unitPrice: 100_000 }], {}, buyer);
  if (forbidden.status !== 403) wrong.push(`a user without the permission answered ${brief(forbidden)}, expected 403`);
  await refused('an old version', '409 OCC_CONFLICT', at(100_000, { version: 999 }));
  await refused('the same price', '422 PURCHASE_CORRECTION_NOTHING_CHANGED', at(200_000));
  await refused('no price without a tick', '422 PURCHASE_CORRECTION_ZERO_PRICE', at(0));
  await refused('a day after today', '422 PURCHASE_CORRECTION_FUTURE_DATE', at(100_000, { date: '2099-01-01' }));
  await refused('a day before the receipt', '422 PURCHASE_CORRECTION_BACKDATED', at(100_000, { date: '2026-04-01' }));
  const sale = await s.post('invoice', [{ itemId: item, quantity: 1, unit_price: 300_000 }]);
  const notPurchase = await h.get(`/api/documents/${sale}/price-corrections`);
  if (`${notPurchase.status} ${codeOf(notPurchase)}` !== '422 PURCHASE_CORRECTION_NOT_PURCHASE') wrong.push(`the sheet of an invoice answered ${brief(notPurchase)}`);

  // all sold: the whole difference is cost of sales, and the cost on the card stays as the movements left it
  await s.post('invoice', [{ itemId: item, quantity: 4, unit_price: 300_000 }]);
  const [card] = await h.q(`SELECT code, name, unit, category, version FROM items WHERE id = $1`, [item]);
  const typed = await h.put(`/api/items/${item}`, { code: card.code, name: card.name, unit: card.unit, category: card.category, weighted_average_cost: 90_000, version: Number(card.version) });
  if (typed.status !== 422) wrong.push(`typing another average cost on a sold out item answered ${brief(typed)}, expected a refusal`);
  const last = await at(150_000);
  if (last.status >= 400) wrong.push(`correcting a sold out receipt answered ${brief(last)}`);
  const codes = await accountCodes();
  if (await s.balance(codes.sale) !== 750_000) wrong.push(`cost of sales ${await s.balance(codes.sale)}, expected 750,000`);
  wrong.push(...await s.problems('after correcting a sold out receipt'));
  return 'permission, version, unchanged and zero price, future and earlier day refused; sold out goods corrected in the cost of sales';
}
