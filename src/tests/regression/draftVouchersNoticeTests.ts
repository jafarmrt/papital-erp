import { TestCaseResult, makeTestCase } from '../types.js';
import { createHarness, type Harness, type ShouldRun } from '../security/workflowTestHarness.js';
import { fin } from '../../lib/financialDecimal.js';
import type { UncountedDrafts } from '../../lib/accounting/uncountedDrafts.js';
import { draftVouchersAddress, voucherFiltersFromAddress, voucherListParams } from '../../lib/accounting/voucherList.js';
import { brief } from './documentEntryTests.js';
import { ledgerAccounts, voucher } from './agingTestKit.js';

/**
 * v12: every accounting report counts approved and permanent vouchers only, and its answer says how many draft vouchers of
 * the same range it leaves out and their amount. The list the notice opens holds exactly those vouchers.
 */
export async function runDraftVouchersNoticeTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const id = 'reg_reports_say_uncounted_drafts_v12';
  if (!shouldRun(id, 'v12', 'reports', 'accounting', 'draft', 'voucher', 'currency')) return [];
  const name = 'v12: trial balance, income statement, balance sheet, ratios and the accounting overview say how many draft vouchers of their range they leave out and their amount in rials, and the list behind the notice holds the same vouchers';
  const tStart = Date.now();
  let h: Harness | undefined;
  try {
    h = await createHarness();
    const wrong: string[] = [];
    await noticeCase(h, wrong);
    if (wrong.length > 0) throw new Error(wrong.join('; '));
    return [makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'Drafts of the first, the last and other days and of two currencies were counted by each report in its own range, a deleted row, a deleted and an approved voucher were not, one approval moved the amount from the notice into the report, and the voucher list of the notice had the same count.',
    })];
  } catch (err) {
    return [makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? err.message : String(err),
    })];
  } finally {
    await h?.cleanup();
  }
}

const REPORTS = {
  trial: (from: string, to: string) => `/api/accounting/reports/trial-balance?level=subsidiary&startDate=${from}&endDate=${to}`,
  income: (from: string, to: string) => `/api/accounting/reports/income-statement?startDate=${from}&endDate=${to}`,
  balance: (_from: string, to: string) => `/api/accounting/reports/balance-sheet?asOfDate=${to}`,
  ratios: (_from: string, to: string) => `/api/accounting/reports/financial-ratios?asOfDate=${to}`,
  euros: (_from: string, to: string) => `/api/accounting/reports/financial-ratios?asOfDate=${to}&currency=EUR`,
  overview: () => '/api/accounting/stats',
} as const;
type ReportName = keyof typeof REPORTS;

