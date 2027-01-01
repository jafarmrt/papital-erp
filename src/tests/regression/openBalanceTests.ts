import type { Harness } from '../security/workflowTestHarness.js';
import { fin } from '../../lib/financialDecimal.js';
import { AccountingReportService } from '../../services/accounting/accountingReport.service.js';
import { AccountMappingService } from '../../services/accounting/accountMapping.service.js';
import { ChartOfAccountsService } from '../../services/accounting/chartOfAccounts.service.js';
import { FiscalYearService } from '../../services/accounting/fiscalYear.service.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
import type { OpenBalance } from '../../lib/reports/openBalance.js';
import { brief, fixture } from './documentEntryTests.js';
import { accountIdsByCode, assertNoProblems, yearBounds } from './fiscalClosingTests.js';
import { daysBefore, expectEqual, ledgerAccounts, report, voucher } from './agingTestKit.js';

/**
 * v12: «مطالبات از مشتریان» and «بدهی به تأمین‌کنندگان» have one definition and one number on the main dashboard, the
 * accounting dashboard and the aging report: open documents and uncleared cheques (a bounced received cheque too), with
 * the prepayments and what still waits for approval said beside it.
 */

type Amounts = Record<Exclude<keyof OpenBalance, 'kind'>, number>;
interface Party { type: string; id: number | null; name: string }
/** the voucher a cheque was saved with (its `voucher_id`), those of its later steps, and the account of its party */
interface ChequeLinks { receipt?: number; later?: number[]; partyAccountId?: number }

const NOTHING: Amounts = { total: 0, openDocuments: 0, over90: 0, pastDue: 0, pendingCheques: 0, bouncedCheques: 0, chequesInDocuments: 0, advance: 0, draftAdded: 0, draftDeducted: 0 };

/** what a case added to a balance, so that the other data of the test database does not count */
function grown(before: OpenBalance, after: OpenBalance): Amounts {
  return Object.fromEntries((Object.keys(NOTHING) as Array<keyof Amounts>)
    .map(key => [key, fin(after[key]).subtract(before[key]).toNumber()])) as Amounts;
}

function expectGrown(wrong: string[], label: string, got: Amounts, expected: Partial<Amounts>): void {
  for (const key of Object.keys(NOTHING) as Array<keyof Amounts>) expectEqual(wrong, `${label} ${key}`, got[key], expected[key] ?? 0);
}

async function readBalances(h: Harness) {
  const [accounting, dashboard] = await Promise.all([h.get('/api/accounting/summary'), h.get('/api/reports/dashboard-summary')]);
  if (accounting.status !== 200) throw new Error(`GET /api/accounting/summary answered ${brief(accounting)}`);
  if (dashboard.status !== 200) throw new Error(`GET /api/reports/dashboard-summary answered ${brief(dashboard)}`);
  const { receivables, payables } = accounting.body.stats as { receivables: OpenBalance; payables: OpenBalance };
  if (!receivables || !payables || !dashboard.body.receivables) throw new Error('a dashboard has no open balance');
  if (JSON.stringify(dashboard.body.receivables) !== JSON.stringify(receivables)) {
    throw new Error(`the two dashboards differ: ${JSON.stringify(dashboard.body.receivables)} and ${JSON.stringify(receivables)}`);
  }
  return { receivables, payables };
}

async function cheque(h: Harness, type: 'received' | 'paid', party: Omit<Party, 'type'> & { type: string | null }, date: string, amount: number, status: string, links: ChequeLinks = {}): Promise<void> {
  const [row] = await h.q(
    `INSERT INTO cheques (type, cheque_number, bank_name, issue_date, due_date, amount, party_type, party_id, party_name, status, party_account_id, voucher_id, description)
     VALUES ($1, $2, 'ملت', $3, $3, $4, $5, $6, $7, $8, $9, $10, 'ERP-TEST-MARKER open balance') RETURNING id`,
    [type, `OB-${h.tag}-${Math.floor(Math.random() * 1e6)}`, date, amount, party.type, party.id, party.name, status, links.partyAccountId ?? null, links.receipt ?? null],
  );
  await h.q('UPDATE journal_vouchers SET source_cheque_id = $1 WHERE id = ANY($2::int[])', [row.id, [...(links.receipt ? [links.receipt] : []), ...(links.later ?? [])]]);
}

