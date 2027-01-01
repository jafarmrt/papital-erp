import type { IncomeStatementReport } from '../../lib/accounting/financialStatements.js';
import { PRODUCTION_COST_KINDS, type ProductionCostFigures, type ProductionCostReport } from '../../lib/reports/productionCostReport.js';
import { addLog, issueApproved, newTask, newWorker } from '../invariants/payrollScenarios.js';
import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { brief, fixture, type Fixture } from './documentEntryTests.js';
import { allocate, delivered, project } from './productionRealCostTests.js';
import { accountIds, expectSame, recorded, voucher } from './projectProfitReportTests.js';
import { correct, getOk, setup } from './purchaseCorrectionV12Tests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12: «هزینهٔ تولید در برابر بهای محصول» (`GET /reports/production-cost`). The records are made through the real Express routes,
 * and every figure is what they add to the report, worked out by hand.
 */
export async function runProductionCostReportTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_production_cost_figures_v12',
      'v12: materials, waste and costs of the workshop against the cost of the products, with what stays in the projects, a conversion, a void and a corrected price; the gap is that of the income statement',
      ['reports', 'accounting', 'projects', 'v12'], figuresCase],
    ['reg_production_cost_wages_v12',
      'v12: piecework waits outside the figures until its payslip is issued, then stands in the month of the work with the fixed salary beside it',
      ['reports', 'accounting', 'payroll', 'v12'], wagesCase],
    ['reg_production_cost_counted_vouchers_v12',
      'v12: approved vouchers alone, the drafts named and counted on request; an opening voucher is no cost, a sale on a production account neither; its access is that of the accounting reports',
      ['reports', 'accounting', 'permission', 'v12'], countedCase],
  ]);
}

const URL = '/api/reports/production-cost';
/** materials, piecework, salaries, waste, other; then all of them, the products, what stays in the projects and the gap */
const numbers = (row: ProductionCostFigures) => [...PRODUCTION_COST_KINDS.map(kind => row[kind]), row.spent, row.products, row.wipChange, row.gap].map(Number);

const read = (h: Harness, from: string, to: string, drafts = true) =>
  getOk<ProductionCostReport>(h, `${URL}?from=${from}&to=${to}${drafts ? '&includeDrafts=true' : ''}`);

/** what the steps since the last call added to the totals of the day */
function watch(h: Harness, f: Fixture, drafts = true) {
  let last: number[] | null = null;
  return async (): Promise<number[]> => {
    const report = await read(h, f.today, f.today, drafts);
    const now = numbers(report.totals);
    const added = now.map((value, i) => Math.round((value - (last?.[i] ?? 0)) * 10_000) / 10_000);
    last = now;
    return added;
  };
}

const voidDocument = async (h: Harness, id: number) => {
  const res = await h.del(`/api/documents/${id}`);
  if (res.status !== 200) throw new Error(`setup: the void answered ${brief(res)}`);
};