async function noticeCase(h: Harness, wrong: string[]): Promise<void> {
  const { AccountMappingService } = await import('../../services/accounting/accountMapping.service.js');
  const revenue = await AccountMappingService.getSalesRevenueAccount();
  const { receivable } = await ledgerAccounts(h);
  if (!revenue) throw new Error('setup: the sales revenue account is not mapped');
  // days no other case uses, so the income statement of the range holds this case's vouchers only
  const [before, from, inside, to, after] = ['2013-03-01', '2013-04-01', '2013-04-10', '2013-04-20', '2013-05-01'];

  const read = async (report: ReportName): Promise<{ drafts: UncountedDrafts; revenue: number }> => {
    const res = await h.get(REPORTS[report](from, to));
    if (res.status !== 200) throw new Error(`${report} answered ${brief(res)}`);
    if (!res.body.drafts) throw new Error(`${report}: the answer has no count of the uncounted drafts`);
    return { drafts: res.body.drafts, revenue: Number(res.body.totalRevenue ?? 0) };
  };
  const readAll = async () => Object.fromEntries(await Promise.all(
    (Object.keys(REPORTS) as ReportName[]).map(async report => [report, await read(report)] as const),
  )) as Record<ReportName, Awaited<ReturnType<typeof read>>>;
  const expectMore = (label: string, was: Awaited<ReturnType<typeof readAll>>, now: Awaited<ReturnType<typeof readAll>>, expected: Record<ReportName, [number, number]>) => {
    for (const [report, [count, amount]] of Object.entries(expected) as Array<[ReportName, [number, number]]>) {
      const moreCount = now[report].drafts.count - was[report].drafts.count;
      const moreAmount = fin(now[report].drafts.amount).subtract(was[report].drafts.amount);
      if (moreCount !== count) wrong.push(`${label}, ${report}: ${moreCount} more drafts, expected ${count}`);
      if (!moreAmount.equals(fin(amount))) wrong.push(`${label}, ${report}: ${moreAmount.toString()} more, expected ${amount}`);
    }
  };
  const sale = (date: string, status: string, amount: number, extra: { currency?: string; rate?: number; deleted?: boolean } = {}) => voucher(h, date, status, [
    { account: receivable, debit: amount, currency: extra.currency, rate: extra.rate },
    { account: Number(revenue.id), credit: amount, currency: extra.currency, rate: extra.rate },
  ], { deleted: extra.deleted });

  const start = await readAll();
  await sale(before, 'draft', 100);
  const rial = await sale(inside, 'draft', 2_000);
  await sale(inside, 'draft', 3, { currency: 'EUR', rate: 1_000 });
  // the first day of the period counts, and a deleted row of a draft does not
  const first = await sale(from, 'draft', 10);
  await h.q(
    `INSERT INTO journal_voucher_items (voucher_id, account_id, row_order, debit, credit, currency, exchange_rate, is_deleted)
     VALUES ($1, $2, 9, 8888, 0, 'EUR', 1000, 1)`, [first, receivable],
  );
  // euros on one side only, the credit and then the debit: five and seven euros in the view of euros, 5,000 and 7,000 rials in the view of all currencies
  await voucher(h, inside, 'draft', [
    { account: receivable, debit: 5_000 },
    { account: Number(revenue.id), credit: 5, currency: 'EUR', rate: 1_000 },
  ]);
  await voucher(h, inside, 'draft', [
    { account: receivable, debit: 7, currency: 'EUR', rate: 1_000 },
    { account: Number(revenue.id), credit: 7_000 },
  ]);
  await sale(after, 'draft', 40_000);
  await sale(inside, 'approved', 500);
  await sale(inside, 'permanent', 700);
  await sale(inside, 'draft', 9_999, { deleted: true });
  // a draft without rows waits in the voucher list too, so it counts with no amount
  const [empty] = await h.q(
    `INSERT INTO journal_vouchers (voucher_number, date, voucher_type, status, description, is_deleted)
     VALUES (nextval('journal_voucher_number_seq'), $1, 'general', 'draft', $2, 0) RETURNING id`,
    [to, `ERP-TEST-MARKER draft without rows ${h.tag}`],
  );
  const drafted = await readAll();
  expectMore('with drafts', start, drafted, {
    trial: [7, 17_110], balance: [7, 17_110], ratios: [7, 17_110], euros: [3, 15], income: [6, 17_010], overview: [8, 57_110],
  });
  if (drafted.income.revenue - start.income.revenue !== 1_200) wrong.push(`the period's income moved by ${drafted.income.revenue - start.income.revenue}, expected the approved and permanent 1200`);

  for (const [report, range] of [['income', [from, to]], ['trial', ['', to]], ['balance', ['', to]], ['ratios', ['', to]], ['euros', ['', to]], ['overview', ['', '']]] as const) {
    const { drafts } = drafted[report];
    if (drafts.startDate !== range[0] || drafts.endDate !== range[1]) wrong.push(`${report}: the notice is of ${drafts.startDate} to ${drafts.endDate}, expected ${range.join(' to ')}`);
    const address = new URL(draftVouchersAddress(drafts), 'http://erp');
    if (address.pathname !== '/accounting/vouchers') wrong.push(`${report}: the notice opens ${address.pathname}`);
    const list = await h.get(`/api/accounting/vouchers?${voucherListParams(voucherFiltersFromAddress(address.searchParams), 1, 5).toString()}`);
    if (list.body?.total !== drafts.count) wrong.push(`${report}: the list behind the notice has ${list.body?.total} vouchers, the notice says ${drafts.count}`);
  }
  if (drafted.euros.drafts.currency !== 'EUR' || drafted.ratios.drafts.currency !== 'IRR') wrong.push(`the notice amounts are in ${drafted.euros.drafts.currency} and ${drafted.ratios.drafts.currency}`);

  await h.q(`UPDATE journal_vouchers SET status = 'approved' WHERE id = $1`, [rial]);
  await h.q('UPDATE journal_vouchers SET is_deleted = 1 WHERE id = $1', [empty.id]);
  const approved = await readAll();
  expectMore('after one approval', start, approved, {
    trial: [5, 15_110], balance: [5, 15_110], ratios: [5, 15_110], euros: [3, 15], income: [4, 15_010], overview: [6, 55_110],
  });
  if (approved.income.revenue - drafted.income.revenue !== 2_000) wrong.push('the approved voucher did not enter the income statement');
}
