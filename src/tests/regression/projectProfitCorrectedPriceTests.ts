import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { brief, fixture } from './documentEntryTests.js';
import { allocate, delivered, project } from './productionRealCostTests.js';
import { accountIds, expectSame, pair, profitOf, recorded, voucher } from './projectProfitReportTests.js';
import { accountCodes, correct, setup } from './purchaseCorrectionV12Tests.js';
import { runReservationCases } from './stockReservationTests.js';

/** v12: the cost of a project after the purchase price of its materials was corrected: once, whatever account took the difference */
export async function runProjectProfitCorrectedPriceTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_project_profit_corrected_price_v12',
      'v12: a purchase price corrected after its goods went to projects changes their materials, waste and sold goods once, whether the project is open or closed, and goods that came back leave nothing behind',
      ['reports', 'projects', 'purchase_correction', 'package11', 'v12'], correctedCase],
    ['reg_project_profit_corrected_price_shares_v12',
      'v12: two equal products share the cost of their project equally when a purchase price was corrected between their deliveries, up or down, and a correction that is put right leaves no difference for a later expense to clear',
      ['reports', 'projects', 'purchase_correction', 'package11', 'v12'], sharesCase],
  ]);
}

async function correctedCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const s = await setup(h);
  const codes = await accountCodes();
  const { cash } = await accountIds(h);
  const [{ id: variance }] = await h.q('SELECT id FROM accounts WHERE code = $1 AND is_deleted = 0', [codes.variance]);
  const [material, ring] = [await f.item(0, 0), await f.item(0, 0)];
  const receipt = await recorded(h, f, 'receipt', material, 40, 10_000);
  const price = async (unitPrice: number) => {
    const res = await correct(h, s, receipt, [{ documentItemId: (await s.sheet(receipt)).lines[0].documentItemId, unitPrice }]);
    if (res.status >= 300) throw new Error(`setup: the correction to ${unitPrice} answered ${brief(res)}`);
  };
  const close = (id: number, status: string) => h.q('UPDATE production_projects SET status = $2 WHERE id = $1', [id, status]);
  const newProject = (rings = 10) => project(h, f, [[ring, rings]]);

  const open = await newProject();
  await allocate(h, f, open, material, 3);
  await recorded(h, f, 'remittance', material, 2, 0, { projectId: open });
  await recorded(h, f, 'waste', material, 1, 0, { projectId: open });
  // its difference goes to the production variance, as its work in progress is closed
  const done = await newProject();
  await allocate(h, f, done, material, 4);
  await delivered(h, f, done, [{ itemId: ring, quantity: 10 }]);
  await recorded(h, f, 'invoice', ring, 5, 10_000, { projectId: done });
  await recorded(h, f, 'invoice', material, 1, 20_000, { projectId: done });
  await close(done, 'completed');
  // its one ring is all that was planned, so the delivery left nothing in progress
  const emptied = await newProject(1);
  await allocate(h, f, emptied, material, 1);
  await delivered(h, f, emptied, [{ itemId: ring, quantity: 1 }]);
  const [freed, undone] = [await newProject(), await newProject()];
  const allocation = await allocate(h, f, freed, material, 2);
  const remittance = await recorded(h, f, 'remittance', material, 1, 0, { projectId: undone });
  await close(undone, 'cancelled');

  const onVariance = async (id: number) => Number((await h.q(`SELECT COALESCE(SUM(i.debit - i.credit), 0)::float8 AS n FROM journal_voucher_items i
    JOIN journal_vouchers v ON v.id = i.voucher_id WHERE i.account_id = $1 AND i.detailed_type = 'project' AND i.detailed_id = $2 AND i.is_deleted = 0 AND v.is_deleted = 0`, [variance, id]))[0].n);
  const costs = async (id: number) => {
    const { cost } = await profitOf(h, id);
    return [cost.materials, cost.waste, cost.expenses, cost.workInProgress, cost.withoutWages].map(Number);
  };
  const every = async (what: string, unitPrice: number) => {
    expectSame(wrong, `an open project ${what}`, await costs(open), [5 * unitPrice, unitPrice, 0, 0, 6 * unitPrice]);
    expectSame(wrong, `a completed project ${what}`, await costs(done), [4 * unitPrice, 0, 0, 0, 4 * unitPrice]);
    expectSame(wrong, `a project without work in progress ${what}`, await costs(emptied), [unitPrice, 0, 0, 0, unitPrice]);
    // five of ten rings and one piece of the material itself
    const row = await profitOf(h, done);
    expectSame(wrong, `the profit ${what}`, [pair(row.soldCost), pair(row.profit)], [[3 * unitPrice, 3 * unitPrice], [70_000 - 3 * unitPrice, 70_000 - 3 * unitPrice]]);
  };
  await every('before the correction', 10_000);
  await price(12_000);
  await every('after the price went up', 12_000);

  expectSame(wrong, 'the difference of the completed project on the variance account', await onVariance(done), 8_000);
  await voucher(h, f, [{ accountId: Number(variance), amount: -8_000, projectId: done }, { accountId: cash, amount: 8_000 }]);
  await every('after that difference was cleared by hand', 12_000);
  expectSame(wrong, 'what was cleared is named', Number((await profitOf(h, done)).notes.clearedDifference), 8_000);

  const release = await h.post(`/api/inventory/allocations/${allocation}/release`, { reason: 'آزمون' });
  const undo = await h.del(`/api/documents/${remittance}`);
  if (release.status !== 200 || undo.status !== 200) throw new Error(`setup: the release answered ${brief(release)}, the void ${brief(undo)}`);
  expectSame(wrong, 'goods released or taken back after the correction', [await costs(freed), await costs(undone)], [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]);

  await price(4_000);
  await every('after the price went down', 4_000);
  expectSame(wrong, 'both differences of the project without work in progress on the variance account', await onVariance(emptied), -6_000);
  return 'materials of 10,000 corrected to 12,000 and to 4,000 a unit count once in the cost and the profit of open, completed and emptied projects';
}