async function figuresCase(h: Harness, wrong: string[]): Promise<string> {
  const s = await setup(h);
  const { f } = s;
  const accounts = await accountIds(h);
  const [workshop] = await h.q(`SELECT id FROM accounts WHERE code = '6003' AND is_deleted = 0`);
  const material = await f.item(50, 1_000);
  const [ring, planned] = [await f.item(0, 0), await f.item(0, 0)];
  const added = watch(h, f);
  await added();

  await recorded(h, f, 'remittance', material, 3, 0);
  expectSame(wrong, '3 of 1,000 used without a project', await added(), [3_000, 0, 0, 0, 0, 3_000, 0, 0, 3_000]);
  await recorded(h, f, 'production_receipt', ring, 2, 2_500, { buyer_name: '', inOut: 'in' });
  expectSame(wrong, 'two products at 2,500', await added(), [0, 0, 0, 0, 0, 0, 5_000, 0, -5_000]);

  const projectId = await project(h, f, [[planned, 4]]);
  await allocate(h, f, projectId, material, 4);
  expectSame(wrong, '4 allocated to a project', await added(), [4_000, 0, 0, 0, 0, 4_000, 0, 4_000, 0]);
  await delivered(h, f, projectId, [{ itemId: planned, quantity: 1 }]);
  expectSame(wrong, 'a quarter of the project delivered', await added(), [0, 0, 0, 0, 0, 0, 1_000, -1_000, 0]);
  await delivered(h, f, projectId, [{ itemId: planned, quantity: 3, unitPrice: 1_200 }], 'dearer parts');
  expectSame(wrong, 'the rest at 1,200 where it cost 1,000', await added(), [0, 0, 0, 0, 0, 0, 3_600, -3_000, -600]);

  const waste = await recorded(h, f, 'waste', material, 2, 0);
  expectSame(wrong, 'waste', await added(), [0, 0, 0, 2_000, 0, 2_000, 0, 0, 2_000]);
  await voidDocument(h, waste);
  expectSame(wrong, 'the waste voided', await added(), [0, 0, 0, -2_000, 0, -2_000, 0, 0, -2_000]);

  await voucher(h, f, [{ accountId: Number(workshop.id), amount: 700 }, { accountId: accounts.expense, amount: 900 }, { accountId: accounts.cash, amount: -1_600 }]);
  expectSame(wrong, '700 of the workshop beside 900 of the office', await added(), [0, 0, 0, 0, 700, 700, 0, 0, 700]);
  // wages of production moved into a project by hand: spent nothing more, and no longer without a product
  await voucher(h, f, [{ accountId: accounts.wip, amount: 400, projectId }, { accountId: Number(workshop.id), amount: -400 }]);
  expectSame(wrong, '400 moved into a project', await added(), [0, 0, 0, 0, 0, 0, 0, 400, -400]);

  const made = await f.item(0, 0);
  const conversion = await h.post('/api/documents/conversions', { date: f.today, consumed: [{ itemId: ring, quantity: 1 }], made: [{ itemId: made, quantity: 5 }], extraCost: '300' });
  if (conversion.status !== 200 && conversion.status !== 201) throw new Error(`setup: the conversion answered ${brief(conversion)}`);
  expectSame(wrong, 'a conversion with 300 beside it', await added(), [0, 0, 0, 0, 0, 0, 300, 0, -300]);
  await recorded(h, f, 'invoice', ring, 1, 9_000);
  expectSame(wrong, 'a sale', await added(), [0, 0, 0, 0, 0, 0, 0, 0, 0]);

  // 10 bought at 100 and used in three ways; then the price was 150
  const bought = await s.item();
  const receipt = await s.post('receipt', [{ itemId: bought, quantity: 10, unit_price: 100 }]);
  await recorded(h, f, 'remittance', bought, 4, 0);
  await recorded(h, f, 'waste', bought, 1, 0);
  await allocate(h, f, projectId, bought, 2);
  expectSame(wrong, '4 used, 1 wasted, 2 in a project', await added(), [600, 0, 0, 100, 0, 700, 0, 200, 500]);
  const line = (await s.sheet(receipt)).lines[0];
  const corrected = await correct(h, s, receipt, [{ documentItemId: line.documentItemId, unitPrice: 150 }]);
  if (corrected.status !== 200 && corrected.status !== 201) throw new Error(`setup: the correction answered ${brief(corrected)}`);
  expectSame(wrong, 'their price corrected by 50', await added(), [300, 0, 0, 50, 0, 350, 0, 100, 250]);

  const report = await read(h, f.today, f.today);
  const statement = await getOk<IncomeStatementReport>(h, `/api/accounting/reports/income-statement?startDate=${f.today}&endDate=${f.today}&includeDrafts=true`);
  const ofProduction = statement.costOfSales.filter(row => row.code !== '6001').reduce((sum, row) => sum + row.amount, 0);
  expectSame(wrong, 'the gap beside the income statement', Math.round(Number(report.totals.gap)), Math.round(ofProduction));
  expectSame(wrong, 'months of one day', report.months.map(month => numbers(month)), [numbers(report.totals)]);
  if (!report.otherAccounts.some(row => row.code === '6003')) wrong.push('the accounts behind the other costs lack 6003');
  const [office] = await h.q('SELECT code FROM accounts WHERE id = $1', [accounts.expense]);
  if (!report.outsideAccounts.some(row => row.code === office.code && Number(row.amount) >= 900)) wrong.push(`the accounts outside lack the 900 of ${office.code}`);
  if (report.outsideAccounts.some(row => row.code.startsWith('60') || row.code === '7008')) wrong.push(`the accounts outside hold one of production: ${JSON.stringify(report.outsideAccounts)}`);
  return 'every step added its own figures, and the gap is the cost of production in the income statement';
}

async function wagesCase(h: Harness, wrong: string[]): Promise<string> {
  // the first two Jalali months of 1405
  const [from, to] = ['2026-03-21', '2026-05-21'];
  const months = async () => {
    const report = await read(h, from, to);
    if (report.months.map(month => month.key).join() !== '1405/01,1405/02') wrong.push(`the months are ${report.months.map(month => month.key).join()}`);
    return report.months.map(row => [row.wages, row.salaries, row.gap, row.unissuedWork].map(Number));
  };
  const minus = (a: number[][], b: number[][]) => a.map((row, i) => row.map((value, j) => value - b[i][j]));
  const start = await months();
  const [worker, task] = [await newWorker('production cost'), await newTask()];
  await addLog(worker, task, '2026-04-05', 5_000);
  await addLog(worker, task, '2026-04-20', 2_000);
  await addLog(worker, task, '2026-05-01', 900);
  await addLog(worker, task, '2026-05-22', 77);
  expectSame(wrong, 'work without a payslip', minus(await months(), start), [[0, 0, 0, 7_000], [0, 0, 0, 900]]);

  const slip = await issueApproved({ personnelId: worker, startDate: '2026-03-21', endDate: '2026-04-20', username: 'inv' });
  if (!slip.payroll) throw new Error(`setup: the payslip was refused: ${JSON.stringify(slip.refusal)}`);
  expectSame(wrong, 'the first month issued', minus(await months(), start), [[7_000, 0, 7_000, 0], [0, 0, 0, 900]]);

  const salaried = await newWorker('production salary', { salaryType: 'monthly_fixed', monthlySalary: 3_100 });
  const fixed = await issueApproved({ personnelId: salaried, startDate: '2026-04-21', endDate: '2026-05-21', username: 'inv' });
  if (!fixed.payroll) throw new Error(`setup: the salary was refused: ${JSON.stringify(fixed.refusal)}`);
  expectSame(wrong, 'a salary in the second month', minus(await months(), start), [[7_000, 0, 7_000, 0], [0, 3_100, 3_100, 900]]);
  return 'the work of two months waits as 7,000 and 900, and the payslips put the wages and the salary in their own months';
}

