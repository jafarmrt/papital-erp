import { and, eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { accountingLock, fiscalPeriods, invoiceApprovals, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import type { VoucherApprovalPreview } from '../../lib/accounting/voucherApproval.js';
import { LOCKED_PERIOD_HEADER, encodeLockedPeriodReason } from '../../lib/accounting/accountingLock.js';
import { money } from '../../lib/money.js';
import { createTestDocument, createTestVoucher, createTestWorkflow, createTestWorkflowInstance } from '../fixtures/factories.js';
import type { TestCaseResult } from '../types.js';
import { type ShouldRun, accountIdsByCode, assertNoProblems, inFiscalSandbox, runCase } from './fiscalClosingTests.js';
import { clientWith } from './voucherApprovalDutiesTests.js';

const ID = 'reg_voucher_list_approval_v12';

/**
 * v12: every draft of a filter is approved together after a preview of their count and amount. Before, only the vouchers of the
 * page on screen were ticked, twenty at a time. The preview changes nothing and leaves out what the approval would refuse, by
 * the same rules; a voucher edited after the preview stays a draft.
 */
export async function runVoucherListApprovalTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  if (!shouldRun(ID, 'v12', 'vouchers', 'batch_approve')) return results;
  await runCase(results, ID, 'v12: the preview of approving a whole filter names its approvable drafts with their amount and the ones that stay with the reason, and the approval takes exactly those in the version shown', () => inFiscalSandbox(body));
  return results;
}

const PREVIEW = '/api/accounting/vouchers/approval-preview';
const APPROVE = '/api/accounting/vouchers/batch-approve';

async function body(): Promise<string> {
  const wrong: string[] = [];
  const checker = await clientWith(['accounting.view', 'accounting.vouchers', 'accounting.vouchers_approve']);
  const recorder = await clientWith(['accounting.view', 'accounting.vouchers']);
  const acc = await accountIdsByCode('7001', '1001');
  const draft = async (date: string, amount: number, extra: Partial<typeof journalVouchers.$inferInsert> = {}) => (await createTestVoucher(
    { date, status: 'draft', totalDebit: money(amount), totalCredit: money(amount), ...extra },
    [{ accountId: acc['7001'], debit: amount, credit: 0 }, { accountId: acc['1001'], debit: 0, credit: amount }],
  )).voucher as { id: number; voucherNumber: number; version: number };

  // in the filter: three that may be approved (one in dollars) and one of each kind that may not
  const [first, second] = [await draft('2026-08-01', 1_000), await draft('2026-08-10', 2_000)];
  const dollars = await draft('2026-08-11', 1.125);
  await orm.update(journalVoucherItems).set({ currency: 'USD', exchangeRate: money(1_000_000) }).where(eq(journalVoucherItems.voucherId, dollars.id));
  const own = await draft('2026-08-12', 40, { createdById: checker.userId });
  const awaiting = await draft('2026-08-13', 50);
  const { document } = await createTestDocument({ type: 'invoice', date: '2026-08-13' });
  await orm.update(journalVouchers).set({ sourceDocumentId: document.id }).where(eq(journalVouchers.id, awaiting.id));
  await orm.insert(invoiceApprovals).values({ documentId: document.id, reason: 'price not sure' });
  const running = await draft('2026-08-14', 60);
  const flow = await createTestWorkflow({ definition: { entityType: 'journal_voucher' } });
  await createTestWorkflowInstance(flow.definition.id, Object.values(flow.states as Record<string, { id: number }>)[0].id, 'journal_voucher', String(running.id));
  const locked = await draft('2026-07-05', 70);
  await orm.insert(accountingLock).values({ id: 1, lockDate: '2026-07-31' }).onConflictDoUpdate({ target: accountingLock.id, set: { lockDate: '2026-07-31' } });
  const closed = await draft('2025-06-01', 80);
  await orm.insert(fiscalPeriods).values({ fiscalYear: 1404, status: 'closed' }).onConflictDoUpdate({ target: fiscalPeriods.fiscalYear, set: { status: 'closed' } });
  // outside of the filter
  const later = await draft('2026-09-15', 5_000);
  await createTestVoucher({ date: '2026-08-02', status: 'approved', totalDebit: money(9), totalCredit: money(9) });

  const filter = '?startDate=2025-01-01&endDate=2026-08-31';
  const all = [first, second, dollars, own, awaiting, running, locked, closed, later];
  const drafts = async () => (await orm.select({ id: journalVouchers.id }).from(journalVouchers)
    .where(and(inArray(journalVouchers.id, all.map(v => v.id)), eq(journalVouchers.status, 'draft')))).map(r => r.id).sort((a, b) => a - b).join();
  const preview = async (query: string): Promise<VoucherApprovalPreview> => {
    const res = await checker.get(`${PREVIEW}${query}`);
    if (res.status !== 200) throw new Error(`the preview answered ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    return res.body as VoucherApprovalPreview;
  };
  const expect = (label: string, got: unknown, expected: unknown) => { if (String(got) !== String(expected)) wrong.push(`${label}: got ${String(got)}, expected ${String(expected)}`); };

  const seen = await preview(filter);
  expect('approvable', seen.vouchers.map(v => v.id).join(), [first, second, dollars].map(v => v.id).join());
  expect('amount in rials', `${seen.amount} ${seen.currency} ${seen.left}`, `${1_000 + 2_000 + 1_125_000} IRR 0`);
  const kept = seen.refused.map(r => `${r.kind}:${r.voucherNumbers.join('/')}`).sort().join(' ');
  expect('refused', kept, [`awaiting_invoice:${awaiting.voucherNumber}`, `closed_year:${closed.voucherNumber}`, `in_workflow:${running.voucherNumber}`, `locked_day:${locked.voucherNumber}`, `own_voucher:${own.voucherNumber}`].join(' '));
  const inDollars = await preview(`${filter}&currency=USD`);
  expect('in dollars', `${inDollars.vouchers.map(v => v.id).join()} ${inDollars.amount} ${inDollars.currency}`, `${dollars.id} 1.125 USD`);
  expect('drafts after the preview', await drafts(), all.map(v => v.id).join());
  expect('the preview without the approval key', (await recorder.get(`${PREVIEW}${filter}`)).status, 403);
  expect('an unknown currency', (await checker.get(`${PREVIEW}?currency=XYZ`)).status, 400);

  // one is edited between the preview and the approval, and one is approved by someone else
  await orm.update(journalVouchers).set({ version: second.version + 1 }).where(eq(journalVouchers.id, second.id));
  const send = (vouchers: Array<{ id: number; version: number }>) => checker.post(APPROVE, { ids: vouchers.map(v => v.id), versions: vouchers.map(v => v.version) });
  const answer = await send(seen.vouchers);
  expect('approved', `${answer.status} ${answer.body.approvedCount} ${(answer.body.refused ?? []).map((r: { id: number }) => r.id).join()}`, `200 2 ${second.id}`);
  expect('approved again', (await send([first])).body.refused?.length, 1);
  // the approval refuses each voucher the preview left out, on a locked day and in a closed year too
  const others = [own, awaiting, running, locked, closed];
  const refused = await send(others);
  expect('the ones left out', `${refused.status} ${refused.body.approvedCount} ${refused.body.refused?.length}`, `200 0 ${others.length}`);
  expect('drafts at the end', await drafts(), [second, ...others, later].map(v => v.id).join());
  // who may write on a locked day gives a reason for that day alone; approving a whole list never takes one
  const manager = await clientWith(['accounting.view', 'accounting.vouchers_approve', 'accounting.locked_period_write']);
  expect('a locked day for who may write there', ((await manager.get(`${PREVIEW}${filter}`)).body as VoucherApprovalPreview).refused.find(r => r.kind === 'locked_day')?.voucherNumbers.join(), locked.voucherNumber);
  const withReason = await manager.post(APPROVE, { ids: [locked.id], versions: [locked.version] }).set(LOCKED_PERIOD_HEADER, encodeLockedPeriodReason('late invoice'));
  expect('and with a reason', `${withReason.status} ${withReason.body.approvedCount} ${withReason.body.refused?.length}`, '200 0 1');
  expect('versions of other length', (await checker.post(APPROVE, { ids: [first.id, second.id], versions: [1] })).status, 400);
  const again = await preview(`${filter}&search=${second.voucherNumber}`);
  expect('the edited one in a new preview', again.vouchers.map(v => `${v.id} ${v.version}`).join(), `${second.id} ${second.version + 1}`);
  assertNoProblems(wrong);
  return 'three of eight drafts were approvable, with their amount in rials; the edited one stayed, and the five others were refused by the approval as the preview said';
}
