import { sql } from 'drizzle-orm';
import { addMonths, monthFirstDay, monthLastDay, monthOfDay, type DepreciationOverview, type FixedAssetDetail, type FixedAssetList, type FixedAssetOpenVoucher, type FixedAssetSetup } from '../../lib/accounting/fixedAssets.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { makeAutomaticDepreciation } from '../../services/accounting/fixedAssets/depreciation.js';
import type { TestCaseResult } from '../types.js';
import { type ShouldRun, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith } from './fiscalClosingTests.js';
import { fundedBank } from './historyImportPurchaseRefsV11Tests.js';
import { expectIs, num, one, rows, voucherOf } from './salesCorrectionTestKit.js';

/**
 * v12 evaluation: fixed assets and their depreciation, through the real routes on PostgreSQL, each case in its own schema.
 * Months are counted from the present one, so the cases read the same whenever they run. The amounts are those of the
 * design: a kiln of 1,200 million rials over ten years and a laptop of 720 million over three.
 * Red before this change: none of it existed, and a payment for a fixed asset was voided whatever stood on it.
 */
const ASSETS = '/api/accounting/fixed-assets';
const GROUPS = '/api/accounting/fixed-asset-groups';
const RUNS = `${ASSETS}/depreciation`;
const KILN = 1_200_000_000;
const LAPTOP = 720_000_000;
const KILN_NAME = 'کورهٔ آزمون';
const LAPTOP_NAME = 'لپ‌تاپ آزمون';
const MACHINES = 'ماشین‌آلات و تجهیزات';
const COMPUTERS = 'رایانه و تجهیزات دیجیتال';
const REASON = 'آزمون';

type Res = { status: number; body: { code?: string; message?: string; data?: unknown } };
const brief = (res: Res) => `${res.status} ${JSON.stringify(res.body).slice(0, 260)}`;

async function setup() {
  const admin = await sandboxAdminClient();
  const problems: string[] = [];
  const expect = (label: string, got: unknown, want: unknown) => expectIs(problems, label, got, want);
  const ok = <T>(label: string, res: Res): T => {
    if (res.status !== 200 && res.status !== 201) throw new Error(`${label} answered ${brief(res)}`);
    return res.body.data as T;
  };
  const refused = (label: string, res: Res, status: number, code: string) => expect(label, [res.status, res.body.code], [status, code]);
  const get = async <T>(url: string) => ok<T>(`GET ${url}`, await admin.get(url));
  const today = await businessTodayIsoDate();
  const thisMonth = monthOfDay(today);
  /** the month `back` months before the present one */
  const ago = (back: number) => addMonths(thisMonth, -back);
  const accountId = async (code: string) => num((await one(sql`SELECT id FROM accounts WHERE code = ${code} AND is_deleted = 0`)).id);
  /** debit less credit of an account over the live vouchers */
  const balance = async (code: string) => num((await one(sql`SELECT COALESCE(SUM(i.debit - i.credit), 0)::text AS n FROM journal_voucher_items i
    JOIN journal_vouchers v ON v.id = i.voucher_id JOIN accounts a ON a.id = i.account_id
   WHERE a.code = ${code} AND i.is_deleted = 0 AND v.is_deleted = 0`)).n);
  const voucher = async (date: string, debit: string, credit: string, amount: number, status = 'draft') => {
    const line = { debit: 0, credit: 0, description: 'test' };
    const res = await admin.post('/api/accounting/vouchers', {
      date, description: 'test', status, items: [{ ...line, accountId: await accountId(debit), debit: amount }, { ...line, accountId: await accountId(credit), credit: amount }],
    });
    if (res.status !== 201 && res.status !== 200) throw new Error(`a voucher answered ${brief(res)}`);
    return num((res.body.data ?? res.body).id);
  };
  const { groups } = await get<FixedAssetSetup>(`${ASSETS}/setup`);
  const groupId = (name: string) => groups.find(g => g.name === name)?.id ?? 0;
  const register = (body: Record<string, unknown>) => admin.post(ASSETS, body);
  /** an asset bought `back` months ago with a voucher of its own */
  const buy = async (kind: 'kiln' | 'laptop', back: number, credit = '7010') => {
    const kiln = kind === 'kiln';
    const voucherId = await voucher(monthFirstDay(ago(back)), kiln ? '2001' : '2003', credit, kiln ? KILN : LAPTOP);
    const body = {
      name: kiln ? KILN_NAME : LAPTOP_NAME, groupId: groupId(kiln ? MACHINES : COMPUTERS), purchaseDate: monthFirstDay(ago(back)), usefulLifeMonths: kiln ? 120 : 36,
      vouchers: [{ voucherId, amount: kiln ? KILN : LAPTOP }],
    };
    return { ...ok<{ id: number }>('the registration', await register(body)), voucherId, body };
  };
  const detail = (id: number) => get<FixedAssetDetail>(`${ASSETS}/${id}`);
  const overview = () => get<DepreciationOverview>(RUNS);
  const press = async () => ok<{ vouchers: Array<{ month: string; voucherNumber: number }> }>('the button', await admin.post(RUNS, {})).vouchers.map(v => v.month);
  const post = async (path: string, body: Record<string, unknown>, id: number) => admin.post(`${ASSETS}/${id}/${path}`, { version: (await detail(id)).version, ...body });
  return { admin, problems, expect, ok, refused, get, today, thisMonth, ago, accountId, balance, voucher, groups, groupId, register, buy, detail, overview, press, post };
}
type World = Awaited<ReturnType<typeof setup>>;

