import { TestCaseResult, makeTestCase } from '../types.js';
import { createHarness, type Harness, type ShouldRun } from '../security/workflowTestHarness.js';
import type { UncountedDrafts } from '../../lib/accounting/uncountedDrafts.js';
import type { AccountCardReport } from '../../lib/accounting/accountCard.js';
import type { FinancialHealthReport } from '../../types.js';
import { brief } from './documentEntryTests.js';
import { cashLedger, expectEqual, ledgerAccounts, voucher } from './agingTestKit.js';

/**
 * v12: «با پیش‌نویس‌ها» counts the drafts as if they were approved, in every accounting report by the same rule, and the answer
 * says that it did; without it nothing changes. The project report names its drafts, and the health check judges a ledger of
 * drafts apart instead of passing it unmeasured.
 */
export async function runDraftPreviewReportTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const cases = [
    {
      id: 'reg_reports_draft_preview_v12',
      name: 'v12: trial balance, income statement, balance sheet, ratios, account card and the accounting overview count the drafts only when asked to, and say so',
      run: previewCase, tags: ['reports', 'accounting', 'draft', 'voucher'],
    },
    {
      id: 'reg_project_report_names_drafts_v12',
      name: 'v12: the project report says how many drafts with a project row it leaves out, and shows them when asked to',
      run: projectCase, tags: ['project', 'accounting', 'draft'],
    },
    {
      id: 'reg_health_unnatural_balance_drafts_v12',
      name: 'v12: the health check lists an account that is on the wrong side only with the drafts, apart and without taking points, and says how many vouchers are drafts',
      run: healthCase, tags: ['health', 'accounting', 'draft'],
    },
  ];
  const results: TestCaseResult[] = [];
  for (const { id, name, run, tags } of cases) {
    if (!shouldRun(id, 'v12', ...tags)) continue;
    const tStart = Date.now();
    let h: Harness | undefined;
    const base = { id, name, layer: 'regression', executionType: 'real_database' } as const;
    try {
      h = await createHarness();
      const wrong: string[] = [];
      const details = await run(h, wrong);
      if (wrong.length > 0) throw new Error(wrong.join('; '));
      results.push(makeTestCase({ ...base, passed: true, durationMs: Date.now() - tStart, details }));
    } catch (err) {
      results.push(makeTestCase({ ...base, passed: false, durationMs: Date.now() - tStart, error: err instanceof Error ? err.message : String(err) }));
    } finally {
      // the vouchers stand in old years, and a fiscal year is not closed while an earlier one has an open voucher
      await h?.q('UPDATE journal_vouchers SET is_deleted = 1 WHERE description = $1', [`ERP-TEST-MARKER D03 aging ${h.tag}`]);
      await h?.cleanup();
    }
  }
  return results;
}

async function read<T>(h: Harness, path: string): Promise<T> {
  const res = await h.get(path);
  if (res.status !== 200) throw new Error(`GET ${path} answered ${brief(res)}`);
  return res.body as T;
}

interface Numbers { trial: number; income: number; assets: number; advances: number; gap: number; receivables: number; overview: number }

