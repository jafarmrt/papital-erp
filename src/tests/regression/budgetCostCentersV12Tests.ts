import { and, eq, inArray, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { accounts, activityLogs, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { budgetFigures, budgetTotal, type BudgetReport, type BudgetRow } from '../../lib/accounting/budget.js';
import type { CostCenter, CostCenterReport, CostCenterRows, ImportedCostCenter } from '../../lib/accounting/costCenters.js';
import { treasuryImportDescription } from '../../lib/historyImport/treasuryHistoryImport.js';
import { AccountingReportService } from '../../services/accounting/accountingReport.service.js';
import { budgetReport, monthsOfYear } from '../../services/accounting/budget/budget.service.js';
import { costCenterReport } from '../../services/accounting/costCenters/costCenterReport.js';
import { FiscalYearService } from '../../services/accounting/fiscalYear.service.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
import { fundedBank, newWorker } from '../invariants/payrollScenarios.js';
import { TestCaseResult } from '../types.js';
import { accountIdsByCode, amountOf, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith, type ShouldRun } from './fiscalClosingTests.js';
import { brief } from './receiptsOnInvoicesV11Tests.js';

/**
 * v12 (piece 3و): the monthly budget beside the actual figures, and the cost centres. Every expected number is worked out by
 * hand from the vouchers of the case, in a schema of its own on PostgreSQL, through the real services and routes.
 */

const YEAR = 1395;
/** Mehr 1395 = 2016-09-22 to 2016-10-21, Aban from 10-22, Azar from 11-21 */
const MEHR = 7;
const ABAN = 8;
type Row = { accountId: number; debit?: number; credit?: number; currency?: string; exchangeRate?: number; costCenterId?: number | null; description?: string };

const voucher = (date: string, status: 'draft' | 'approved', rows: Row[], description = 'آزمون بودجه') => VoucherService.createJournalVoucher({
  date, voucherType: 'general', status, description, referenceModule: 'manual',
  items: rows.map(row => ({ description: '', ...row, debit: row.debit ?? 0, credit: row.credit ?? 0 })),
});
const rowOf = (report: BudgetReport, accountId: number): BudgetRow | undefined => report.rows.find(row => row.accountId === accountId);
const sidesOf = (report: BudgetReport, kind: 'sales' | 'purchase') => report.rows.find(row => row.kind === kind)!;
const centreRows = async (voucherId: number) => (await orm.select({ id: journalVoucherItems.id, accountId: journalVoucherItems.accountId, costCenterId: journalVoucherItems.costCenterId })
  .from(journalVoucherItems).where(and(eq(journalVoucherItems.voucherId, voucherId), eq(journalVoucherItems.isDeleted, 0))).orderBy(journalVoucherItems.rowOrder, journalVoucherItems.id));
const centreOn = async (voucherId: number, accountId: number) => (await centreRows(voucherId)).filter(row => row.accountId === accountId).map(row => row.costCenterId);
const auditsOf = async (entity: string) => orm.select().from(activityLogs).where(eq(activityLogs.entity, entity)).orderBy(activityLogs.id);

function checker() {
  const problems: string[] = [];
  return {
    problems,
    same: (label: string, got: unknown, wanted: unknown) => {
      if (JSON.stringify(got) !== JSON.stringify(wanted)) problems.push(`${label}: ${JSON.stringify(got)}, expected ${JSON.stringify(wanted)}`);
    },
    refused: (label: string, res: { status: number; body?: { code?: string } }, status: number, code?: string) => {
      if (res.status !== status || (code && res.body?.code !== code)) problems.push(`${label}: ${brief(res as Parameters<typeof brief>[0])}, expected ${status} ${code ?? ''}`);
    },
  };
}

async function budgetActualsCase(): Promise<string> {
  const { problems, same } = checker();
  const acc = await accountIdsByCode('1001', '5001', '6001', '7002', '7008', '7009');
  const [detailed] = await orm.insert(accounts).values({ code: '700901', name: 'تفصیلی آزمون', level: 'detailed', accountType: 'expense', nature: 'debit', parentId: acc['7009'] }).returning({ id: accounts.id });
  const cash = acc['1001'];

  // the last day of Mehr and the first of Aban are two months
  await voucher('2016-10-21', 'approved', [{ accountId: acc['7002'], debit: 100 }, { accountId: cash, credit: 100 }]);
  await voucher('2016-10-22', 'approved', [{ accountId: acc['7002'], debit: 40 }, { accountId: cash, credit: 40 }]);
  // a draft is counted only when asked for
  await voucher('2016-10-05', 'draft', [{ accountId: acc['7002'], debit: 7 }, { accountId: cash, credit: 7 }]);
  // a detailed account belongs to the kind above it
  await voucher('2016-10-06', 'approved', [{ accountId: detailed.id, debit: 30 }, { accountId: cash, credit: 30 }]);
  // a foreign row at its own rate
  await voucher('2016-10-07', 'approved', [{ accountId: acc['7009'], debit: 2, currency: 'USD', exchangeRate: 50 }, { accountId: cash, credit: 2, currency: 'USD', exchangeRate: 50 }]);
  // sales; the cost of the goods sold and the exchange loss are no kind of expense
  await voucher('2016-10-08', 'approved', [{ accountId: cash, debit: 900 }, { accountId: acc['5001'], credit: 900 }]);
  await voucher('2016-10-08', 'approved', [{ accountId: acc['6001'], debit: 500 }, { accountId: cash, credit: 500 }]);
  await voucher('2016-10-08', 'approved', [{ accountId: acc['7008'], debit: 60 }, { accountId: cash, credit: 60 }]);
  // a reversed voucher comes to nothing
  const wrong = await voucher('2016-10-09', 'approved', [{ accountId: acc['7009'], debit: 1000 }, { accountId: cash, credit: 1000 }]);
  await VoucherService.reverseVoucher({ voucherId: wrong.id, reason: 'آزمون برگشت', date: '2016-10-10' });

  const approved = await budgetReport(YEAR, { includeDrafts: false });
  const all = await budgetReport(YEAR, { includeDrafts: true });
  const at = (row: BudgetRow | undefined, month: number) => Number(row?.actual[month - 1]);
  same('rent of Mehr, approved', at(rowOf(approved, acc['7002']), MEHR), 100);
  same('rent of Mehr with drafts', at(rowOf(all, acc['7002']), MEHR), 107);
  same('rent of Aban', at(rowOf(all, acc['7002']), ABAN), 40);
  same('other expenses of Mehr: 30 of the detailed account, 2 dollars at 50, nothing of the reversed voucher', at(rowOf(all, acc['7009']), MEHR), 130);
  same('sales of Mehr', at(sidesOf(all, 'sales'), MEHR), 900);
  same('a row of the cost of goods sold, the exchange loss or a detailed account', [acc['6001'], acc['7008'], detailed.id].map(id => !!rowOf(all, id)), [false, false, false]);
  same('the drafts left out', approved.drafts.count, 1);
  const total = budgetTotal(all.rows, [MEHR]);
  same('the expenses of Mehr', Number(total.actual), 237);
  // the same figures as the income statement of the month, its cost of goods sold and exchange loss aside
  const month = monthsOfYear(YEAR)[MEHR - 1];
  same('the days of Mehr', [month.from, month.to], ['2016-09-22', '2016-10-21']);
  const statement = await AccountingReportService.getIncomeStatement({ startDate: month.from, endDate: month.to, includeDrafts: true } as Parameters<typeof AccountingReportService.getIncomeStatement>[0]);
  same('sales beside the income statement', amountOf(statement.totalRevenue), 900);
  same('net profit = sales less expenses, goods sold and exchange loss', amountOf(statement.netProfit), 900 - 237 - 500 - 60);
  const centres = await costCenterReport(YEAR, { includeDrafts: true });
  same('the cost centres add up to the same expenses', centres.centers.reduce((sum, line) => sum + Number(line.months[MEHR - 1]), 0), 237);

  // closing the year empties its accounts with vouchers of its own, which are no sale and no expense of Esfand
  const drafts = await orm.select({ id: journalVouchers.id }).from(journalVouchers).where(and(eq(journalVouchers.status, 'draft'), eq(journalVouchers.isDeleted, 0)));
  await VoucherService.approveJournalVouchers(drafts.map(draft => draft.id));
  const open = await budgetReport(YEAR, { includeDrafts: true });
  await FiscalYearService.executeFiscalYearClosing({ year: YEAR, createOpeningVoucher: true, username: 'reg' });
  const closed = await budgetReport(YEAR, { includeDrafts: true });
  same('the year after its closing', closed.rows.map(row => row.actual), open.rows.map(row => row.actual));
  same('the cost centres after the closing', (await costCenterReport(YEAR, { includeDrafts: true })).centers.map(line => line.months), centres.centers.map(line => line.months));
  assertNoProblems(problems);
  return 'months, drafts, a detailed account, a foreign row, a reversal, the income statement and the cost centres agree';
}

async function budgetSaveCase(): Promise<string> {
  const { problems, same, refused } = checker();
  const acc = await accountIdsByCode('1001', '6001', '7002', '7009');
  const admin = await sandboxAdminClient();
  const url = '/api/accounting/budget/1406';
  const cell = (accountId: number | null, month: number, amount: string | null, kind = accountId === null ? 'sales' : 'expense') => ({ kind, accountId, month, amount });
  const read = async () => (await admin.get(url)).body as BudgetReport;
  same('a year nobody wrote a budget for', [(await read()).version, (await read()).rows.every(row => row.budget.every(amount => amount === null))], [0, true]);

  const first = await admin.put(url, { version: 0, cells: [cell(null, 1, '900000000'), cell(acc['7002'], 1, '۶۰٬۰۰۰٬۰۰۰'), cell(acc['7002'], 2, '0'), cell(null, 1, '300000000', 'purchase')] });
  same('the first save', [first.status, first.body?.version], [200, 1]);
  const saved = await read();
  same('the saved amounts', [sidesOf(saved, 'sales').budget[0], rowOf(saved, acc['7002'])?.budget.slice(0, 3), sidesOf(saved, 'purchase').budget[0]], ['900000000', ['60000000', '0', null], '300000000']);
  same('the budget of Farvardin in the sum', Number(budgetTotal(saved.rows, [1]).budget), 60_000_000);
  same('a month with no budget is not zero', budgetFigures(rowOf(saved, acc['7002'])!, [3]).budget, null);

  refused('a save over an older reading', await admin.put(url, { version: 0, cells: [cell(acc['7009'], 1, '5')] }), 409, 'OCC_CONFLICT');
  refused('a save that changes nothing', await admin.put(url, { version: 1, cells: [cell(null, 1, '900000000')] }), 422, 'BUDGET_UNCHANGED');
  refused('a budget for the cost of goods sold', await admin.put(url, { version: 1, cells: [cell(acc['6001'], 1, '5')] }), 422, 'BUDGET_ACCOUNT_INVALID');
  refused('a budget for a cash account', await admin.put(url, { version: 1, cells: [cell(acc['1001'], 1, '5')] }), 422, 'BUDGET_ACCOUNT_INVALID');
  refused('one month twice', await admin.put(url, { version: 1, cells: [cell(acc['7009'], 1, '5'), cell(acc['7009'], 1, '6')] }), 422, 'BUDGET_CELL_TWICE');
  for (const [label, bad] of [['a negative amount', '-5'], ['words', 'زیاد'], ['a part of a rial', '5.5'], ['month 13', '5']] as const) {
    refused(label, await admin.put(url, { version: 1, cells: [cell(acc['7009'], label === 'month 13' ? 13 : 1, bad)] }), 400);
  }
  refused('an expense row without an account', await admin.put(url, { version: 1, cells: [{ kind: 'expense', accountId: null, month: 1, amount: '5' }] }), 400);
  same('after the refusals', (await read()).version, 1);

  const cleared = await admin.put(url, { version: 1, cells: [cell(null, 1, null)] });
  same('a cleared amount', [cleared.status, sidesOf(await read(), 'sales').budget[0]], [200, null]);
  // two first saves of another year at once: one is kept whole, the other is told
  const other = '/api/accounting/budget/1407';
  const both = await Promise.all([1, 2].map(n => admin.put(other, { version: 0, cells: [cell(null, n, String(n))] })));
  same('two first saves at once', both.map(res => res.status).sort(), [200, 409]);

  const logs = await auditsOf('بودجه');
  const change = logs[1]?.details as { before?: Record<string, string | null>; after?: Record<string, string | null> } | string | null;
  const detail = typeof change === 'string' ? JSON.parse(change) as { before?: Record<string, string | null>; after?: Record<string, string | null> } : change;
  same('the log of the cleared amount', [logs.length, Object.values(detail?.before ?? {}), Object.values(detail?.after ?? {})], [3, ['900000000'], [null]]);

  const reader = await sandboxClientWith(['reports.budget']);
  same('a reader', (await reader.get(url)).status, 200);
  refused('a reader writing', await reader.put(url, { version: 2, cells: [cell(null, 1, '5')] }), 403);
  refused('a reader opening the past months', await reader.get('/api/accounting/budget/past'), 403);
  const accountant = await sandboxClientWith(['accounting.view', 'accounting.reports', 'accounting.vouchers']);
  refused('a user without «مشاهده بودجه»', await accountant.get(url), 403);
  // the budget stops nothing: a payment over it is recorded as before
  const today = await budgetReport(1405, { includeDrafts: true });
  same('a tiny budget', (await admin.put('/api/accounting/budget/1405', { version: today.version, cells: [cell(acc['7009'], 1, '1')] })).status, 200);
  const paid = await admin.post('/api/accounting/treasury', {
    type: 'payment', method: 'bank_transfer', amount: 20000, bankAccountId: await fundedBank(), partyType: 'other', partyName: 'فروشگاه', contraAccountId: acc['7009'], date: '2026-04-05',
  });
  same('a payment far over the budget', paid.status, 201);
  assertNoProblems(problems);
  return 'saved, refused, cleared, logged and read by the right users; no payment is stopped';
}

async function costCenterFormsCase(): Promise<string> {
  const { problems, same, refused } = checker();
  const acc = await accountIdsByCode('1001', '1006', '3202', '5001', '6001', '7002', '7009');
  const expense = acc['7009'];
  const admin = await sandboxAdminClient();
  const centers = async () => (await admin.get('/api/accounting/cost-centers')).body.centers as CostCenter[];
  same('the centres at the start', (await centers()).map(center => center.name), ['کارگاه', 'دفتر', 'فروش', 'سایت', 'نمایشگاه و رویداد']);
  const [shop, office, , site] = await centers();
  const bank = await fundedBank();
  const voucherOf = async (id: number) => Number(((await orm.execute(sql`SELECT voucher_id AS v FROM treasury_transactions WHERE id = ${id}`)).rows[0] as { v: number }).v);

  // 1. a miscellaneous payment
  const pay = (extra: Record<string, unknown>) => admin.post('/api/accounting/treasury', {
    type: 'payment', method: 'bank_transfer', amount: 20000, bankAccountId: bank, partyType: 'other', partyName: 'فروشگاه', contraAccountId: expense, date: '2026-04-05', ...extra,
  });
  const paid = await pay({ costCenterId: shop.id });
  if (paid.status !== 201) problems.push(`a payment with a cost centre: ${brief(paid)}`);
  else {
    const rows = await centreRows(await voucherOf(paid.body.id));
    same('the centre is on the expense row alone', rows.map(row => [row.accountId === expense, row.costCenterId]), [[true, shop.id], [false, null]]);
  }
  same('a payment without one', await centreOn(await voucherOf((await pay({})).body.id), expense), [null]);
  refused('an unknown centre', await pay({ costCenterId: 999999 }), 422, 'COST_CENTER_INVALID');
  refused('a centre on a liability', await pay({ costCenterId: shop.id, contraAccountId: acc['3202'] }), 422, 'COST_CENTER_NOT_ON_EXPENSE');
  refused('a centre on an advance', await pay({ costCenterId: shop.id, contraAccountId: undefined, partyType: 'personnel', partyId: await newWorker('همکار مرکز'), partyName: 'همکار', purpose: 'advance' }), 422, 'TREASURY_COST_CENTER_NOT_ALLOWED');

  // 2. petty cash, 3. a colleague's own expense, 4. a purchase on credit
  const fund = Number((await admin.post('/api/accounting/bank-accounts', { title: 'تنخواه مرکز', type: 'petty_cash', accountId: acc['1006'] })).body?.id);
  await admin.post('/api/accounting/treasury/transfer', { fromBankAccountId: bank, toBankAccountId: fund, amount: 100000, date: '2026-04-05' });
  const petty = await admin.post(`/api/accounting/treasury/petty-cash/${fund}/expenses`, { date: '2026-04-06', lines: [{ accountId: expense, amount: 3000, costCenterId: office.id }, { accountId: expense, amount: 2000 }] });
  if (petty.status !== 201) problems.push(`a petty cash statement: ${brief(petty)}`);
  else same('the petty cash lines', await centreOn(await voucherOf(petty.body.id), expense), [office.id, null]);
  const own = await admin.post('/api/accounting/treasury/colleague-expenses', { personnelId: await newWorker('همکار خرج'), date: '2026-04-07', lines: [{ accountId: expense, amount: '7000', costCenterId: site.id }] });
  if (own.status !== 201) problems.push(`a colleague's expense: ${brief(own)}`);
  else same("the colleague's line", await centreOn(Number(own.body.voucherId), expense), [site.id]);
  const supplier = (await admin.post('/api/customers', { name: 'تأمین‌کنندهٔ مرکز', partyType: 'supplier', contactChannel: 'other' })).body;
  const credit = await admin.post('/api/accounting/treasury/credit-purchases', { supplierId: supplier.id, accountId: expense, amount: '9000', date: '2026-04-08', reference: 'CC-1', costCenterId: shop.id });
  if (credit.status !== 201) problems.push(`a purchase on credit: ${brief(credit)} (supplier ${JSON.stringify(supplier).slice(0, 120)})`);
  else same('the purchase on credit', await centreOn(Number(credit.body.voucherId ?? credit.body.voucher?.id), expense), [shop.id]);

  // 5. a hand-written voucher: recorded, edited, corrected, reversed
  const items = (centerId: number | null, extra: Partial<Row> = {}) => [{ accountId: acc['7002'], debit: 500, credit: 0, costCenterId: centerId, ...extra }, { accountId: acc['1001'], debit: 0, credit: 500 }];
  const made = await admin.post('/api/accounting/vouchers', { date: '2026-04-09', description: 'اجاره', items: items(shop.id) });
  if (made.status !== 201) problems.push(`a hand-written voucher: ${brief(made)}`);
  const shown = (await admin.get(`/api/accounting/vouchers/${made.body.id}`)).body as { version: number; items: Array<{ costCenterId: number | null; costCenterName: string | null }> };
  same('the voucher shows its centre', [shown.items?.[0]?.costCenterId, shown.items?.[0]?.costCenterName], [shop.id, shop.name]);
  const edited = await admin.put(`/api/accounting/vouchers/${made.body.id}`, { version: shown.version, date: '2026-04-09', description: 'اجاره', items: items(office.id) });
  same('the edited voucher', [edited.status, await centreOn(made.body.id, acc['7002'])], [200, [office.id]]);
  refused('a centre on cash', await admin.post('/api/accounting/vouchers', { date: '2026-04-09', description: 'بد', items: [{ accountId: acc['7002'], debit: 5, credit: 0 }, { accountId: acc['1001'], debit: 0, credit: 5, costCenterId: shop.id }] }), 422, 'COST_CENTER_NOT_ON_EXPENSE');
  refused('a centre on the cost of goods sold', await admin.post('/api/accounting/vouchers', { date: '2026-04-09', description: 'بد', items: [{ accountId: acc['6001'], debit: 5, credit: 0, costCenterId: shop.id }, { accountId: acc['1001'], debit: 0, credit: 5 }] }), 422);
  await VoucherService.approveJournalVouchers([made.body.id]);
  await VoucherService.correctVoucher({
    voucherId: made.body.id, reason: 'مرکز دیگر', date: '2026-04-10', newItems: items(site.id).map(row => ({ description: '', ...row, debit: row.debit ?? 0, credit: row.credit ?? 0 })),
  });
  const after = await orm.select({ id: journalVouchers.id, ref: journalVouchers.referenceNumber }).from(journalVouchers).where(eq(journalVouchers.referenceId, made.body.id));
  const reversal = after.find(row => (row.ref ?? '').startsWith('REV-V'));
  if (!reversal) problems.push(`no reversal of the corrected voucher: ${JSON.stringify(after)}`);
  else same('the reversal carries the centre it takes back', await centreOn(reversal.id, acc['7002']), [office.id]);
  const fresh = (await orm.select({ v: journalVoucherItems.voucherId }).from(journalVoucherItems).where(and(eq(journalVoucherItems.accountId, acc['7002']), eq(journalVoucherItems.costCenterId, site.id))));
  same('the corrected voucher carries the new one', fresh.length, 1);

  // 6. a draft its source writes again keeps the centre the user gave it
  const automatic = await VoucherService.createJournalVoucher({ date: '2026-04-11', voucherType: 'general', status: 'draft', description: 'خودکار', referenceModule: 'payroll', referenceId: 77, items: [{ accountId: acc['7002'], debit: 50, credit: 0, description: '', costCenterId: shop.id }, { accountId: acc['1001'], debit: 0, credit: 50, description: '' }] } as Parameters<typeof VoucherService.createJournalVoucher>[0]);
  await VoucherService.updateJournalVoucher(automatic.id, { description: 'خودکار ۲', items: [{ accountId: acc['7002'], debit: 80, credit: 0, description: '' }, { accountId: acc['1001'], debit: 0, credit: 80, description: '' }] } as Parameters<typeof VoucherService.updateJournalVoucher>[1]);
  same('a draft written again by its source', await centreOn(automatic.id, acc['7002']), [shop.id]);

  // 7. the list: names, putting aside, permissions
  const added = await admin.post('/api/accounting/cost-centers', { name: '  انبار   مرکزی ' });
  same('a new centre', [added.status, added.body?.name, added.body?.isActive], [201, 'انبار مرکزی', true]);
  refused('the same name in other letters', await admin.post('/api/accounting/cost-centers', { name: 'انبار\u200cمركزي' }), 409, 'COST_CENTER_NAME_TAKEN');
  refused('the name of the rows without one', await admin.post('/api/accounting/cost-centers', { name: 'عمومی' }), 409, 'COST_CENTER_NAME_TAKEN');
  refused('no name', await admin.post('/api/accounting/cost-centers', { name: '   ' }), 400);
  const aside = await admin.put(`/api/accounting/cost-centers/${shop.id}`, { name: 'کارگاه تهران', isActive: false, version: shop.version });
  same('a renamed centre put aside', [aside.status, aside.body?.name, aside.body?.isActive], [200, 'کارگاه تهران', false]);
  refused('a change over an older reading', await admin.put(`/api/accounting/cost-centers/${shop.id}`, { name: 'کارگاه', isActive: true, version: shop.version }), 409);
  same('a row keeps a centre put aside when its voucher is edited', (await pay({ costCenterId: shop.id })).status, 201);
  const accountant = await sandboxClientWith(['accounting.vouchers']);
  same('a voucher writer reads the names', (await accountant.get('/api/accounting/cost-centers')).status, 200);
  refused('and does not change them', await accountant.post('/api/accounting/cost-centers', { name: 'تازه' }), 403);
  refused('nor opens the report', await accountant.get('/api/accounting/cost-centers/report/1405'), 403);
  const stranger = await sandboxClientWith(['crm.view']);
  refused('another user', await stranger.get('/api/accounting/cost-centers'), 403);
  assertNoProblems(problems);
  return 'every form, the voucher edit, correction and reversal, and the list of centres';
}

async function costCenterReportCase(): Promise<string> {
  const { problems, same, refused } = checker();
  const acc = await accountIdsByCode('1001', '5001', '7002', '7009');
  const cash = acc['1001'];
  const admin = await sandboxAdminClient();
  const [shop, office] = (await admin.get('/api/accounting/cost-centers')).body.centers as CostCenter[];
  const spend = (date: string, status: 'draft' | 'approved', accountId: number, amount: number, costCenterId: number | null = null, rowText = '', voucherText = 'هزینه') =>
    voucher(date, status, [{ accountId, debit: amount, costCenterId, description: rowText }, { accountId: cash, credit: amount }], voucherText);
  await spend('2016-10-01', 'approved', acc['7002'], 100, shop.id);
  await spend('2016-10-02', 'draft', acc['7009'], 20, shop.id);
  const bare = await spend('2016-10-03', 'approved', acc['7002'], 50);
  const undone = await spend('2016-10-04', 'approved', acc['7009'], 1000);
  await VoucherService.reverseVoucher({ voucherId: undone.id, reason: 'آزمون', date: '2016-10-25' });

  const read = async (query = 'includeDrafts=true') => (await admin.get(`/api/accounting/cost-centers/report/${YEAR}?${query}`)).body as CostCenterReport;
  const months = (report: CostCenterReport, id: number | null) => [MEHR, ABAN].map(month => Number(report.centers.find(line => line.id === id)?.months[month - 1]));
  const first = await read();
  same('the workshop', months(first, shop.id), [120, 0]);
  same('the workshop without drafts', months(await read('includeDrafts=false'), shop.id), [100, 0]);
  same('no centre: 50 and the reversed 1000, taken back in Aban', months(first, null), [1050, -1000]);
  same('«عمومی» is the last line', first.centers.at(-1)?.name, 'عمومی');
  same('the kinds of the workshop', first.centers[0].kinds.map(kind => [kind.code, Number(kind.months[MEHR - 1])]), [['7002', 100], ['7009', 20]]);
  const budget = await budgetReport(YEAR, { includeDrafts: true });
  same('the sum is the one of the budget', first.centers.reduce((sum, line) => sum + Number(line.months[MEHR - 1]), 0), Number(budgetTotal(budget.rows, [MEHR]).actual));

  // the rows behind a figure
  const rowsUrl = (query: string) => `/api/accounting/cost-centers/rows?year=${YEAR}&includeDrafts=true&${query}`;
  const general = (await admin.get(rowsUrl(`month=${MEHR}`))).body as CostCenterRows;
  same('the rows of «عمومی» in Mehr', [general.total, Number(general.amount), general.rows.map(row => Number(row.amount))], [2, 1050, [50, 1000]]);
  const ofKind = (await admin.get(rowsUrl(`centerId=${shop.id}&accountId=${acc['7009']}`))).body as CostCenterRows;
  same('one kind of the workshop', ofKind.rows.map(row => [Number(row.amount), row.voucherStatus]), [[20, 'draft']]);
  const aban = (await admin.get(rowsUrl(`month=${ABAN}`))).body as CostCenterRows;
  same('a reversal row follows', aban.rows.map(row => [Number(row.amount), row.follows]), [[-1000, true]]);

  // moving rows to a centre: approved rows too, and the reversal goes along
  const move = (rowIds: number[], from: number | null, to: number | null) => admin.post('/api/accounting/cost-centers/rows', { rowIds, from, to });
  const undoneRow = general.rows.find(row => Number(row.amount) === 1000)!;
  const bareRow = general.rows.find(row => row.voucherId === bare.id)!;
  same('a move', (await move([undoneRow.id, bareRow.id], null, office.id)).body, { changed: 2 });
  const moved = await read();
  same('the office after it', months(moved, office.id), [1050, -1000]);
  same('«عمومی» after it', months(moved, null), [0, 0]);
  const untouched = (await orm.select().from(journalVouchers).where(eq(journalVouchers.id, bare.id)))[0];
  same('the approved voucher is the same but for the centre', [untouched.status, untouched.version], ['approved', bare.version ?? 1]);
  refused('a move of rows someone moved before', await move([bareRow.id], null, shop.id), 409, 'OCC_CONFLICT');
  refused('a move of a reversal row', await move([aban.rows[0].id], office.id, shop.id), 422, 'COST_CENTER_ROW_FOLLOWS');
  refused('a move to the same centre', await move([bareRow.id], office.id, office.id), 422, 'COST_CENTER_UNCHANGED');
  refused('a move to no known centre', await move([bareRow.id], office.id, 999999), 404);
  const cashRow = (await centreRows(bare.id)).find(row => row.accountId === cash)!;
  refused('a centre on a cash row', await move([cashRow.id], null, shop.id), 422, 'COST_CENTER_NOT_ON_EXPENSE');
  same('a move back to «عمومی»', (await move([bareRow.id], office.id, null)).body, { changed: 1 });
  // at once: one row to two centres, and one name for two centres
  const raced = await Promise.all([shop.id, office.id].map(id => move([bareRow.id], null, id)));
  same('one row moved twice at once', raced.map(res => res.status).sort(), [200, 409]);
  same('and back', (await move([bareRow.id], raced[0].status === 200 ? shop.id : office.id, null)).status, 200);
  const twins = await Promise.all([1, 2].map(() => admin.post('/api/accounting/cost-centers', { name: 'انبار همزمان' })));
  same('one name added twice at once', twins.map(res => res.status).sort(), [201, 409]);
  same('the moves are logged', (await auditsOf('مرکز هزینهٔ ردیف سند')).length, 4);

  // the centres of the old Excel files: in the row, or only in the voucher of a petty cash line
  const old = (costCenter: string) => treasuryImportDescription({ description: 'خرید', costCenter });
  await spend('2016-12-01', 'approved', acc['7002'], 10, null, old('کارگاه قدیم'), old('نام دیگر'));
  await spend('2016-12-02', 'draft', acc['7009'], 15, null, '', old('کارگاه قدیم'));
  await spend('2016-12-03', 'approved', acc['7009'], 7, null, '', old('غرفه (تهران)'));
  await spend('2016-12-04', 'approved', acc['7009'], 99, office.id, '', old('کارگاه قدیم'));
  await spend('2016-12-05', 'approved', acc['7009'], 3, null, '', old("۱۰۰٪ '_ نام"));
  // a reversed row of the files is listed once, and its reversal goes along though the rows of a voucher are numbered anew there
  const back = await spend('2016-12-06', 'approved', acc['7009'], 70, null, '', old('سایت قدیم'));
  await orm.update(journalVoucherItems).set({ rowOrder: sql`${journalVoucherItems.rowOrder} + 5` }).where(eq(journalVoucherItems.voucherId, back.id));
  await VoucherService.reverseVoucher({ voucherId: back.id, reason: 'آزمون', date: '2016-12-07' });
  const names = async () => (await admin.get('/api/accounting/cost-centers/imported')).body.names as ImportedCostCenter[];
  same('the old names', (await names()).map(name => [name.text, name.rows, Number(name.amount)]).sort(), [['کارگاه قدیم', 2, 25], ['غرفه (تهران)', 1, 7], ["۱۰۰٪ '_ نام", 1, 3], ['سایت قدیم', 1, 70]].sort());
  const draftVersion = async () => (await orm.select({ v: journalVouchers.version }).from(journalVouchers).where(and(eq(journalVouchers.status, 'draft'), eq(journalVouchers.date, '2016-12-02'))))[0].v;
  const versionBefore = await draftVersion();
  const fill = (choices: Array<{ text: string; centerId: number }>) => admin.post('/api/accounting/cost-centers/imported', { choices });
  same('two names filled', (await fill([{ text: 'کارگاه قدیم', centerId: shop.id }, { text: "۱۰۰٪ '_ نام", centerId: office.id }])).body, { changed: 3 });
  same('the reversed row filled', (await fill([{ text: 'سایت قدیم', centerId: office.id }])).body, { changed: 1 });
  same('the office in Azar: 99 and 3, and the reversed row with its reversal', Number((await read()).centers.find(line => line.id === office.id)?.months[8]), 102);
  same('the name left out stays', (await names()).map(name => name.text), ['غرفه (تهران)']);
  same('a draft opened before is now an older reading', await draftVersion(), Number(versionBefore) + 1);
  const azarRows = ((await admin.get(rowsUrl(`month=9&centerId=${shop.id}`))).body as CostCenterRows);
  same('the rows of the old workshop', Number(azarRows.amount), 25);
  refused('the same again', await fill([{ text: 'کارگاه قدیم', centerId: shop.id }]), 409, 'OCC_CONFLICT');

  const reader = await sandboxClientWith(['reports.budget']);
  same('a reader of the report', (await reader.get(`/api/accounting/cost-centers/report/${YEAR}`)).status, 200);
  refused('a reader of the report opening voucher rows', await reader.get(rowsUrl('month=7')), 403);
  const ledger = await sandboxClientWith(['accounting.reports']);
  same('a reader of the ledger opening rows', (await ledger.get(rowsUrl('month=7'))).status, 200);
  refused('and moving them', await ledger.post('/api/accounting/cost-centers/rows', { rowIds: [bareRow.id], from: null, to: shop.id }), 403);
  refused('or filling the old names', await ledger.post('/api/accounting/cost-centers/imported', { choices: [{ text: 'غرفه (تهران)', centerId: shop.id }] }), 403);
  const left = await orm.select({ id: journalVoucherItems.id }).from(journalVoucherItems).where(inArray(journalVoucherItems.id, [bareRow.id]));
  same('no row is gone', left.length, 1);
  assertNoProblems(problems);
  return 'months, drafts, kinds, rows, moves with their reversals and the old names';
}

export async function runBudgetCostCentersV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const cases: Array<[string, string, () => Promise<string>]> = [
    ['reg_budget_cost_centers_actuals_v12', 'v12: the actual figures of a budget are those of the income statement month by month (drafts when asked, detailed accounts under their kind, foreign rows in rials), without the goods sold and the exchange loss', budgetActualsCase],
    ['reg_budget_cost_centers_save_v12', 'v12: a budget is saved month by month over its version, refuses accounts that are no expense, is logged with before and after, and stops no payment', budgetSaveCase],
    ['reg_budget_cost_centers_forms_v12', 'v12: an expense takes an optional cost centre on every form and through the edit, correction, reversal and automatic rewriting of its voucher, and no other row takes one', costCenterFormsCase],
    ['reg_budget_cost_centers_report_v12', 'v12: the cost of each centre by month adds up to the expenses of the budget; recorded rows move to a centre with their reversals, and the centres of the old Excel files are filled from the descriptions', costCenterReportCase],
  ];
  for (const [id, name, body] of cases) {
    if (shouldRun(id, 'v12', 'budget', 'accounting')) await runCase(results, id, name, () => inFiscalSandbox(body));
  }
  return results;
}