async function countedCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const accounts = await accountIds(h);
  const [workshop] = await h.q(`SELECT id FROM accounts WHERE code = '6003' AND is_deleted = 0`);
  const cost = Number(workshop.id);
  const [official, preview] = [watch(h, f, false), watch(h, f)];
  await official();
  await preview();
  const waiting = async (drafts: boolean) => {
    const { count, amount, counted } = (await read(h, f.today, f.today, drafts)).drafts;
    return { count, amount: Number(amount), counted: counted === true };
  };
  const before = await waiting(false);

  await voucher(h, f, [{ accountId: cost, amount: 1_000 }, { accountId: accounts.cash, amount: -1_000 }]);
  const none = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  expectSame(wrong, 'a draft, without the box', await official(), none);
  expectSame(wrong, 'a draft, with the box', await preview(), [0, 0, 0, 0, 1_000, 1_000, 0, 0, 1_000]);
  expectSame(wrong, 'the draft named', await waiting(false), { count: before.count + 1, amount: before.amount + 1_000, counted: false });
  expectSame(wrong, 'the draft counted', await waiting(true), { count: before.count + 1, amount: before.amount + 1_000, counted: true });
  // a draft that touches no cost is none of this report's
  await voucher(h, f, [{ accountId: accounts.cash, amount: 50 }, { accountId: accounts.cash, amount: -50 }]);
  expectSame(wrong, 'a draft of the cash alone', (await waiting(false)).count, before.count + 1);

  await voucher(h, f, [{ accountId: cost, amount: 250 }, { accountId: accounts.cash, amount: -250 }], 'approved');
  expectSame(wrong, 'an approved one', await official(), [0, 0, 0, 0, 250, 250, 0, 0, 250]);
  expectSame(wrong, 'an approved one, with the box', await preview(), [0, 0, 0, 0, 250, 250, 0, 0, 250]);

  const foreign = await h.post('/api/accounting/vouchers', {
    date: f.today, status: 'approved', currency: 'USD', description: `foreign ${h.tag}`, controlReason: 'آزمون',
    items: [{ accountId: cost, debit: 2.5, credit: 0, currency: 'USD', exchangeRate: 1_000 }, { accountId: accounts.cash, debit: 0, credit: 2.5, currency: 'USD', exchangeRate: 1_000 }],
  });
  if (foreign.status !== 201) throw new Error(`setup: the foreign voucher answered ${brief(foreign)}`);
  expectSame(wrong, '2.5 dollars at 1,000', await official(), [0, 0, 0, 0, 2_500, 2_500, 0, 0, 2_500]);
  await preview();

  const opening = await h.post('/api/accounting/vouchers', {
    date: f.today, status: 'approved', voucherType: 'opening', description: `opening ${h.tag}`, controlReason: 'آزمون',
    items: [{ accountId: accounts.wip, debit: 5_000, credit: 0 }, { accountId: accounts.cash, debit: 0, credit: 5_000 }],
  });
  if (opening.status !== 201) throw new Error(`setup: the opening voucher answered ${brief(opening)}`);
  expectSame(wrong, 'an opening balance of the projects', await official(), none);

  // the cost of a sale stood on an account of production for a while
  const sold = await f.item(3, 1_000);
  const invoice = await recorded(h, f, 'invoice', sold, 2, 4_000);
  await h.q(`UPDATE journal_voucher_items SET account_id = $1 WHERE account_id = (SELECT id FROM accounts WHERE code = '6001')
    AND voucher_id = (SELECT id FROM journal_vouchers WHERE source_document_id = $2 AND is_deleted = 0)`, [cost, invoice]);
  expectSame(wrong, 'the cost of a sale', await preview(), none);

  const reader = await h.sessionWith(['accounting.reports']);
  const other = await h.sessionWith(['reports.view', 'reports.sales', 'reports.project_profit', 'reports.inventory_value', 'projects.view', 'accounting.view']);
  const status = async (query: string, session = h.admin) => (await h.get(`${URL}${query}`, session)).status;
  expectSame(wrong, 'access', [await status('', reader), await status('', other)], [200, 403]);
  expectSame(wrong, 'refused', [
    await status('?from=2026-05-01&to=2026-04-01'), await status('?from=1900-01-01&to=2026-04-01'), await status('?from=x'), await status('?includeDrafts=1'), await status('?month=1'),
  ], [422, 422, 400, 400, 400]);
  return 'a draft of 1,000 is named and counted only on request; an opening balance and the cost of a sale add nothing';
}