async function previewCase(h: Harness, wrong: string[]): Promise<string> {
  const { receivable, counter } = await ledgerAccounts(h);
  const [customer] = await h.q(`INSERT INTO customers (name, party_type) VALUES ($1, 'customer') RETURNING id`, [`ERP-TEST-MARKER preview ${h.tag}`]);
  // days no other case uses, so the income statement of the range holds this case's vouchers only
  const [before, from, inside, to] = ['2012-03-01', '2012-04-01', '2012-04-10', '2012-04-20'];
  const flag = (drafts: boolean, sign: string) => (drafts ? `${sign}includeDrafts=true` : '');

  const numbers = async (drafts: boolean): Promise<Numbers & { marks: Array<boolean | undefined> }> => {
    type Row = { id?: number; accountId?: number; code: string; creditBalance: number; debitBalance: number };
    const [code] = await h.q('SELECT code FROM accounts WHERE id = $1', [counter]);
    const [trial, income, balance, ratios, overview] = await Promise.all([
      read<{ report: Row[]; drafts: UncountedDrafts }>(h, `/api/accounting/reports/trial-balance?level=subsidiary&endDate=${to}${flag(drafts, '&')}`),
      read<{ totalRevenue: number; drafts: UncountedDrafts }>(h, `/api/accounting/reports/income-statement?startDate=${from}&endDate=${to}${flag(drafts, '&')}`),
      read<{ totalAssets: number; totalLiabilitiesAndEquity: number; customerAdvances: number; drafts: UncountedDrafts }>(h, `/api/accounting/reports/balance-sheet?asOfDate=${to}${flag(drafts, '&')}`),
      read<{ currencyBalances: Array<{ currency: string; receivables: string }>; drafts: UncountedDrafts }>(h, `/api/accounting/reports/financial-ratios?asOfDate=${to}${flag(drafts, '&')}`),
      read<{ stats: { totalRevenues: number; drafts: UncountedDrafts } }>(h, `/api/accounting/summary${flag(drafts, '?')}`),
    ]);
    const own = trial.report.find(r => r.code === code.code);
    return {
      trial: own ? own.creditBalance - own.debitBalance : 0,
      income: income.totalRevenue,
      assets: balance.totalAssets,
      advances: balance.customerAdvances,
      gap: Math.round(balance.totalAssets - balance.totalLiabilitiesAndEquity),
      receivables: Number(ratios.currencyBalances.find(b => b.currency === 'IRR')?.receivables ?? 0),
      overview: overview.stats.totalRevenues,
      marks: [trial.drafts, income.drafts, balance.drafts, ratios.drafts, overview.stats.drafts].map(d => d.counted),
    };
  };

  const [officialWas, previewWas] = [await numbers(false), await numbers(true)];
  const sale = (date: string, status: string, amount: number) => voucher(h, date, status, [{ account: receivable, debit: amount }, { account: counter, credit: amount }]);
  await sale(before, 'draft', 10_000);
  await sale(before, 'approved', 3_000);
  await sale(inside, 'draft', 2_000);
  await sale(inside, 'approved', 500);
  // a customer's prepayment waits as a draft: it is a debt of ours in the preview only
  await voucher(h, inside, 'draft', [
    { account: counter, debit: 700 },
    { account: receivable, credit: 700, detail: { type: 'customer', id: Number(customer.id), name: '' } },
  ]);
  const [official, preview] = [await numbers(false), await numbers(true)];
  const more = (now: Numbers, was: Numbers) => (Object.keys(expectedOfficial) as Array<keyof Numbers>).map(key => `${key} ${Math.round(now[key] - was[key])}`).join(', ');
  const expectedOfficial: Numbers = { trial: 3_500, income: 500, assets: 3_500, advances: 0, gap: 0, receivables: 3_500, overview: 3_500 };
  const expectedPreview: Numbers = { trial: 14_800, income: 1_800, assets: 15_500, advances: 700, gap: 0, receivables: 14_800, overview: 14_800 };
  const zero: Numbers = { trial: 0, income: 0, assets: 0, advances: 0, gap: 0, receivables: 0, overview: 0 };
  expectEqual(wrong, 'official reports moved by', more(official, officialWas), more(expectedOfficial, zero));
  expectEqual(wrong, 'previews moved by', more(preview, previewWas), more(expectedPreview, zero));
  expectEqual(wrong, 'answers that say they hold drafts', official.marks.concat(preview.marks).map(Boolean).join(), 'false,false,false,false,false,true,true,true,true,true');

  const card = (drafts: boolean) => read<AccountCardReport>(h, `/api/accounting/reports/ledger?accountId=${counter}&startDate=${from}&endDate=${to}${flag(drafts, '&')}`);
  const described = ({ openingBalance, finalBalance, total, items }: AccountCardReport) =>
    `${openingBalance} ${finalBalance} ${total} ${items.filter(i => !i.isOpening).map(i => `${i.debit - i.credit}${i.isDraft ? ' draft' : ''}`).join('/')}`;
  expectEqual(wrong, 'official card', described(await card(false)), '-3000 -3500 1 -500');
  expectEqual(wrong, 'preview card', described(await card(true)), '-13000 -14800 3 -2000 draft/-500/700 draft');
  const waiting = ({ drafts }: AccountCardReport) => `${drafts?.count} ${drafts?.amount} ${drafts?.rowsOf} ${drafts?.counted} ${drafts?.startDate}`;
  expectEqual(wrong, 'drafts the card names', waiting(await card(false)), '3 12700 account undefined ');
  expectEqual(wrong, 'drafts the preview card names', waiting(await card(true)), '3 12700 account true ');

  // a draft in dollars: in rials at its own rate, and in the view of dollars with its own amount
  await voucher(h, inside, 'draft', [
    { account: receivable, debit: 1.125, currency: 'USD', rate: 1_000_000 }, { account: counter, credit: 1.125, currency: 'USD', rate: 1_000_000 },
  ]);
  const rials = await numbers(true);
  expectEqual(wrong, 'a draft of 1.125 dollars at 1,000,000 in the preview', `${rials.trial - preview.trial} ${rials.income - preview.income} ${rials.gap}`, `1125000 1125000 ${preview.gap}`);
  expectEqual(wrong, 'the same draft in the official reports', (await numbers(false)).trial - official.trial, 0);
  const dollars = async (drafts: boolean) => (await read<{ totalRevenue: number }>(h, `/api/accounting/reports/income-statement?startDate=${from}&endDate=${to}&currency=USD${flag(drafts, '&')}`)).totalRevenue;
  expectEqual(wrong, 'the income statement in dollars', `${await dollars(false)} ${await dollars(true)}`, '0 1.125');
  // in dollars the card names only a draft whose dollar row is of this account: here that row is the other account's
  await voucher(h, inside, 'draft', [
    { account: receivable, debit: 2, currency: 'USD', rate: 1_000 }, { account: counter, credit: 2_000 },
  ]);
  const inDollars = await read<AccountCardReport>(h, `/api/accounting/reports/ledger?accountId=${counter}&endDate=${to}&currency=USD`);
  expectEqual(wrong, 'drafts the card in dollars names', waiting(inDollars), '1 1.125 account undefined ');
  const refused = await h.get(`/api/accounting/reports/trial-balance?includeDrafts=yes`);
  expectEqual(wrong, 'an unknown choice', refused.status, 400);
  return 'With drafts before and inside the period, each report kept its official numbers without the choice; with it all moved by the drafts too, the balance sheet stayed balanced, a waiting prepayment stood with the debts, the card marked its draft rows, and a draft in dollars counted at its own rate.';
}