interface OnceTools {
  debit: (p: Party, amount: number, days: number, status?: string) => Promise<number>;
  credit: (p: Party, amount: number, days: number, status?: string) => Promise<number>;
  party: (label: string, type?: 'customer' | 'supplier') => Promise<Party>;
  d: (days: number) => string;
  otherAccount: number;
}

/** each cheque alone: what it adds to the receivables beside the invoice it is for */
async function onceCase(h: Harness, wrong: string[], { debit, credit, party, d, otherAccount }: OnceTools): Promise<void> {
  const check = async (label: string, make: (p: Party) => Promise<void>, expected: Partial<Amounts>) => {
    const before = await readBalances(h);
    await make(await party(label));
    expectGrown(wrong, label, grown(before.receivables, (await readBalances(h)).receivables), expected);
  };
  await check('bounced back to the account', async (p) => {
    await debit(p, 33, 40);
    await cheque(h, 'received', p, d(30), 33, 'bounced', { receipt: await credit(p, 33, 30), later: [await debit(p, 33, 5)] });
  }, { total: 33, openDocuments: 33, bouncedCheques: 33, chequesInDocuments: 33 });
  // a cheque is saved without a voucher for an opening balance, or when its voucher is posted by hand, so no document is open for it
  await check('saved without a voucher', async p => cheque(h, 'received', p, d(30), 21, 'received'), { total: 21, pendingCheques: 21 });
  await check('its receipt posted by hand', async (p) => {
    await debit(p, 23, 40);
    await credit(p, 23, 30);
    await cheque(h, 'received', p, d(30), 23, 'received');
  }, { total: 23, pendingCheques: 23 });
  await check('saved without a voucher and bounced back to the account', async (p) => {
    await cheque(h, 'received', p, d(30), 6, 'bounced', { later: [await debit(p, 6, 5)] });
  }, { total: 6, openDocuments: 6, bouncedCheques: 6, chequesInDocuments: 6 });
  await check('saved without a voucher, and its bounce waits for approval', async (p) => {
    await cheque(h, 'received', p, d(30), 4, 'bounced', { later: [await debit(p, 4, 5, 'draft')] });
  }, { total: 4, openDocuments: 4, bouncedCheques: 4, chequesInDocuments: 4 });
  await check('its voucher waits for approval', async (p) => {
    await debit(p, 12, 40);
    await cheque(h, 'received', p, d(3), 12, 'received', { receipt: await credit(p, 12, 3, 'draft') });
  }, { total: 12, pendingCheques: 12 });
  await check('its voucher was reversed', async (p) => {
    await debit(p, 8, 40);
    const receipt = await credit(p, 8, 30);
    await cheque(h, 'received', p, d(30), 8, 'received', { receipt });
    const reversal = await debit(p, 8, 2);
    await h.q(`UPDATE journal_vouchers SET reference_number = 'REV-V' || $1::int, reference_id = $1::int WHERE id = $2`, [receipt, reversal]);
  }, { total: 8, openDocuments: 8, pendingCheques: 8, chequesInDocuments: 8 });
  await check('taken before any invoice', async (p) => {
    await cheque(h, 'received', p, d(3), 9, 'received', { receipt: await credit(p, 9, 3) });
  }, { total: 9, pendingCheques: 9, advance: 9 });
  await check('of an account outside this report', async (p) => {
    await cheque(h, 'received', p, d(3), 5, 'received', { partyAccountId: otherAccount });
  }, { total: 5, pendingCheques: 5 });
}