async function sharesCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const s = await setup(h);
  const codes = await accountCodes();
  const { cash } = await accountIds(h);
  const [{ id: variance }] = await h.q('SELECT id FROM accounts WHERE code = $1 AND is_deleted = 0', [codes.variance]);
  const bought = async (unitPrice: number) => {
    const material = await f.item(0, 0);
    const receipt = await recorded(h, f, 'receipt', material, 10, unitPrice);
    const price = async (corrected: number) => {
      const res = await correct(h, s, receipt, [{ documentItemId: (await s.sheet(receipt)).lines[0].documentItemId, unitPrice: corrected }]);
      if (res.status >= 300) throw new Error(`setup: the correction to ${corrected} answered ${brief(res)}`);
    };
    return { material, price };
  };
  type Later = (projectId: number, ring: number, ringReceipt: number) => Promise<void>;
  /** ten of each of two products from ten of the material, its price corrected after the first was delivered */
  const twoProducts = async (typed: number, right: number, first: number, second: number, { firstReason, secondReason, later }: { firstReason?: string; secondReason?: string; later?: Later } = {}) => {
    const { material, price } = await bought(typed);
    const [ring, pearl] = [await f.item(0, 0), await f.item(0, 0)];
    const id = await project(h, f, [[ring, 10], [pearl, 10]]);
    await allocate(h, f, id, material, 10);
    const ringReceipt = await delivered(h, f, id, [{ itemId: ring, quantity: 10, unitPrice: first }], firstReason);
    await price(right);
    await delivered(h, f, id, [{ itemId: pearl, quantity: 10, unitPrice: second }], secondReason);
    await later?.(id, ring, ringReceipt);
    await recorded(h, f, 'invoice', ring, 10, right, { projectId: id });
    const row = await profitOf(h, id);
    return [Number(row.cost.withoutWages), row.products.map(product => pair(product.unitCost)?.[0]), pair(row.profit)?.[0]];
  };
  const reason = 'آزمون';
  const equalShares = [1_000_000, [50_000, 50_000], 500_000];
  const tooHigh = await twoProducts(100_000, 10_000, 50_000, 5_000, { secondReason: reason });
  expectSame(wrong, 'a price typed ten times too high', tooHigh, [100_000, [5_000, 5_000], 50_000]);
  expectSame(wrong, 'a price typed ten times too low', await twoProducts(10_000, 100_000, 5_000, 50_000), equalShares);
  const atRealCost = await twoProducts(10_000, 100_000, 50_000, 50_000, { firstReason: reason, secondReason: reason });
  expectSame(wrong, 'a price typed too low while the products were typed at their real cost', atRealCost, equalShares);
  const again = await twoProducts(10_000, 100_000, 5_000, 50_000, { later: async (id, ring, ringReceipt) => {
    const undo = await h.del(`/api/documents/${ringReceipt}`);
    if (undo.status !== 200) throw new Error(`setup: the void of the first delivery answered ${brief(undo)}`);
    await delivered(h, f, id, [{ itemId: ring, quantity: 10 }]);
  } });
  expectSame(wrong, 'the first delivery voided and recorded again', again, equalShares);
  const extra = await twoProducts(10_000, 100_000, 5_000, 50_000, { later: async (id, ring) => {
    const other = await bought(50_000);
    await allocate(h, f, id, other.material, 1);
    const res = await h.post(`/api/projects/${id}/add-to-inventory`, { itemsToAdd: [{ itemId: ring, quantity: 1, location: f.wh }], overDeliveryReason: reason });
    if (res.status !== 200) throw new Error(`setup: the extra delivery answered ${brief(res)}`);
  } });
  expectSame(wrong, 'one more ring from other material after the plan was complete', extra, [1_050_000, [50_000, 50_000], 500_000]);
  expectSame(wrong, 'a price typed right from the start', await twoProducts(10_000, 10_000.5, 5_000, 5_000), [100_005, [5_000.25, 5_000.25], 50_002.5]);

  const { material, price } = await bought(10_000);
  const ring = await f.item(0, 0);
  const done = await project(h, f, [[ring, 1]]);
  await allocate(h, f, done, material, 4);
  await delivered(h, f, done, [{ itemId: ring, quantity: 1 }]);
  await price(12_000);
  await price(10_000);
  await voucher(h, f, [{ accountId: Number(variance), amount: 5_000, projectId: done }, { accountId: cash, amount: -5_000 }]);
  const { cost, notes } = await profitOf(h, done);
  expectSame(wrong, 'an expense on the variance account after the price was put right again', [cost.materials, cost.expenses, cost.withoutWages, notes.clearedDifference].map(Number), [40_000, 5_000, 45_000, 0]);
  return 'the products share 100,000 and 1,000,000 equally whichever way the price was corrected between them, and an expense of 5,000 after a correction and its undo stays one';
}