async function projectCase(h: Harness, wrong: string[]): Promise<string> {
  const { receivable, counter } = await ledgerAccounts(h);
  const [project] = await h.q(`INSERT INTO production_projects (project_code, title) VALUES ($1, $2) RETURNING id`, [`DP-${h.tag}`, `ERP-TEST-MARKER draft project ${h.tag}`]);
  const projectId = Number(project.id);
  interface Summary { data: Array<{ projectId: number; entriesCount: number; totalDebit: number; balance: number }>; drafts: UncountedDrafts }
  const summary = (query = '') => read<Summary>(h, `/api/accounting/reports/project-summary${query}`);
  const detail = async (query = '') => (await read<{ detail: Array<{ debit: number; runningBalance: number; isDraft?: boolean }> }>(h, `/api/accounting/reports/project-detail?projectId=${projectId}${query}`)).detail;
  const own = (s: Summary) => { const row = s.data.find(r => r.projectId === projectId); return row ? `${row.entriesCount} ${row.totalDebit} ${row.balance}` : 'absent'; };

  const was = (await summary()).drafts;
  // the row of the project is 400 of the 1,000 of this voucher
  const draft = await voucher(h, '2012-05-01', 'draft', [
    { account: receivable, debit: 400, detail: { type: 'project', id: projectId, name: '' } },
    { account: receivable, debit: 600 },
    { account: counter, credit: 1_000 },
  ]);
  await voucher(h, '2012-05-01', 'draft', [{ account: receivable, debit: 5_000 }, { account: counter, credit: 5_000 }]);

  const waiting = await summary();
  expectEqual(wrong, 'project with drafts only', own(waiting), 'absent');
  expectEqual(wrong, 'more drafts with a project row', waiting.drafts.count - was.count, 1);
  expectEqual(wrong, 'their amount', Number(waiting.drafts.amount) - Number(was.amount), 400);
  expectEqual(wrong, 'the notice of the project report', `${waiting.drafts.rowsOf} ${waiting.drafts.counted}`, 'project undefined');
  expectEqual(wrong, 'official detail', (await detail()).length, 0);

  const preview = await summary('?includeDrafts=true');
  expectEqual(wrong, 'project in the preview', own(preview), '1 400 400');
  expectEqual(wrong, 'the preview says so', preview.drafts.counted, true);
  expectEqual(wrong, 'preview detail', (await detail('&includeDrafts=true')).map(r => `${r.debit} ${r.runningBalance} ${r.isDraft}`).join(), '400 400 true');

  await h.q(`UPDATE journal_vouchers SET status = 'approved' WHERE id = $1`, [draft]);
  const approved = await summary();
  expectEqual(wrong, 'after the approval', `${own(approved)}, ${approved.drafts.count - was.count} more drafts`, '1 400 400, 0 more drafts');
  expectEqual(wrong, 'approved detail', (await detail()).map(r => `${r.debit} ${r.isDraft}`).join(), '400 undefined');
  return 'A project whose only voucher was a draft was not in the report, whose notice counted that voucher with the amount of its project row; the preview showed it and its approval moved it into the report.';
}