export async function runFixedAssetsV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const scenario = async (id: string, name: string, done: string, body: (w: World) => Promise<void>) => {
    if (!shouldRun(id, 'v12', 'accounting', 'fixed_assets')) return;
    await runCase(results, id, name, () => inFiscalSandbox(async () => {
      const w = await setup();
      await body(w);
      if (w.problems.length > 0) throw new Error(w.problems.join(' | '));
      return done;
    }));
  };

  await scenario('reg_fixed_assets_months_v12', 'v12: an asset takes its cost from the voucher of its purchase and nothing is posted again; one press makes a draft voucher for each finished month from the month after the purchase, the second finds nothing, and the registration and the payment stay while depreciation stands on them', 'the kiln loses 10 million rials a month and the laptop 20, and each goes back in its order', async w => {
    const kiln = await w.buy('kiln', 6);
    await w.buy('laptop', 9);
    w.expect('the asset accounts, once each', [await w.balance('2001'), await w.balance('2003')], [KILN, LAPTOP]);
    w.refused('the same payment for another asset', await w.register({ ...kiln.body, name: 'second' }), 422, 'FIXED_ASSET_VOUCHER_EXCEEDED');
    const small = await w.voucher(w.today, '2001', '7010', 399_999_999);
    w.refused('an asset below the least cost', await w.register({ ...kiln.body, purchaseDate: w.today, vouchers: [{ voucherId: small, amount: 399_999_999 }] }), 422, 'FIXED_ASSET_BELOW_MIN_COST');
    w.refused('the draft of the payment deleted', await w.admin.del(`/api/accounting/vouchers/${kiln.voucherId}`), 409, 'VOUCHER_HAS_FIXED_ASSET');
    w.expect('what is still free on the accounts', (await w.get<FixedAssetOpenVoucher[]>(`${ASSETS}/vouchers?kind=purchase`)).map(v => [v.voucherId, v.remaining]), [[small, 399_999_999]]);

    const due = await w.overview();
    w.expect('the months due', due.pending.map(p => [p.month, p.amount, p.assetCount]), [8, 7, 6, 5, 4, 3, 2, 1].map(back => [w.ago(back), back <= 5 ? 30_000_000 : 20_000_000, back <= 5 ? 2 : 1]));
    w.expect('the months made', await w.press(), [8, 7, 6, 5, 4, 3, 2, 1].map(w.ago));
    w.refused('a second press', await w.admin.post(RUNS, {}), 409, 'DEPRECIATION_NOTHING_DUE');
    w.expect('the timer after the button', await makeAutomaticDepreciation(), null);
    const [last] = (await w.overview()).runs;
    w.expect('the voucher of the last month', [last.month, last.voucherStatus, await voucherOf(last.voucherId ?? 0)], [w.ago(1), 'draft', { 2101: -10_000_000, 2102: -20_000_000, 7015: 30_000_000 }]);
    w.expect('its day', (await one(sql`SELECT date FROM journal_vouchers WHERE id = ${last.voucherId}`)).date, monthLastDay(w.ago(1)));
    w.expect('the ledger', [await w.balance('7015'), await w.balance('2101'), await w.balance('2102')], [210_000_000, -50_000_000, -160_000_000]);
    const list = await w.get<FixedAssetList>(`${ASSETS}?status=active`);
    w.expect('the list', list.rows.map(r => [r.name, r.accumulated, r.bookValue, r.monthlyAmount]), [[KILN_NAME, 50_000_000, 1_150_000_000, 10_000_000], [LAPTOP_NAME, 160_000_000, 560_000_000, 20_000_000]]);
    w.expect('the sums of the list', list.totals, { cost: KILN + LAPTOP, accumulated: 210_000_000, bookValue: 1_710_000_000 });
    w.expect('a search', (await w.get<FixedAssetList>(`${ASSETS}?search=${encodeURIComponent(LAPTOP_NAME)}&limit=1`)).total, 1);

    w.refused('the voucher of a month from the voucher page', await w.admin.del(`/api/accounting/vouchers/${last.voucherId}`), 409, 'VOUCHER_HAS_SOURCE');
    w.refused('the registration taken back', await w.post('unregister', { reason: REASON }, kiln.id), 409, 'FIXED_ASSET_HAS_DEPRECIATION');
    const approve = await w.admin.post('/api/accounting/vouchers/batch-approve', { ids: [last.voucherId] });
    if (approve.status !== 200) throw new Error(`the approval answered ${brief(approve)}`);
    const first = (await w.overview()).runs.find(r => r.month === w.ago(5));
    w.ok('the months from the first of the kiln voided', await w.admin.post(`${RUNS}/${first?.id}/void`, { reason: REASON, includeLater: true }));
    w.refused('voided twice', await w.admin.post(`${RUNS}/${first?.id}/void`, { reason: REASON }), 409, 'DEPRECIATION_ALREADY_VOIDED');
    w.expect('the ledger after the void, the approved one reversed', [await w.balance('7015'), await w.balance('2101')], [60_000_000, 0]);
    w.expect('the timer leaves a month that was taken back', await makeAutomaticDepreciation(), null);
    w.ok('the registration taken back', await w.post('unregister', { reason: REASON }, kiln.id));
    w.expect('the voucher is deleted now', (await w.admin.del(`/api/accounting/vouchers/${kiln.voucherId}`)).status, 200);
    w.expect('the laptop goes on alone', [await w.press(), await w.balance('7015')], [[5, 4, 3, 2, 1].map(w.ago), 160_000_000]);
  });

  await scenario('reg_fixed_assets_treasury_v12', 'v12: an asset bought with a treasury payment takes it, two assets may share one payment, and the payment is not voided until both let it go; two requests at once never take the same money', 'the payment is taken once', async w => {
    const group = w.ok<{ id: number }>('a group of cheaper things', await w.admin.post(GROUPS, { name: 'گروه آزمون', assetAccountId: await w.accountId('2002'), accumulatedAccountId: await w.accountId('2103'), usefulLifeMonths: 24, minCost: 0 }));
    w.refused('a group on an expense account', await w.admin.post(GROUPS, { name: 'x', assetAccountId: await w.accountId('7015'), accumulatedAccountId: await w.accountId('2103'), usefulLifeMonths: 24, minCost: 0 }), 422, 'FIXED_ASSET_GROUP_INVALID');
    const day = monthFirstDay(w.ago(2));
    const bank = await fundedBank();
    const paid = await w.admin.post('/api/accounting/treasury', {
      type: 'payment', method: 'bank_transfer', date: day, amount: 4_800_000, currency: 'IRR', bankAccountId: bank, partyType: 'other', partyName: 'shop', contraAccountId: await w.accountId('2002'), description: 'test',
    });
    if (paid.status !== 201 && paid.status !== 200) throw new Error(`the payment answered ${brief(paid)}`);
    const transaction = num((paid.body.data ?? paid.body).id);
    const [open] = await w.get<FixedAssetOpenVoucher[]>(`${ASSETS}/vouchers?groupId=${group.id}`);
    w.expect('the payment is offered', open.amount, 4_800_000);
    const body = { name: 'قالب آزمون', groupId: group.id, purchaseDate: day, usefulLifeMonths: 24, vouchers: [{ voucherId: open.voucherId, amount: 2_400_000 }] };
    const at = await Promise.all(['a', 'b', 'c'].map(name => w.register({ ...body, name })));
    w.expect('three at once on money for two', at.map(r => r.status).sort(), [201, 201, 422]);
    const ids = at.filter(r => r.status === 201).map(r => num(r.body.data.id));
    const voidIt = () => w.admin.post(`/api/accounting/treasury/${transaction}/void`, { reason: REASON });
    w.refused('the payment voided', await voidIt(), 409, 'VOUCHER_HAS_FIXED_ASSET');
    w.expect('two presses at once', (await Promise.all([w.admin.post(RUNS, {}), w.admin.post(RUNS, {})])).map(r => r.status).sort(), [201, 409]);
    w.expect('one month of both', [await w.balance('7015'), await w.balance('2103')], [200_000, -200_000]);
    const [run] = (await w.overview()).runs;
    w.ok('the month voided', await w.admin.post(`${RUNS}/${run.id}/void`, { reason: REASON }));
    for (const id of ids) w.ok('the registration taken back', await w.post('unregister', { reason: REASON }, id));
    w.expect('the payment voided after that', (await voidIt()).status, 200);
    w.expect('the books are empty again', [await w.balance('2002'), await w.balance('7015'), await w.balance('2103')], [0, 0, 0]);

    // a cheque on the asset account that comes back posts a voucher of its own, so it is held too
    const cheque = await w.admin.post('/api/accounting/cheques', {
      type: 'paid', chequeNumber: 'FA-1', bankName: 'bank', issueDate: day, dueDate: w.today, amount: 4_800_000, partyType: 'other', partyName: 'shop', contraAccountId: await w.accountId('2002'), bankAccountId: bank,
    });
    if (cheque.status !== 201 && cheque.status !== 200) throw new Error(`the cheque answered ${brief(cheque)}`);
    const free = () => w.get<FixedAssetOpenVoucher[]>(`${ASSETS}/vouchers?groupId=${group.id}`);
    const [byCheque] = await free();
    const bought = w.ok<{ id: number }>('bought with the cheque', await w.register({ ...body, vouchers: [{ voucherId: byCheque.voucherId, amount: 4_800_000 }] }));
    const bounce = () => w.admin.put(`/api/accounting/cheques/${num(cheque.body.id)}/status`, { status: 'bounced' });
    w.refused('the cheque bounced', await bounce(), 409, 'VOUCHER_HAS_FIXED_ASSET');
    w.ok('the registration taken back', await w.post('unregister', { reason: REASON }, bought.id));
    w.expect('bounced after that', (await bounce()).status, 200);
    w.expect('nothing of it is left to register', [(await free()).length, await w.balance('2002')], [0, 0]);
  });

  await scenario('reg_fixed_assets_old_and_locked_v12', 'v12: an asset older than the books enters with an opening draft voucher and the depreciation of the years before; a locked month goes into the voucher of the first open month after it; another useful life changes only the months to come; the timer makes the month just ended once', 'the old asset and the locked months agree with the ledger', async w => {
    const old = { name: KILN_NAME, groupId: w.groupId(MACHINES), purchaseDate: '2023-04-05', usefulLifeMonths: 120, opening: { cost: KILN, accumulated: 230_000_000 } };
    w.refused('more than its cost', await w.register({ ...old, opening: { cost: KILN, accumulated: KILN + 1 } }), 422, 'FIXED_ASSET_OPENING_INVALID');
    w.refused('a new purchase entered as an old one', await w.register({ ...old, purchaseDate: w.today }), 422, 'FIXED_ASSET_NOT_OLD');
    w.refused('an old purchase with no opening figure', await w.register({ ...old, opening: undefined }), 422, 'FIXED_ASSET_IS_OLD');
    const { id } = w.ok<{ id: number }>('the old asset', await w.register(old));
    const asset = await w.detail(id);
    w.expect('its opening voucher', [asset.firstMonth, asset.vouchers[0].kind, asset.vouchers[0].date, await voucherOf(asset.vouchers[0].voucherId)], ['1405/01', 'opening', '2026-03-21', { 2001: KILN, 2101: -230_000_000, 4001: -970_000_000 }]);
    // bought in Farvardin 1402: 970 million over the 85 months left of 120
    const first = (await w.overview()).pending[0];
    w.expect('the first month', [first.month, first.amount], ['1405/01', Math.floor(970_000_000 / 85)]);

    await w.press();
    const later = (await w.overview()).runs.find(r => r.month === w.ago(3));
    w.ok('three months voided', await w.admin.post(`${RUNS}/${later?.id}/void`, { reason: REASON, includeLater: true }));
    await rows(sql`UPDATE journal_vouchers SET status = 'approved' WHERE is_deleted = 0`);
    const lock = await w.admin.put('/api/accounting/lock', { lockDate: monthLastDay(w.ago(2)), version: 1 });
    if (lock.status !== 200) throw new Error(`the lock answered ${brief(lock)}`);
    w.expect('the locked months wait in the open one', (await w.overview()).pending.map(p => [p.month, p.otherMonths]), [[w.ago(1), [w.ago(3), w.ago(2)]]]);
    w.expect('the timer makes only the month just ended, and only of assets registered before it ended', await makeAutomaticDepreciation(), null);
    await rows(sql`UPDATE fixed_assets SET registered_on = '2026-03-21'`);
    await rows(sql`DELETE FROM fixed_asset_depreciations WHERE is_deleted = 1`);
    await rows(sql`DELETE FROM fixed_asset_depreciation_runs WHERE status = 'voided'`);
    const made = await Promise.all([makeAutomaticDepreciation(), makeAutomaticDepreciation()]);
    w.expect('two timers at once make one voucher', made.filter(Boolean).map(m => m?.month), [w.ago(1)]);
    w.expect('the older months are left to the button', [await w.press(), (await w.overview()).pending.length], [[w.ago(1)], 0]);
    w.expect('the ledger and the register agree', [-(await w.balance('2101')), await w.balance('7015')], [(await w.detail(id)).accumulated, (await w.detail(id)).accumulated - 230_000_000]);

    const before = await w.detail(id);
    w.refused('a life that is over already', await w.admin.put(`${ASSETS}/${id}`, { name: KILN_NAME, usefulLifeMonths: 20, version: before.version }), 422, 'FIXED_ASSET_LIFE_TOO_SHORT');
    w.ok('a longer life', await w.admin.put(`${ASSETS}/${id}`, { name: KILN_NAME, usefulLifeMonths: 240, version: before.version }));
    const after = await w.detail(id);
    w.expect('what is posted stays, what comes is less', [after.accumulated, after.monthlyAmount < before.monthlyAmount / 2], [before.accumulated, true]);
  });

  await scenario('reg_fixed_assets_disposal_v12', 'v12: a sale takes its money from the receipt that holds it and posts only the profit or loss; something thrown away loses what it was still worth; months missing or made for a later time are refused; taking the disposal back opens all of it again', 'the accounts of a disposed asset are empty', async w => {
    const kiln = await w.buy('kiln', 6);
    const laptop = await w.buy('laptop', 9);
    const soldOn = monthFirstDay(w.ago(0));
    // the money of the sale comes in through the treasury, on the same account its payment went out of
    const contra = await w.admin.get('/api/accounting/treasury/contra-accounts');
    w.expect('the treasury offers the asset account', (contra.body.data as Array<{ code: string }>).some(a => a.code === '2001'), true);
    const sold = await w.admin.post('/api/accounting/treasury', {
      type: 'receipt', method: 'bank_transfer', date: soldOn, amount: 1_170_000_000, currency: 'IRR', bankAccountId: await fundedBank(), partyType: 'other', partyName: 'buyer', contraAccountId: await w.accountId('2001'), description: 'test',
    });
    if (sold.status !== 201 && sold.status !== 200) throw new Error(`the receipt answered ${brief(sold)}`);
    const transaction = num((sold.body.data ?? sold.body).id);
    const receipt = num((await one(sql`SELECT voucher_id FROM treasury_transactions WHERE id = ${transaction}`)).voucher_id);
    const voidReceipt = () => w.admin.post(`/api/accounting/treasury/${transaction}/void`, { reason: REASON });
    const sale = { kind: 'sale', date: soldOn, reason: REASON, vouchers: [{ voucherId: receipt, amount: 1_170_000_000 }] };
    w.refused('months still missing', await w.post('dispose', sale, kiln.id), 409, 'FIXED_ASSET_DEPRECIATION_MISSING');
    await w.press();
    w.refused('a day before months already posted', await w.post('dispose', { ...sale, date: monthFirstDay(w.ago(3)) }, kiln.id), 409, 'FIXED_ASSET_DEPRECIATED_LATER');
    w.refused('a sale with no receipt', await w.post('dispose', { ...sale, vouchers: [] }, kiln.id), 422, 'FIXED_ASSET_VOUCHER_REQUIRED');
    w.expect('the profit', w.ok<{ result: number }>('the sale', await w.post('dispose', sale, kiln.id)).result, 20_000_000);
    w.expect('its accounts', [await w.balance('2001'), await w.balance('2101'), await w.balance('5205')], [0, 0, -20_000_000]);
    w.refused('the receipt of the sale voided', await voidReceipt(), 409, 'VOUCHER_HAS_FIXED_ASSET');
    w.expect('the loss', w.ok<{ result: number }>('thrown away', await w.post('dispose', { kind: 'retired', reason: REASON }, laptop.id)).result, -560_000_000);
    w.expect('its accounts', [await w.balance('2003'), await w.balance('2102'), await w.balance('7016')], [0, 0, 560_000_000]);
    w.expect('nothing is active', (await w.get<FixedAssetList>(`${ASSETS}?status=active`)).total, 0);
    const [last] = (await w.overview()).runs;
    w.refused('a month of a disposed asset voided', await w.admin.post(`${RUNS}/${last.id}/void`, { reason: REASON }), 409, 'DEPRECIATION_HAS_DISPOSED_ASSET');
    w.ok('the sale taken back', await w.post('undo-disposal', { reason: REASON }, kiln.id));
    w.expect('as before the sale', [await w.balance('2001'), await w.balance('2101'), await w.balance('5205'), (await w.detail(kiln.id)).status], [KILN - 1_170_000_000, -50_000_000, 0, 'active']);
    w.expect('the receipt is free again', (await voidReceipt()).status, 200);
    const outsider = await sandboxClientWith(['accounting.view', 'accounting.vouchers', 'accounting.treasury']);
    w.expect('without the permission', [(await outsider.get(ASSETS)).status, (await outsider.post(RUNS, {})).status], [403, 403]);
  });

  return results;
}