export async function openBalanceCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const acc = await ledgerAccounts(h);
  const d = (days: number) => daysBefore(f.today, days);
  const party = async (label: string, type: 'customer' | 'supplier' = 'customer'): Promise<Party> => {
    const row = await createTestCustomer({ name: `open balance ${label} ${h.tag}`, partyType: type } as never);
    return { type, id: Number(row.id), name: String(row.name) };
  };
  const debit = (p: Party, amount: number, days: number, status = 'approved') => voucher(h, d(days), status, [
    { account: p.type === 'supplier' ? acc.payable : acc.receivable, debit: amount, detail: p }, { account: acc.counter, credit: amount },
  ]);
  const credit = (p: Party, amount: number, days: number, status = 'approved') => voucher(h, d(days), status, [
    { account: acc.counter, debit: amount }, { account: p.type === 'supplier' ? acc.payable : acc.receivable, credit: amount, detail: p },
  ]);

  const start = await readBalances(h);

  // 1) receivables: two open invoices, one of them old and one a draft; an invoice whose cheque is in hand; one whose cheque
  // bounced; an old cheque registered by name alone; a prepayment; an invoice whose receipt waits for approval
  await debit(await party('old invoice'), 110, 120);
  await debit(await party('draft invoice'), 50, 5, 'draft');
  const inHand = await party('cheque in hand');
  await debit(inHand, 40, 20);
  await cheque(h, 'received', inHand, d(10), 40, 'in_collection', { receipt: await credit(inHand, 40, 10) });
  const bounced = await party('bounced cheque');
  await debit(bounced, 60, 40);
  await cheque(h, 'received', bounced, d(30), 60, 'bounced', { receipt: await credit(bounced, 60, 30) });
  const byName = await party('by name');
  await debit(byName, 7, 20);
  await cheque(h, 'received', { ...byName, type: null, id: null }, d(10), 7, 'received', { receipt: await credit({ ...byName, id: null }, 7, 10) });
  await credit(await party('prepaid'), 300, 3);
  const draftReceipt = await party('draft receipt');
  await debit(draftReceipt, 70, 15);
  await credit(draftReceipt, 70, 2, 'draft');
  // none of these is a debt of a customer: a cleared cheque, one given back, a cheque of the staff, a deleted one
  await cheque(h, 'received', inHand, d(9), 1_000, 'passed');
  await cheque(h, 'received', inHand, d(9), 1_000, 'returned');
  await cheque(h, 'received', { type: 'personnel', id: 1, name: 'staff' }, d(9), 1_000, 'received');
  await h.q(`UPDATE cheques SET is_deleted = 1 WHERE cheque_number LIKE $1 AND amount = 1000 AND party_type = 'personnel'`, [`OB-${h.tag}-%`]);
  await cheque(h, 'received', { type: 'personnel', id: 1, name: 'staff' }, d(9), 1_000, 'received');

  // 2) payables: a debt, a prepayment to another supplier, a purchase paid with a cheque that has not cleared yet
  await credit(await party('unpaid', 'supplier'), 10, 100);
  await debit(await party('prepaid supplier', 'supplier'), 15, 4);
  const byCheque = await party('paid by cheque', 'supplier');
  await credit(byCheque, 20, 8);
  await cheque(h, 'paid', byCheque, d(6), 20, 'in_treasury', { receipt: await debit(byCheque, 20, 6) });

  const end = await readBalances(h);
  expectGrown(wrong, 'receivables', grown(start.receivables, end.receivables), {
    total: 267, openDocuments: 160, over90: 110, pendingCheques: 47, bouncedCheques: 60, advance: 300, draftAdded: 50, draftDeducted: 70,
  });
  expectGrown(wrong, 'payables', grown(start.payables, end.payables), {
    total: 30, openDocuments: 10, over90: 10, pendingCheques: 20, advance: 15,
  });

  // the debt behind a cheque counts once: the cheque counts for what its own vouchers took off the party's account
  await onceCase(h, wrong, { debit, credit, party, d, otherAccount: acc.counter });

  // 3) the aging report adds up to the same numbers, and the cheque by name stands in its party's row
  const last = await readBalances(h);
  for (const [kind, balance] of [['receivable', last.receivables], ['payable', last.payables]] as const) {
    const { totals } = await report(h, `kind=${kind}`);
    expectEqual(wrong, `${kind} report open`, Object.values(totals.buckets).reduce((sum, v) => sum.add(v), fin(0)).toString(), balance.openDocuments);
    expectEqual(wrong, `${kind} report pending`, totals.pendingCheques, balance.pendingCheques);
    expectEqual(wrong, `${kind} report bounced`, totals.bouncedCheques ?? '0', balance.bouncedCheques);
    expectEqual(wrong, `${kind} report cheques in the documents`, totals.chequesInDocuments, balance.chequesInDocuments);
    expectEqual(wrong, `${kind} report advance`, totals.advance, balance.advance);
    expectEqual(wrong, `${kind} report draft added`, totals.draftAdded, balance.draftAdded);
    expectEqual(wrong, `${kind} report draft deducted`, totals.draftDeducted, balance.draftDeducted);
  }
  const named = await report(h, `partyId=${byName.id}`);
  expectEqual(wrong, 'the cheque by name', `${named.total} row, ${named.rows[0]?.pendingCheques} pending`, '1 row, 7 pending');
  const approvedOnly = await report(h, `partyId=${draftReceipt.id}&approvedOnly=true`);
  expectEqual(wrong, 'approved only has no draft share', `${approvedOnly.totals.draftAdded}|${approvedOnly.totals.draftDeducted}`, 'null|null');
  const one = await report(h, `partyId=${draftReceipt.id}`);
  expectEqual(wrong, 'the draft share of one party', `${one.totals.draftAdded}|${one.totals.draftDeducted}`, '0|70');

  // the cheques of the report are those of today, so an earlier day says that it is not
  expectEqual(wrong, 'the report of today', (await report(h, `partyId=${draftReceipt.id}`)).isToday, true);
  expectEqual(wrong, 'the report of yesterday', (await report(h, `partyId=${draftReceipt.id}&asOf=${d(1)}`)).isToday, false);

  return 'Open invoices, a cheque in hand, a bounced cheque and a cheque by name made one receivable on both dashboards and in the aging report; a prepayment did not lower it; drafts, prepayments and cheques were told apart; the payables were their mirror.';
}

