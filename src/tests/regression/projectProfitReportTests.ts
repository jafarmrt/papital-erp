import { orm } from '../../db/drizzle.js';
import { pieceworkLogs } from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { ROLE_TEMPLATES } from '../../lib/permissions/roleTemplates.js';
import type { ProjectProfitReport, ProjectProfitRow, WagePair } from '../../lib/reports/projectProfitReport.js';
import { fundedBank, newTask, newWorker } from '../invariants/payrollScenarios.js';
import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { brief, fixture, type Fixture } from './documentEntryTests.js';
import { allocate, delivered, project } from './productionRealCostTests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12 (full review fixes, package 11): «سود پروژه‌ها» (`GET /reports/project-profit` and `/reports/project-profit/:id`): the cost
 * of a project with and without its piecework, where the goods it delivered went, its sales and its profit. The records are
 * made through the real Express routes and every figure is worked out by hand.
 */
export async function runProjectProfitReportTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_project_profit_figures_v12',
      'v12: a project of 10 has its materials, waste, expense and piecework as cost, the invoices that name it and the oldest-first share of the others as sales, and its profit with and without wages',
      ['reports', 'projects', 'package11', 'v12'], figuresCase],
    ['reg_project_profit_vouchers_v12',
      'v12: the vouchers that name a project count once in its cost: a reversed one, the closing of a year and an amount moved off its work in progress add nothing, and one put on it by hand does',
      ['reports', 'projects', 'accounting', 'package11', 'v12'], vouchersCase],
    ['reg_project_profit_typed_cost_and_waste_v12',
      'v12: a receipt at a cost other than the real one adds nothing to the cost of its project, whatever account its difference is on, and waste that names no project is an estimated loss while a remittance is only named',
      ['reports', 'projects', 'accounting', 'mapping', 'package11', 'v12'], typedCostCase],
    ['reg_project_profit_batches_v12',
      'v12: a project that delivers in two batches keeps the sale of the first one, and bought goods of the same item allocated in two halves are its materials and not its own products',
      ['reports', 'projects', 'package11', 'v12'], batchesCase],
    ['reg_project_profit_cleared_difference_v12',
      'v12: clearing the cost difference of a receipt against another account of the project changes no cost, and a voucher that names two projects gives the same figures for one project and in the list',
      ['reports', 'projects', 'accounting', 'package11', 'v12'], clearedCase],
    ['reg_project_profit_list_and_access_v12',
      'v12: the list of projects is searched, filtered, sorted and paged on the server with the totals of every row, and needs its own key, which no ready-made role holds',
      ['reports', 'projects', 'permission', 'paging', 'package11', 'v12'], listCase],
  ]);
}

