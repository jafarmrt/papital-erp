import { desc, eq, inArray, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { accountingLock, activityLogs, fiscalPeriods, journalVouchers, notifications } from '../../db/schema.js';
import { DRAFT_NUMBERING_CHANGED, type DraftNumberingPreview } from '../../lib/accounting/draftNumbering.js';
import { money } from '../../lib/money.js';
import { workflowRejectedNotice } from '../../lib/notifications/notificationNotices.js';
import { createTestVoucher } from '../fixtures/factories.js';
import type { TestCaseResult } from '../types.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase } from './fiscalClosingTests.js';
import { clientWith } from './voucherApprovalDutiesTests.js';

const ID = 'reg_draft_voucher_numbering_v12';

/**
 * v12: the drafts share out their own numbers again by date. Numbers of approved and deleted vouchers and of drafts on a locked day,
 * in a closed year or named by another voucher or a notice stay, the preview writes nothing, and a plan that changed since the
 * preview, or while the run waited for a voucher, is not run.
 */
export async function runDraftNumberingTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  if (!shouldRun(ID, 'v12', 'vouchers', 'draft_numbering')) return results;
  await runCase(results, ID, 'v12: draft vouchers share out their own numbers by date after a preview; approved, deleted, closed and named ones keep theirs, and a changed plan is refused', () => inFiscalSandbox(body));
  return results;
}

const URL = '/api/accounting/vouchers/draft-numbering';