interface SheetRow { code: string; name: string; amount: number }

/** the balance sheet of a day: the amount of a row by its section, code and name, and the totals */
async function readSheet(h: Harness, query: string) {
  const res = await h.get(`/api/accounting/reports/balance-sheet?${query}`);
  if (res.status !== 200) throw new Error(`GET balance-sheet?${query} answered ${brief(res)}`);
  const sheet = res.body.report as Record<'currentAssets' | 'currentLiabilities', SheetRow[]> & Record<'totalAssets' | 'totalLiabilitiesAndEquity' | 'customerAdvances' | 'supplierAdvances', number>;
  const rowOf = (section: 'currentAssets' | 'currentLiabilities', code: string, isAdvance: boolean) => fin(sheet[section]
    .filter(r => r.code === code && (r.name.startsWith('پیش‌')) === isAdvance).reduce((sum, r) => sum.add(r.amount), fin(0))).toNumber();
  return { sheet, rowOf };
}

/** v12: in the balance sheet what customers paid ahead is a liability and what we paid suppliers ahead is an asset */
export async function balanceSheetAdvancesCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const acc = await ledgerAccounts(h);
  const [customersCode, suppliersCode] = await Promise.all([
    AccountMappingService.getTradeReceivablesAccount().then(a => String(a?.code)), AccountMappingService.getTradePayablesAccount().then(a => String(a?.code)),
  ]);
  const party = async (label: string, type: 'customer' | 'supplier'): Promise<Party> => {
    const row = await createTestCustomer({ name: `advance ${label} ${h.tag}`, partyType: type } as never);
    return { type, id: Number(row.id), name: String(row.name) };
  };
  const day = daysBefore(f.today, 3);
  const post = (p: Party, amount: number, extra: { date?: string; status?: string; currency?: string; rate?: number } = {}) => {
    const account = p.type === 'supplier' ? acc.payable : acc.receivable;
    const money = { currency: extra.currency, rate: extra.rate };
    const own = amount > 0 ? { debit: amount } : { credit: -amount };
    const other = amount > 0 ? { credit: amount } : { debit: -amount };
    return voucher(h, extra.date ?? day, extra.status ?? 'approved', [{ account, detail: p, ...own, ...money }, { account: acc.counter, ...other, ...money }]);
  };
  const read = async (query: string) => {
    const { sheet, rowOf } = await readSheet(h, query);
    return {
      customers: rowOf('currentAssets', customersCode, false), paidAhead: rowOf('currentAssets', suppliersCode, true),
      suppliers: rowOf('currentLiabilities', suppliersCode, false), receivedAhead: rowOf('currentLiabilities', customersCode, true),
      assets: sheet.totalAssets, both: sheet.totalLiabilitiesAndEquity, customerAdvances: sheet.customerAdvances, supplierAdvances: sheet.supplierAdvances,
    };
  };
  const ratios = async () => (await h.get(`/api/accounting/reports/financial-ratios?asOfDate=${f.today}`)).body.report as Record<'receivablesBalance' | 'quickAssets' | 'totalCurrentAssets', number>;
  const views = { today: `asOfDate=${f.today}`, eve: `asOfDate=${daysBefore(day, 1)}`, euros: `asOfDate=${f.today}&currency=EUR` };
  const readAll = async () => Object.fromEntries(await Promise.all(Object.entries(views).map(async ([key, query]) => [key, await read(query)]))) as Record<keyof typeof views, Awaited<ReturnType<typeof read>>>;

  const start = await readAll();
  const startRatios = await ratios();
  await post(await party('owes', 'customer'), 100);
  const ahead = await party('ahead', 'customer');
  await post(ahead, -30);
  await post(ahead, -1_000, { status: 'draft' });
  const passed = await party('passed over', 'customer');
  await post(passed, 40);
  await post(passed, -60);
  // an old receipt by name alone belongs to the customer of that name, so it is no prepayment
  const byName = await party('by name', 'customer');
  await post(byName, 25);
  await post({ ...byName, id: null }, -25);
  // four euros ahead, at 1,000 rials
  await post(await party('euros ahead', 'customer'), -4, { currency: 'EUR', rate: 1_000 });
  await post(await party('we owe', 'supplier'), -50);
  await post(await party('we paid ahead', 'supplier'), 20);
  const end = await readAll();

  const expected = {
    today: { customers: 100, receivedAhead: 4_050, suppliers: 50, paidAhead: 20, assets: 120, both: 120, customerAdvances: 4_050, supplierAdvances: 20 },
    eve: {},
    euros: { receivedAhead: 4, customerAdvances: 4 },
  } as Record<keyof typeof views, Partial<Record<keyof Awaited<ReturnType<typeof read>>, number>>>;
  for (const view of Object.keys(views) as Array<keyof typeof views>) {
    for (const key of Object.keys(end[view]) as Array<keyof (typeof end)['today']>) {
      expectEqual(wrong, `${view} ${key}`, fin(end[view][key]).subtract(start[view][key]).toNumber(), expected[view][key] ?? 0);
    }
  }
  const endRatios = await ratios();
  // the prepayment to a supplier is a current asset and no quick one
  for (const [key, amount] of [['receivablesBalance', 100], ['totalCurrentAssets', 120], ['quickAssets', 100]] as const) {
    expectEqual(wrong, `ratios ${key}`, fin(endRatios[key]).subtract(startRatios[key]).toNumber(), amount);
  }
  // nor is one posted to the chart's own account of prepayments
  const [prepaid] = await h.q(`SELECT id FROM accounts WHERE code = '1302' AND is_deleted = 0`);
  await voucher(h, day, 'approved', [{ account: Number(prepaid.id), debit: 7 }, { account: acc.counter, credit: 7 }]);
  const withPrepaid = await ratios();
  expectEqual(wrong, 'ratios with account 1302', `${fin(withPrepaid.totalCurrentAssets).subtract(endRatios.totalCurrentAssets).toNumber()} current, ${fin(withPrepaid.quickAssets).subtract(endRatios.quickAssets).toNumber()} quick`, '7 current, 0 quick');
  return 'Two customers and a supplier on the other side of their accounts stood in rows of their own, both sides of the sheet grew alike, a draft and a row by name made no prepayment, and the day before did not change.';
}

