import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { brief, fixture } from './documentEntryTests.js';
import { correctOpening, openedWith } from './openingCorrectionV12Tests.js';
import { allocate, delivered, project } from './productionRealCostTests.js';
import { accountIds, expectSame, pair, profitOf, recorded, voucher } from './projectProfitReportTests.js';
import { accountCodes, correct, setup } from './purchaseCorrectionV12Tests.js';
import { costSetup } from './purchaseCostV12Tests.js';
import { runReservationCases } from './stockReservationTests.js';

/** v12: the cost of a project after the purchase price of its materials was corrected: once, whatever account took the difference */
export async function runProjectProfitCorrectedPriceTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_project_profit_corrected_price_v12',
      'v12: the price of a purchase or of opening stock corrected, or freight recorded, after the goods went to projects changes their materials, waste and sold goods once, whether the project is open or closed, and goods that came back leave nothing behind',
      ['reports', 'projects', 'purchase_correction', 'package11', 'v12'], correctedCase],
    ['reg_project_profit_corrected_between_receipts_v12',
      'v12: a purchase price corrected between the deliveries of two products is named on the project, whose whole cost is at the new price, and a correction that is put right leaves no difference for a later expense to clear',
      ['reports', 'projects', 'purchase_correction', 'package11', 'v12'], betweenCase],
  ]);
}

const correctedCase = async (h: Harness, wrong: string[]) => `${await costOfProjects(h, wrong, false)}; ${await costOfProjects(h, wrong, true)}`;

async function costOfProjects(h: Harness, wrong: string[], opening: boolean): Promise<string> {
  const f = await fixture(h);
  const s = await setup(h);
  const codes = await accountCodes();
  const { cash } = await accountIds(h);
  const [{ id: variance }] = await h.q('SELECT id FROM accounts WHERE code = $1 AND is_deleted = 0', [codes.variance]);
  const [material, ring] = [await f.item(0, 0), await f.item(0, 0)];
  const receipt = opening ? 0 : await recorded(h, f, 'receipt', material, 40, 10_000);
  if (opening) await openedWith(h, material, 40, 10_000);
  const price = async (unitPrice: number) => {
    const res = opening ? await correctOpening(h, material, unitPrice) : await correct(h, s, receipt, [{ documentItemId: (await s.sheet(receipt)).lines[0].documentItemId, unitPrice }]);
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

  if (opening) return 'the same with a corrected price of opening stock';
  // freight of the receipt is a cost of the same goods: 2,000 for each of the 40
  const { add, cancel, sheet } = await costSetup(h, wrong);
  const freight = await add(receipt, { amount: 80_000 });
  if (freight.status >= 300) throw new Error(`setup: the freight answered ${brief(freight)}`);
  await every('with the freight of its materials', 6_000);
  expectSame(wrong, 'the freight of the project without work in progress on the variance account', await onVariance(emptied), -4_000);
  const back = await cancel(receipt, (await sheet(receipt)).costs[0].id);
  if (back.status >= 300) throw new Error(`setup: taking the freight back answered ${brief(back)}`);
  await every('after the freight was taken back', 4_000);
  return 'materials of 10,000 corrected to 12,000 and to 4,000 a unit, and their freight, count once in the cost and the profit of open, completed and emptied projects';
}

async function betweenCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const s = await setup(h);
  const codes = await accountCodes();
  const { cash } = await accountIds(h);
  const [{ id: variance }] = await h.q('SELECT id FROM accounts WHERE code = $1 AND is_deleted = 0', [codes.variance]);
  const material = await f.item(0, 0);
  const receipt = await recorded(h, f, 'receipt', material, 40, 10_000);
  const price = async (unitPrice: number) => {
    const res = await correct(h, s, receipt, [{ documentItemId: (await s.sheet(receipt)).lines[0].documentItemId, unitPrice }]);
    if (res.status >= 300) throw new Error(`setup: the correction to ${unitPrice} answered ${brief(res)}`);
  };
  /** ten of each of two products from ten of the material; the second delivery completes the plan */
  const twoProducts = async (issue: typeof allocate | null) => {
    const [ring, pearl] = [await f.item(0, 0), await f.item(0, 0)];
    const id = await project(h, f, [[ring, 10], [pearl, 10]]);
    if (issue) await issue(h, f, id, material, 10);
    else await recorded(h, f, 'remittance', material, 10, 0, { projectId: id });
    await delivered(h, f, id, [{ itemId: ring, quantity: 10, unitPrice: 5_000 }]);
    return { id, second: () => delivered(h, f, id, [{ itemId: pearl, quantity: 10, unitPrice: 5_000 }]) };
  };
  const [allocated, remitted, before] = [await twoProducts(allocate), await twoProducts(null), await twoProducts(allocate)];
  await before.second();
  await price(12_000);
  await allocated.second();
  await remitted.second();
  const seen = async (id: number) => { const { cost, notes } = await profitOf(h, id); return [Number(cost.withoutWages), notes.correctedUnevenly]; };
  expectSame(wrong, 'two products with the correction between them, from an allocation and from a remittance, and with it after both',
    [await seen(allocated.id), await seen(remitted.id), await seen(before.id)], [[120_000, true], [120_000, true], [120_000, false]]);

  await price(10_000);
  await voucher(h, f, [{ accountId: Number(variance), amount: 5_000, projectId: before.id }, { accountId: cash, amount: -5_000 }]);
  const { cost, notes } = await profitOf(h, before.id);
  expectSame(wrong, 'an expense on the variance account after the price was put right again', [cost.materials, cost.expenses, cost.withoutWages, notes.clearedDifference].map(Number), [100_000, 5_000, 105_000, 0]);
  return 'a price of 10,000 corrected to 12,000 between two deliveries is named and counts whole, and an expense of 5,000 after the correction is put right stays one';
}