async function healthCase(h: Harness, wrong: string[]): Promise<string> {
  const { counter } = await ledgerAccounts(h);
  const cash = await cashLedger(h);
  const check = async () => {
    const report = await read<FinancialHealthReport>(h, '/api/accounting/reports/health-check');
    const test = report.tests.find(t => t.id === 'unnatural_balances');
    if (!test) throw new Error('the health check has no test of unnatural balances');
    return { test, stats: report.scannedStats, item: test.items?.find(i => i.id === cash) };
  };
  const was = await check();
  const paid = await voucher(h, '2012-06-01', 'draft', [{ account: counter, debit: 9_000_000_000 }, { account: cash, credit: 9_000_000_000 }]);
  const drafted = await check();
  expectEqual(wrong, 'drafts among the scanned vouchers', drafted.stats.draftVouchers - was.stats.draftVouchers, 1);
  expectEqual(wrong, 'points taken for a draft', drafted.test.scoreImpact, was.test.scoreImpact);
  if (drafted.test.status === 'healthy') wrong.push('a cash account overdrawn by a draft passed');
  if (!drafted.item?.subtitle?.startsWith('با احتساب سندهای پیش‌نویس')) wrong.push(`the account of the draft is listed as ${drafted.item?.subtitle}`);
  if (!drafted.test.message.includes('سند پیش‌نویس')) wrong.push(`the message says ${drafted.test.message}`);

  await h.q(`UPDATE journal_vouchers SET status = 'approved' WHERE id = $1`, [paid]);
  const approved = await check();
  expectEqual(wrong, 'status with an overdrawn cash account in the books', approved.test.status, 'error');
  if (!(approved.test.scoreImpact < 0)) wrong.push('an overdrawn cash account in the books took no points');
  if (!approved.item || approved.item.subtitle?.includes('با احتساب')) wrong.push(`the account in the books is listed as ${approved.item?.subtitle}`);
  return 'A cash account overdrawn by a draft was listed as such without taking points, and as an error once the voucher was approved.';
}