/**
 * v12: the prepayments of the balance sheet around the closing of a year and under a mapping of the last level. The
 * vouchers that close a year name a row without a party after its account, so such rows are one group of the account.
 */
export async function balanceSheetAdvancesClosingCase(): Promise<string> {
  const wrong: string[] = [];
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const acc = await accountIdsByCode('1001', '1201', '3001', '4001');
  const { lastDay, nextFirstDay } = yearBounds(1395);
  const party = async (name: string, type: 'customer' | 'supplier') => ({ type, id: Number((await createTestCustomer({ name, partyType: type } as never)).id), name });
  const post = (account: number, amount: number, detail?: Party) => VoucherService.createJournalVoucher({
    date: '2016-04-10', voucherType: 'general', status: 'approved', description: 'V12 prepayments', referenceModule: 'manual',
    items: [
      { accountId: account, debit: Math.max(amount, 0), credit: Math.max(-amount, 0), detailedType: detail?.type, detailedId: detail?.id, detailedName: detail?.name, description: 'V12 prepayments' },
      { accountId: acc['4001'], debit: Math.max(-amount, 0), credit: Math.max(amount, 0), description: 'V12 prepayments' },
    ],
  });
  const [owes, ahead, paidAhead] = [await party('v12 owes', 'customer'), await party('v12 ahead', 'customer'), await party('v12 paid ahead', 'supplier')];
  await post(acc['1001'], 1_000);
  await post(acc['1201'], 100, owes);
  await post(acc['1201'], -30, ahead);
  await post(acc['1201'], 50);
  await post(acc['3001'], -70);
  await post(acc['3001'], 20, paidAhead);
  const expectSheet = async (label: string, params: { date: string; includeClosing?: boolean }, expected: { customers: number; receivedAhead: number; paidAhead: number; assets: number }) => {
    const sheet = await AccountingReportService.getBalanceSheet(params);
    const amountIn = (rows: SheetRow[], code: string, isAdvance: boolean) => rows.filter(r => r.code === code && r.name.startsWith('پیش‌') === isAdvance).reduce((sum, r) => sum + r.amount, 0);
    expectEqual(wrong, `${label} customers`, amountIn(sheet.currentAssets, '1201', false), expected.customers);
    expectEqual(wrong, `${label} received ahead`, amountIn(sheet.currentLiabilities, '1201', true), expected.receivedAhead);
    expectEqual(wrong, `${label} paid ahead`, amountIn(sheet.currentAssets, '3001', true), expected.paidAhead);
    expectEqual(wrong, `${label} assets`, sheet.totalAssets, expected.assets);
  };
  const open = { customers: 150, receivedAhead: 30, paidAhead: 20, assets: 1_170 };
  await expectSheet('before the closing', { date: lastDay }, open);
  await FiscalYearService.executeFiscalYearClosing({ year: 1395, createOpeningVoucher: true, username: 'reg' });
  await expectSheet('the closed year', { date: lastDay }, open);
  await expectSheet('with the closing vouchers', { date: lastDay, includeClosing: true }, { customers: 0, receivedAhead: 0, paidAhead: 0, assets: 0 });
  await expectSheet('the next year', { date: nextFirstDay }, open);

  // the mapped account of the last level stands in the row of the subsidiary account above it
  const detailed = await ChartOfAccountsService.createAccount({ code: '120155', name: 'V12 customers of the shop', level: 'detailed', parentId: acc['1201'], accountType: 'asset', nature: 'debit' });
  await AccountMappingService.saveMappings({ tradeReceivablesAccountCode: '120155' });
  await VoucherService.createJournalVoucher({
    date: nextFirstDay, voucherType: 'general', status: 'approved', description: 'V12 prepayments', referenceModule: 'manual',
    items: [
      { accountId: acc['1001'], debit: 4, credit: 0, description: 'V12 prepayments' },
      { accountId: detailed.id, debit: 0, credit: 4, detailedType: 'customer', detailedId: ahead.id, detailedName: ahead.name, description: 'V12 prepayments' },
    ],
  });
  await expectSheet('a mapped account of the last level', { date: nextFirstDay }, { customers: 120, receivedAhead: 4, paidAhead: 20, assets: 1_144 });
  assertNoProblems(wrong);
  return 'Two parties on the other side of their accounts stood apart in the closed year and the next one, nothing was left with the closing vouchers, and a mapped account of the last level used the row above it.';
}