async function body(): Promise<string> {
  const wrong: string[] = [];
  const accountant = await clientWith(['accounting.view', 'accounting.vouchers', 'accounting.vouchers_approve']);
  const recorder = await clientWith(['accounting.view', 'accounting.vouchers']);
  const make = async (voucherNumber: number, date: string, extra: Partial<typeof journalVouchers.$inferInsert> = {}) =>
    (await createTestVoucher({ voucherNumber, date, status: 'draft', totalDebit: money(voucherNumber), totalCredit: money(voucherNumber), ...extra })).voucher as { id: number };
  await orm.insert(accountingLock).values({ id: 1, lockDate: '2026-04-30' }).onConflictDoUpdate({ target: accountingLock.id, set: { lockDate: '2026-04-30' } });

  const autumn = await make(101, '2026-10-05');
  const approved = await make(102, '2026-09-01', { status: 'approved' });
  const spring = await make(103, '2026-05-02');
  const lockedDay = await make(104, '2026-04-10');
  // drafts of one day keep the order of their numbers, here the other way round than their ids
  const sameDay = await make(106, '2026-07-01');
  const summer = await make(105, '2026-07-01');
  const deleted = await make(107, '2026-05-01', { isDeleted: 1 });
  const referenced = await make(108, '2026-05-03');
  const reversal = await make(109, '2026-11-01', { status: 'approved', referenceId: referenced.id, referenceNumber: 'REV-V108' });
  const deletedReversalOf = await make(112, '2026-05-04');
  await make(113, '2026-05-04', { isDeleted: 1, referenceId: deletedReversalOf.id, referenceNumber: 'REV-V112' });
  const inNotice = await make(114, '2026-05-05');
  const notice = workflowRejectedNotice({ entityLabel: 'سند حسابداری', reference: '114', reason: 'x' });
  await orm.insert(notifications).values({ userId: accountant.userId, type: 'workflow_rejected', ...notice });
  const closedYear = await make(115, '2027-06-01');
  await orm.insert(fiscalPeriods).values({ fiscalYear: 1406, status: 'closed' }).onConflictDoUpdate({ target: fiscalPeriods.fiscalYear, set: { status: 'closed' } });
  const all = { autumn, approved, spring, lockedDay, summer, sameDay, deleted, referenced, reversal, deletedReversalOf, inNotice, closedYear };
  const ids = Object.values(all).map(v => v.id);
  const numbers = async () => {
    const rows = await orm.select({ id: journalVouchers.id, n: journalVouchers.voucherNumber }).from(journalVouchers).where(inArray(journalVouchers.id, ids));
    return Object.entries(all).map(([name, v]) => `${name} ${rows.find(r => r.id === v.id)?.n}`).join(', ');
  };
  const rest = async () => JSON.stringify((await orm.execute(sql`SELECT id, date, status, total_debit, reference_number, version FROM journal_vouchers ORDER BY id`)).rows);
  const next = async () => Number((await orm.execute(sql`SELECT last_value FROM journal_voucher_number_seq`)).rows[0].last_value);
  const expect = (label: string, got: unknown, expected: unknown) => { if (String(got) !== String(expected)) wrong.push(`${label}: got ${String(got)}, expected ${String(expected)}`); };
  const [numbersWas, restWas, nextWas] = [await numbers(), await rest(), await next()];

  const preview = async (): Promise<DraftNumberingPreview> => {
    const res = await accountant.get(URL);
    if (res.status !== 200) throw new Error(`the preview answered ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    return res.body as DraftNumberingPreview;
  };
  const plan = await preview();
  expect('plan', `${plan.drafts} drafts, ${plan.moved} moved, ${plan.confirmed} confirmed, ${plan.kept.closedDay} closed, ${plan.kept.named} named`, '4 drafts, 4 moved, 2 confirmed, 2 closed, 3 named');
  expect('sample', plan.sample.map(c => `${c.from}>${c.to}`).join(), '103>101,105>103,106>105,101>106');
  expect('numbers after the preview', await numbers(), numbersWas);
  expect('without the approval key', `${(await recorder.get(URL)).status} ${(await recorder.post(URL, { fingerprint: plan.fingerprint })).status}`, '403 403');
  expect('without a preview', (await accountant.post(URL, {})).status, 400);

  // a draft recorded after the preview changes the plan
  const late = await make(110, '2026-06-01');
  const stale = await accountant.post(URL, { fingerprint: plan.fingerprint });
  expect('a changed plan', `${stale.status} ${(stale.body as { code?: string }).code}`, `409 ${DRAFT_NUMBERING_CHANGED}`);
  expect('numbers after the refusal', await numbers(), numbersWas);
  await orm.update(journalVouchers).set({ isDeleted: 1 }).where(eq(journalVouchers.id, late.id));

  // an approval in progress: the run waits for its row, then finds another plan
  const seen = (await preview()).fingerprint;
  const waiting = await orm.transaction(async (tx) => {
    await tx.update(journalVouchers).set({ status: 'approved' }).where(eq(journalVouchers.id, spring.id));
    const answer = accountant.post(URL, { fingerprint: seen });
    const first = await Promise.race([answer.then(() => 'answered'), new Promise<string>(resolve => setTimeout(() => resolve('waits'), 700))]);
    expect('during an approval', first, 'waits');
    return { answer };
  });
  expect('after that approval', (await waiting.answer).status, 409);
  expect('numbers after that refusal', await numbers(), numbersWas);
  await orm.update(journalVouchers).set({ status: 'draft' }).where(eq(journalVouchers.id, spring.id));

  const run = await accountant.post(URL, { fingerprint: (await preview()).fingerprint });
  expect('run', `${run.status} ${(run.body as { moved?: number }).moved}`, '200 4');
  expect('numbers after the run', await numbers(), 'autumn 106, approved 102, spring 101, lockedDay 104, summer 103, sameDay 105, deleted 107, referenced 108, reversal 109, deletedReversalOf 112, inNotice 114, closedYear 115');
  await orm.delete(journalVouchers).where(eq(journalVouchers.id, late.id));
  expect('everything else', await rest(), restWas);
  expect('the sequence', await next(), nextWas);
  const [log] = await orm.select({ details: activityLogs.details, userId: activityLogs.userId }).from(activityLogs).where(eq(activityLogs.entityId, 'draft-numbering')).orderBy(desc(activityLogs.id)).limit(1);
  const logged = (log?.details as { changes?: Array<{ id: number; from: number; to: number }> } | undefined)?.changes ?? [];
  expect('the log', `${log?.userId} ${logged.map(c => `${c.id}:${c.from}>${c.to}`).join()}`, `${accountant.userId} ${spring.id}:103>101,${summer.id}:105>103,${sameDay.id}:106>105,${autumn.id}:101>106`);
  const after = await preview();
  expect('a second preview', `${after.moved} ${after.sample.length}`, '0 0');
  assertNoProblems(wrong);
  return 'four drafts took each other\'s numbers by date; the approved, deleted, closed and named vouchers, every other column and the number sequence stayed, and the log keeps each old and new number';
}