const URL = '/api/reports/project-profit';
export const pair = (value: WagePair | null) => value && [Number(value.withoutWages), Number(value.withWages)];
export const expectSame = (wrong: string[], what: string, got: unknown, expected: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push(`${what}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
};

export async function profitOf(h: Harness, projectId: number): Promise<ProjectProfitRow> {
  const res = await h.get(`${URL}/${projectId}`);
  if (res.status !== 200) throw new Error(`the profit of the project answered ${brief(res)}`);
  return res.body as ProjectProfitRow;
}

async function listed(h: Harness, query: string): Promise<ProjectProfitReport> {
  const res = await h.get(`${URL}?${query}`);
  if (res.status !== 200) throw new Error(`the list ${query} answered ${brief(res)}`);
  return res.body as ProjectProfitReport;
}

export async function recorded(h: Harness, f: Fixture, docType: string, itemId: number, quantity: number, unitPrice: number, extra: { discount?: number; [field: string]: unknown } = {}): Promise<number> {
  const { discount, ...fields } = extra;
  const res = await h.post('/api/documents', f.doc(docType, 'final', [{ itemId, quantity, unit_price: unitPrice, location: f.wh, ...(discount ? { discount } : {}) }], fields));
  const id = Number((res.body as { docId?: unknown })?.docId);
  if (res.status !== 200 || !Number.isInteger(id)) throw new Error(`setup: ${docType} of ${quantity} answered ${brief(res)}`);
  return id;
}

async function logWages(projectId: number, day: string, amounts: number[]): Promise<void> {
  const [personnelId, taskId] = [await newWorker('profit'), await newTask()];
  await orm.insert(pieceworkLogs).values(amounts.map(amount => ({
    personnelId, taskId, projectId, date: day, dateIso: day, quantity: 1, unitRate: money(amount), totalAmount: money(amount), status: 'pending',
  })));
}

export async function accountIds(h: Harness): Promise<{ expense: number; cash: number; wip: number }> {
  const [expense] = await h.q(`SELECT id FROM accounts WHERE account_type = 'expense' AND level = 'subsidiary' AND is_deleted = 0 AND code LIKE '70%' ORDER BY code LIMIT 1`);
  const [cash] = await h.q(`SELECT id FROM accounts WHERE code = '1001' AND is_deleted = 0`);
  const [wip] = await h.q(`SELECT id FROM accounts WHERE code = '1402' AND is_deleted = 0`);
  if (!expense || !cash || !wip) throw new Error('setup: an account of the chart is missing');
  return { expense: Number(expense.id), cash: Number(cash.id), wip: Number(wip.id) };
}

/** a manual voucher; an amount below zero is a credit */
export async function voucher(h: Harness, f: Fixture, rows: Array<{ accountId: number; amount: number; projectId?: number }>, status: 'draft' | 'approved' = 'draft'): Promise<number> {
  const res = await h.post('/api/accounting/vouchers', {
    date: f.today, status, description: `profit ${h.tag}`, controlReason: 'آزمون سود پروژه',
    items: rows.map(({ accountId, amount, projectId }) => ({
      accountId, debit: Math.max(amount, 0), credit: Math.max(-amount, 0), ...(projectId ? { detailedType: 'project', detailedId: projectId } : {}),
    })),
  });
  if (res.status !== 201) throw new Error(`setup: a manual voucher answered ${brief(res)}`);
  return Number((res.body as { id?: unknown }).id);
}

async function figuresCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const material = await f.item(50, 1_000);
  const ring = await f.item(0, 0);
  const accounts = await accountIds(h);
  // two older rings stand in stock before the project's ten
  await recorded(h, f, 'receipt', ring, 2, 900);
  const projectId = await project(h, f, [[ring, 10]]);
  await allocate(h, f, projectId, material, 3);
  const released = await allocate(h, f, projectId, material, 4);
  const release = await h.post(`/api/inventory/allocations/${released}/release`, { reason: 'آزمون' });
  if (release.status !== 200) throw new Error(`setup: the release answered ${brief(release)}`);
  await recorded(h, f, 'remittance', material, 2, 0, { projectId });
  await recorded(h, f, 'waste', material, 1, 0, { projectId });
  await voucher(h, f, [{ accountId: accounts.expense, amount: 800, projectId }, { accountId: accounts.cash, amount: -800 }]);
  await logWages(projectId, f.today, [2_500, 1_500, 777]);
  await h.q('UPDATE piecework_logs SET is_deleted = 1 WHERE project_id = $1 AND total_amount = 777', [projectId]);

  const before = await profitOf(h, projectId);
  expectSame(wrong, 'before any delivery', [before.finished, before.gap, before.profit, pair(before.cost)], [false, 'unfinished', null, [6_800, 10_800]]);

  await delivered(h, f, projectId, [{ itemId: ring, quantity: 10 }]);
  const plain = await recorded(h, f, 'invoice', ring, 5, 2_000, { vatPercent: 10 });
  // the return names a project of its own, but it is of the invoice's, which has none
  const bystander = await project(h, f, [[await f.item(0, 0), 1]]);
  await recorded(h, f, 'return', ring, 1, 2_000, { returnOfDocumentId: plain, projectId: bystander });
  await recorded(h, f, 'invoice', ring, 3, 3_000, { discount: 600, projectId });
  await recorded(h, f, 'invoice', material, 1, 5, { currency: 'USD', exchangeRate: 1_000, projectId });
  const voided = await h.del(`/api/documents/${await recorded(h, f, 'invoice', ring, 2, 9_000, { projectId })}`);
  if (voided.status !== 200) throw new Error(`setup: the void answered ${brief(voided)}`);
  await recorded(h, f, 'waste', ring, 1, 0, { projectId });
  await recorded(h, f, 'remittance', ring, 1, 0);

  const row = await profitOf(h, projectId);
  const { materials, waste, expenses, workInProgress, wages } = row.cost;
  // 3 allocated and 2 on a remittance; the 4 released are not a cost, and neither is the project's own ring that went to waste
  expectSame(wrong, 'cost', [materials, waste, expenses, workInProgress, wages, ...pair(row.cost) ?? []].map(Number), [5_000, 1_000, 800, 0, 4_000, 6_800, 10_800]);
  // the invoice without a project sold 4 after its return: the 2 older rings and 2 of the project, for 2,000 each before VAT
  expectSame(wrong, 'sales', [row.sales.linked, row.sales.otherGoods, row.sales.estimated, row.sales.total].map(Number), [13_400, 5_000, 4_000, 17_400]);
  const [product] = row.products;
  expectSame(wrong, 'where the rings went', [product.planned, product.delivered, product.soldLinked, product.soldEstimated, product.wasted, product.otherOut, product.inStock].map(Number), [10, 10, 3, 2, 1, 1, 3]);
  expectSame(wrong, 'one ring', [pair(product.unitCost), Number(product.sales), pair(product.profit)], [[680, 1_080], 12_400, [8_320, 5_920]]);
  // the five rings and the material of the foreign invoice, at its Kardex cost of 1,000
  expectSame(wrong, 'profit', [row.gap, pair(row.soldCost), pair(row.wastedCost), pair(row.inStockCost), pair(row.profit)], [null, [4_400, 6_400], [680, 1_080], [2_040, 3_240], [12_320, 9_920]]);
  expectSame(wrong, 'notes', row.notes, { issues: 3, issuesWithoutCost: 0, wageLogs: 2, unratedInvoices: [], withdrawnByHand: '0', clearedDifference: '0', correctedBetweenReceipts: false });

  const inList = (await listed(h, `search=${encodeURIComponent(row.projectCode)}`)).rows.find(r => r.projectId === projectId);
  expectSame(wrong, 'the row of the list', inList, row);
  // an older foreign invoice without a rate, which the form no longer takes
  const unrated = await recorded(h, f, 'invoice', material, 1, 5, { currency: 'USD', exchangeRate: 1_000, projectId: bystander });
  const [{ ref_number: unratedNumber }] = await h.q('UPDATE documents SET exchange_rate = NULL WHERE id = $1 RETURNING ref_number', [unrated]);
  const other = await profitOf(h, bystander);
  expectSame(wrong, 'an invoice without a rate', other.notes.unratedInvoices, [unratedNumber]);
  expectSame(wrong, 'a project that only a return of another sale names', [Number(other.sales.total), (await listed(h, `search=${encodeURIComponent(other.projectCode)}`)).rows.find(r => r.projectId === bystander)], [0, other]);
  const sales = await h.get(`/api/reports/sales?from=${f.today}&to=${f.today}&projectId=${projectId}`);
  expectSame(wrong, 'the sales report of the project', Number((sales.body as { totals?: { netAfterReturns?: string } }).totals?.netAfterReturns), 13_400);
  return '6,800 of cost and 4,000 of piecework over 10 rings make 680 and 1,080 a ring; sales of 17,400 leave 12,320 without wages and 9,920 with them';
}

async function vouchersCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const { expense, cash, wip } = await accountIds(h);
  const projectId = await project(h, f, [[await f.item(0, 0), 10]]);
  const costs = async () => {
    const { cost, notes } = await profitOf(h, projectId);
    return [cost.expenses, cost.workInProgress, cost.withoutWages, notes.withdrawnByHand].map(Number);
  };
  await voucher(h, f, [{ accountId: expense, amount: 800, projectId }, { accountId: cash, amount: -800 }]);
  expectSame(wrong, 'a draft expense', await costs(), [800, 0, 800, 0]);

  const mistake = await voucher(h, f, [{ accountId: wip, amount: 500, projectId }, { accountId: cash, amount: -500 }], 'approved');
  expectSame(wrong, 'put on the work in progress by hand', await costs(), [800, 500, 1_300, 0]);
  const reversed = await h.post(`/api/accounting/vouchers/${mistake}/reverse`, { date: f.today, reason: 'آزمون برگشت', controlReason: 'آزمون برگشت' });
  if (![200, 201].includes(reversed.status)) throw new Error(`setup: the reversal answered ${brief(reversed)}`);
  expectSame(wrong, 'after its reversal', await costs(), [800, 0, 800, 0]);

  await voucher(h, f, [{ accountId: expense, amount: 300, projectId }, { accountId: wip, amount: -300, projectId }]);
  expectSame(wrong, 'moved from the work in progress to an expense', await costs(), [800, 0, 800, 0]);
  await voucher(h, f, [{ accountId: cash, amount: 200 }, { accountId: wip, amount: -200, projectId }]);
  expectSame(wrong, 'taken off the work in progress', await costs(), [800, 0, 800, 200]);

  const closing = await voucher(h, f, [{ accountId: cash, amount: 800 }, { accountId: expense, amount: -800, projectId }]);
  expectSame(wrong, 'a credit on the expense', await costs(), [0, 0, 0, 200]);
  await h.q(`UPDATE journal_vouchers SET voucher_type = 'closing', source_fiscal_year = 1404 WHERE id = $1`, [closing]);
  expectSame(wrong, 'the closing of a year', await costs(), [800, 0, 800, 200]);

  const second = await project(h, f, [[await f.item(0, 0), 10]]);
  await voucher(h, f, [{ accountId: wip, amount: 100, projectId: second }, { accountId: wip, amount: -100, projectId }]);
  await voucher(h, f, [{ accountId: expense, amount: 50, projectId: second }, { accountId: wip, amount: -50, projectId }]);
  expectSame(wrong, 'moved to another project', await costs(), [800, -150, 650, 200]);
  const { cost } = await profitOf(h, second);
  expectSame(wrong, 'the other project', [cost.expenses, cost.workInProgress, cost.withoutWages].map(Number), [50, 100, 150]);
  const { rows } = await listed(h, `search=${encodeURIComponent(h.tag)}`);
  expectSame(wrong, 'the two in the list', [projectId, second].map(id => Number(rows.find(row => row.projectId === id)?.cost.withoutWages)), [650, 150]);
  return 'an expense of 800 stays 800 through a reversed voucher, a move off the work in progress and the closing of the year; 150 moved to another project make the first cheaper by it';
}

async function typedCostCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const { expense, cash } = await accountIds(h);
  const [own] = await h.q('SELECT code FROM accounts WHERE id = $1', [expense]);
  const [variance] = await h.q(`SELECT id FROM accounts WHERE code = '6005' AND is_deleted = 0`);
  const [material, ring] = [await f.item(20, 1_000), await f.item(0, 0)];
  const projectId = await project(h, f, [[ring, 10]]);
  await allocate(h, f, projectId, material, 10);
  const bankAccountId = await fundedBank();
  const pay = async (amount: number, contraAccountId: number) => {
    const res = await h.post('/api/accounting/treasury', {
      type: 'payment', method: 'bank_transfer', amount, bankAccountId, partyType: 'other', partyName: 'فروشگاه', contraAccountId, projectId, date: f.today,
    });
    if (res.status !== 201) throw new Error(`setup: a payment of ${amount} answered ${brief(res)}`);
  };
  // an expense of 800, 500 of it by a manual voucher and 300 paid from the bank
  await voucher(h, f, [{ accountId: expense, amount: 500, projectId }, { accountId: cash, amount: -500 }]);
  await pay(300, expense);
  await delivered(h, f, projectId, [{ itemId: ring, quantity: 10, unitPrice: 1_400 }], 'آزمون بهای دیگر');
  const [difference] = await h.q(`SELECT COALESCE(SUM(credit - debit), 0)::float AS amount FROM journal_voucher_items WHERE account_id = $1 AND detailed_type = 'project' AND detailed_id = $2 AND is_deleted = 0`, [variance?.id, projectId]);
  expectSame(wrong, 'setup: the difference on 6005', Number(difference?.amount), 4_000);
  await recorded(h, f, 'invoice', ring, 5, 2_000);
  await recorded(h, f, 'waste', ring, 3, 0);
  await recorded(h, f, 'remittance', ring, 1, 0);

  const figures = async () => {
    const row = await profitOf(h, projectId);
    return [Number(row.cost.expenses), ...[row.cost, row.products[0].unitCost, row.soldCost, row.wastedCost, row.otherOutCost, row.inStockCost, row.profit].map(value => pair(value)?.[0])];
  };
  // 10,000 of material and 800 make 1,080 a ring: 5 sold for 10,000, 3 to waste, 1 on a remittance, 1 left
  const expected = [800, 10_800, 1_080, 5_400, 3_240, 1_080, 1_080, 1_360];
  expectSame(wrong, 'figures', await figures(), expected);
  const { products } = await profitOf(h, projectId);
  expectSame(wrong, 'where the rings went', [products[0].wasted, products[0].wastedEstimated, products[0].otherOut, products[0].inStock].map(Number), [3, 3, 1, 1]);

  const map = async (code: string) => {
    const res = await h.post('/api/accounting/mappings', { productionVarianceAccountCode: code });
    if (res.status !== 200) throw new Error(`setup: the mapping to ${code} answered ${brief(res)}`);
  };
  try {
    for (const code of ['6003', String(own?.code)]) {
      await map(code);
      expectSame(wrong, `the difference account mapped to ${code} later`, await figures(), expected);
    }
  } finally {
    await map('6005');
  }
  const onVariance = async () => {
    const { cost, notes } = await profitOf(h, projectId);
    return [cost.expenses, cost.withoutWages, notes.clearedDifference].map(Number);
  };
  await pay(100, Number(variance?.id));
  expectSame(wrong, 'an expense paid on 6005', await onVariance(), [900, 10_900, 0]);
  await voucher(h, f, [{ accountId: Number(variance?.id), amount: 4_000, projectId }, { accountId: cash, amount: -4_000 }]);
  expectSame(wrong, 'the difference cleared by hand', await onVariance(), [900, 10_900, 4_000]);
  await voucher(h, f, [{ accountId: Number(variance?.id), amount: 200, projectId }, { accountId: cash, amount: -200 }]);
  expectSame(wrong, 'an expense registered by hand on 6005 beyond it', await onVariance(), [1_100, 11_100, 4_000]);
  return 'the 4,000 between the typed and the real cost is in no figure under any mapping, also when it is cleared by hand; 3 rings to waste cost 3,240 and one on a remittance 1,080';
}

async function batchesCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const material = await f.item(100, 1_000);
  const figures = async (projectId: number) => {
    const row = await profitOf(h, projectId);
    const [{ delivered: cameIn, sentBack, soldLinked, soldEstimated, inStock }] = row.products;
    return [cameIn, sentBack, soldLinked, soldEstimated, inStock, row.sales.total, row.profit?.withoutWages].map(value => (value === undefined ? null : Number(value)));
  };
  // 15 at 1,000: ten are sold at 2,000 before another project makes ten of the same ring, and the last five on an invoice of the project
  const ring = await f.item(0, 0);
  const projectId = await project(h, f, [[ring, 15]]);
  await allocate(h, f, projectId, material, 15);
  await delivered(h, f, projectId, [{ itemId: ring, quantity: 10 }]);
  await recorded(h, f, 'invoice', ring, 10, 2_000);
  const second = await project(h, f, [[ring, 10]]);
  await allocate(h, f, second, material, 10);
  await delivered(h, f, second, [{ itemId: ring, quantity: 10 }]);
  await delivered(h, f, projectId, [{ itemId: ring, quantity: 5 }]);
  await recorded(h, f, 'invoice', ring, 5, 3_000, { projectId });
  expectSame(wrong, 'the project of two batches', await figures(projectId), [15, 0, 5, 10, 0, 35_000, 20_000]);
  expectSame(wrong, 'the project beside it', await figures(second), [10, 0, 0, 0, 10, 0, null]);

  // of ten sold from stock four come back; the next sale takes the ring of another project, so the invoice of the first finds them
  const shared = await f.item(0, 0);
  const ten = async () => {
    const id = await project(h, f, [[shared, 10]]);
    await allocate(h, f, id, material, 10);
    await delivered(h, f, id, [{ itemId: shared, quantity: 10 }]);
    return id;
  };
  const early = await ten();
  const fromStock = await recorded(h, f, 'invoice', shared, 10, 2_000);
  const late = await ten();
  await recorded(h, f, 'return', shared, 4, 2_000, { returnOfDocumentId: fromStock });
  await recorded(h, f, 'invoice', shared, 4, 2_000);
  await recorded(h, f, 'invoice', shared, 4, 3_000, { projectId: early });
  expectSame(wrong, 'the project whose goods came back', await figures(early), [10, 0, 4, 6, 0, 24_000, 14_000]);
  expectSame(wrong, 'the project sold in their place', await figures(late), [10, 0, 0, 4, 6, 8_000, 4_000]);

  // ten rings bought at 1,000 and finished in two halves
  const bare = await f.item(0, 0);
  await recorded(h, f, 'receipt', bare, 10, 1_000);
  const finishing = await project(h, f, [[bare, 10]]);
  for (let half = 0; half < 2; half += 1) {
    await allocate(h, f, finishing, bare, 5);
    await delivered(h, f, finishing, [{ itemId: bare, quantity: 5 }]);
  }
  await recorded(h, f, 'invoice', bare, 10, 2_000, { projectId: finishing });
  // the first half came in at 500, half of its material for ten, so the second one left at the average of 750: 5,000 and 3,750
  expectSame(wrong, 'bought goods finished in two halves', await figures(finishing), [10, 0, 10, 0, 0, 20_000, 11_250]);
  return 'of 15 rings in two batches 10 are sold from stock and 5 on the invoice of the project, for a profit of 20,000; ten bought rings finished in two halves are ten products, sold for 11,250 above their material';
}

async function clearedCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const { expense, cash, wip } = await accountIds(h);
  const [found] = await h.q(`SELECT id FROM accounts WHERE code = '6005' AND is_deleted = 0`);
  const variance = Number(found?.id);
  const material = await f.item(100, 1_000);
  /** ten rings of 10,000 of material, delivered at a cost `more` above it, or below it */
  const typed = async (more: number) => {
    const ring = await f.item(0, 0);
    const projectId = await project(h, f, [[ring, 10]]);
    await allocate(h, f, projectId, material, 10);
    await delivered(h, f, projectId, [{ itemId: ring, quantity: 10, unitPrice: 1_000 + more / 10 }], 'آزمون بهای دیگر');
    return projectId;
  };
  const costs = async (projectId: number) => {
    const row = await profitOf(h, projectId);
    const inList = (await listed(h, `search=${encodeURIComponent(row.projectCode)}`)).rows.find(r => r.projectId === projectId);
    expectSame(wrong, `the row of project ${projectId} in the list`, inList, row);
    return [row.cost.expenses, row.cost.workInProgress, row.cost.withoutWages, row.notes.withdrawnByHand, row.notes.clearedDifference].map(Number);
  };
  const first = await typed(4_000);
  await voucher(h, f, [{ accountId: expense, amount: 4_000, projectId: first }, { accountId: cash, amount: -4_000 }]);
  expectSame(wrong, 'an expense beside a typed cost', await costs(first), [4_000, 0, 14_000, 0, 0]);
  await voucher(h, f, [{ accountId: variance, amount: 4_000, projectId: first }, { accountId: expense, amount: -4_000, projectId: first }]);
  expectSame(wrong, 'the difference cleared by the account of the expense', await costs(first), [4_000, 0, 14_000, 0, 0]);

  // one voucher at the end of the month for two projects, the first with 4,000 of material after its receipt
  const [second, third] = [await typed(4_000), await typed(3_000)];
  await allocate(h, f, second, material, 4);
  await voucher(h, f, [
    { accountId: variance, amount: 4_000, projectId: second }, { accountId: variance, amount: 3_000, projectId: third },
    { accountId: wip, amount: -4_000, projectId: second }, { accountId: cash, amount: -3_000 },
  ]);
  expectSame(wrong, 'the difference cleared by the work in progress of the project', await costs(second), [0, 0, 14_000, 0, 0]);
  expectSame(wrong, 'the other project of the voucher', await costs(third), [0, 0, 10_000, 0, 3_000]);
  // the typed cost of the fourth held 3,000 of the material of the first
  const fourth = await typed(3_000);
  await voucher(h, f, [{ accountId: variance, amount: 3_000, projectId: fourth }, { accountId: wip, amount: -3_000, projectId: first }]);
  expectSame(wrong, 'material moved to the project whose typed cost held it', [await costs(first), await costs(fourth)], [[4_000, -3_000, 11_000, 0, 0], [3_000, 0, 13_000, 0, 0]]);
  // one typed too high and one too low, cleared against each other: known only from the receipts of both
  const [high, low] = [await typed(3_000), await typed(-3_000)];
  await voucher(h, f, [{ accountId: variance, amount: 3_000, projectId: high }, { accountId: variance, amount: -3_000, projectId: low }]);
  expectSame(wrong, 'two differences cleared against each other', [await costs(high), await costs(low)], [[0, 0, 10_000, 0, 3_000], [0, 0, 10_000, 0, 3_000]]);
  return 'a typed cost 4,000 above the real one is cleared against an expense or the work in progress of the project without a change of its 14,000 of cost, also in a voucher of two projects';
}

async function listCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const material = await f.item(100, 1_000);
  const make = async (used: number, sold: number | null): Promise<number> => {
    const ring = await f.item(0, 0);
    const projectId = await project(h, f, [[ring, 2]]);
    await allocate(h, f, projectId, material, used);
    if (sold === null) return projectId;
    await delivered(h, f, projectId, [{ itemId: ring, quantity: 2 }]);
    if (sold > 0) await recorded(h, f, 'invoice', ring, 2, sold, { projectId });
    return projectId;
  };
  const gain = await make(2, 4_000);
  const loss = await make(6, 1_000);
  const open = await make(8, null);
  const unsold = await make(1, 0);
  const gone = await make(1, null);
  await h.q('UPDATE production_projects SET is_deleted = 1 WHERE id = $1', [gone]);

  const mine = `search=${encodeURIComponent(h.tag)}`;
  const ids = (report: ProjectProfitReport) => report.rows.map(row => row.projectId);
  const all = await listed(h, mine);
  expectSame(wrong, 'newest first, without the deleted one', ids(all), [unsold, open, loss, gain]);
  expectSame(wrong, 'totals', [all.totals.projects, all.totals.withProfit, pair(all.totals.cost), Number(all.totals.sales), pair(all.totals.profit)], [4, 2, [17_000, 17_000], 10_000, [2_000, 2_000]]);
  expectSame(wrong, 'by profit', ids(await listed(h, `${mine}&sort=profit`)), [gain, loss, unsold, open]);
  expectSame(wrong, 'by cost', ids(await listed(h, `${mine}&sort=cost`)), [open, loss, gain, unsold]);
  expectSame(wrong, 'finished', ids(await listed(h, `${mine}&state=finished`)), [unsold, loss, gain]);
  expectSame(wrong, 'open', ids(await listed(h, `${mine}&state=open`)), [open]);
  const page = await listed(h, `${mine}&limit=3&page=2`);
  expectSame(wrong, 'second page', [ids(page), page.total, page.page, page.totals.projects], [[gain], 4, 2, 4]);
  expectSame(wrong, 'a page past the end', ids(await listed(h, `${mine}&limit=3&page=9`)), [gain]);
  expectSame(wrong, 'every row', ids(await listed(h, `${mine}&limit=1&page=3&export=true`)), ids(all));
  expectSame(wrong, 'none found', [(await listed(h, 'search=NO-SUCH-PROJECT')).total], [0]);

  const reader = await h.sessionWith(['reports.project_profit']);
  const other = await h.sessionWith(['reports.view', 'reports.sales', 'reports.inventory_value', 'projects.view', 'piecework.view', 'accounting.reports', 'products.view_costs']);
  const status = async (path: string, session = h.admin) => (await h.get(`${URL}${path}`, session)).status;
  expectSame(wrong, 'access', [await status('', reader), await status(`/${gain}`, reader), await status('', other), await status(`/${gain}`, other)], [200, 200, 403, 403]);
  expectSame(wrong, 'refused', [await status(`/${gone}`), await status('/2000000000'), await status('/x'), await status('?state=all'), await status('?sort=name'), await status('?projectId=1')], [404, 404, 400, 400, 400, 400]);
  expectSame(wrong, 'ready-made roles that hold the key', ROLE_TEMPLATES.filter(role => role.permissions.includes('reports.project_profit')).map(role => role.code), []);
  return 'four live projects of the test in every order and state; the key alone opens the list and one project, and no other key does';
}
