import { and, eq, gt } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { activityLogs, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { LOCKED_PERIOD_HEADER, LOCKED_PERIOD_PERMISSION, encodeLockedPeriodReason } from '../../lib/accounting/accountingLock.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { money } from '../../lib/money.js';
import { changeAccountingLock } from '../../services/accounting/accountingLock.service.js';
import { FiscalYearService } from '../../services/accounting/fiscalYear.service.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import type { TestCaseResult } from '../types.js';
import {
  type ShouldRun, accountIdsByCode, assertNoProblems, inFiscalSandbox, postApproved, runCase, sandboxAdminClient, sandboxClientWith,
} from './fiscalClosingTests.js';

const LOCK = '/api/accounting/lock';
const VOUCHERS = '/api/accounting/vouchers';
/** the last locked day of these scenarios, a day before it and the day after it */
const LOCKED_TO = '2026-05-21';
const INSIDE = '2026-05-10';
const AFTER = '2026-05-22';

type Answer = { status: number; body: { code?: string } };

const dayBefore = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Collects what differs from the expected answers of one scenario */
function answers(problems: string[]) {
  return (label: string, res: Answer, status: number, code?: string): void => {
    if (res.status === status && (!code || res.body?.code === code)) return;
    problems.push(`${label}: ${res.status} ${JSON.stringify(res.body).slice(0, 260)}, expected ${status}${code ? ` ${code}` : ''}`);
  };
}

async function voucherBodies() {
  const acc = await accountIdsByCode('6003', '1001');
  return (date: string, description = 'office rent') => ({
    date, voucherType: 'general', description,
    items: [
      { accountId: acc['6003'], debit: 5_000_000, credit: 0, description },
      { accountId: acc['1001'], debit: 0, credit: 5_000_000, description },
    ],
  });
}

const lockAudit = () => orm.select().from(activityLogs).where(eq(activityLogs.entity, 'تاریخ قفل حساب‌ها')).orderBy(activityLogs.id);

/** The lock date of the accounts: who moves it, what it refuses, and the write with a reason. */
export async function runAccountingLockTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const datesId = 'reg_accounting_lock_dates_v12';
  if (shouldRun(datesId, 'accounting', 'lock', 'fiscal', 'package7')) {
    await runCase(results, datesId, 'v12: up to the lock date nothing is recorded, changed or approved in the books, a holder of the permission still writes there with a reason that is kept, and the day moves back only with a reason', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const expect = answers(problems);
      const voucher = await voucherBodies();
      const admin = await sandboxAdminClient();
      const today = await businessTodayIsoDate();
      const read = async () => (await admin.get(LOCK)).body as { lockDate: string | null; version: number };

      // 1) it starts empty, and only a holder of the closing permission sets it
      const first = await read();
      if (first?.lockDate !== null || first?.version !== 1) problems.push(`the lock starts as ${JSON.stringify(first)}`);
      const viewer = await sandboxClientWith(['accounting.view', 'accounting.vouchers']);
      expect('locking without the permission', await viewer.put(LOCK, { lockDate: LOCKED_TO, version: 1 }), 403);
      const closer = await sandboxClientWith(['accounting.view', 'accounting.fiscal_close']);
      expect('locking today', await closer.put(LOCK, { lockDate: today, version: 1 }), 422, 'ACCOUNTING_LOCK_NOT_PAST');

      // 2) not while a draft of those days waits; the answer names it
      const waiting = await viewer.post(VOUCHERS, voucher(INSIDE, 'waits for its approval'));
      expect('a draft before the lock', waiting, 201);
      const refused = await closer.put(LOCK, { lockDate: LOCKED_TO, version: 1 });
      expect('locking over a draft', refused, 409, 'ACCOUNTING_LOCK_HAS_DRAFTS');
      if (refused.body?.details?.count !== 1 || refused.body?.details?.drafts?.[0]?.id !== waiting.body.id) problems.push(`the drafts named: ${JSON.stringify(refused.body?.details)}`);
      expect('approving it', await admin.post(`${VOUCHERS}/${waiting.body.id}/finalize`, {}), 200);
      const later = await viewer.post(VOUCHERS, voucher(AFTER, 'the day after'));
      expect('a draft after the lock', later, 201);
      expect('locking', await closer.put(LOCK, { lockDate: LOCKED_TO, version: 1 }), 200);
      expect('locking from an old page', await closer.put(LOCK, { lockDate: '2026-05-25', version: 1 }), 409, 'OCC_CONFLICT');

      // 3) nothing is written up to that day: a new voucher, an edit into it, a deletion, a receipt of money
      expect('a voucher on the last locked day', await viewer.post(VOUCHERS, voucher(LOCKED_TO)), 409, 'ACCOUNTS_LOCKED');
      const locked = await viewer.post(VOUCHERS, voucher(INSIDE));
      expect('a voucher on a locked day', locked, 409, 'ACCOUNTS_LOCKED');
      if (locked.body?.details?.lockDate !== LOCKED_TO) problems.push(`the refusal names ${JSON.stringify(locked.body?.details)}`);
      expect('a voucher on the day after', await viewer.post(VOUCHERS, voucher(AFTER)), 201);
      expect('moving a draft into the locked days', await viewer.put(`${VOUCHERS}/${later.body.id}`, { ...voucher(INSIDE), version: later.body.version }), 409, 'ACCOUNTS_LOCKED');
      expect('a reversal dated on a locked day', await admin.post(`${VOUCHERS}/${waiting.body.id}/reverse`, { date: INSIDE, reason: 'wrong' }), 409, 'ACCOUNTS_LOCKED');
      expect('a reversal dated today', await admin.post(`${VOUCHERS}/${waiting.body.id}/reverse`, { reason: 'wrong' }), 201);

      // 4) the permission alone, or the reason alone, is not enough; both write it and leave their trace
      const reason = 'قبض اجاره دیر رسید';
      const holder = await sandboxClientWith(['accounting.view', 'accounting.vouchers', LOCKED_PERIOD_PERMISSION]);
      expect('the permission without a reason', await holder.post(VOUCHERS, voucher(INSIDE)), 409, 'ACCOUNTS_LOCKED');
      expect('a reason without the permission', await viewer.post(VOUCHERS, voucher(INSIDE)).set(LOCKED_PERIOD_HEADER, encodeLockedPeriodReason(reason)), 409, 'ACCOUNTS_LOCKED');
      const before = (await lockAudit()).length;
      const written = await holder.post(VOUCHERS, voucher(INSIDE)).set(LOCKED_PERIOD_HEADER, encodeLockedPeriodReason(reason));
      expect('a voucher with permission and reason', written, 201);
      const trace = (await lockAudit()).slice(before);
      if (trace.length !== 1 || trace[0].userId !== holder.userId || !String(trace[0].description).includes(reason)
        || (trace[0].details as { request?: string })?.request !== `POST ${VOUCHERS}`) problems.push(`its trace: ${JSON.stringify(trace)}`);

      // 5) a draft of a locked day stays there: no edit, no other day, no deletion
      const draft = `${VOUCHERS}/${written.body.id}`;
      expect('moving a draft out of the locked days', await viewer.put(draft, { ...voucher(AFTER), version: written.body.version }), 409, 'ACCOUNTS_LOCKED');
      expect('editing a draft of a locked day', await viewer.put(draft, { ...voucher(INSIDE, 'another text'), version: written.body.version }), 409, 'ACCOUNTS_LOCKED');
      expect('deleting the locked draft', await viewer.del(draft), 409, 'ACCOUNTS_LOCKED');

      // 6) a list of vouchers: who may write there is asked for one reason before anything of it is approved; for the
      // others the locked one stays with its reason and the rest is approved
      const ids = [later.body.id, written.body.id];
      const asked = await admin.post(`${VOUCHERS}/batch-approve`, { ids });
      expect('approving a list with the permission and no reason', asked, 409, 'ACCOUNTS_LOCKED');
      if (!String(asked.body?.error).includes(`«${toPersianDigits(written.body.voucherNumber)}»`) || Number(asked.body?.details?.voucherNumber) !== Number(written.body.voucherNumber)) {
        problems.push(`the question names no voucher: ${asked.body?.error} ${JSON.stringify(asked.body?.details)}`);
      }
      const [{ status }] = await orm.select({ status: journalVouchers.status }).from(journalVouchers).where(eq(journalVouchers.id, later.body.id));
      if (status !== 'draft') problems.push(`a list that asks for a reason left the first voucher ${status}`);
      const approver = await sandboxClientWith(['accounting.view', 'accounting.vouchers', 'accounting.vouchers_approve']);
      const both = await approver.post(`${VOUCHERS}/batch-approve`, { ids });
      expect('approving a list', both, 200);
      if (both.body?.approvedCount !== 1 || both.body?.refused?.[0]?.id !== written.body.id) problems.push(`approving a list gave ${JSON.stringify(both.body)}`);
      const rest = await admin.post(`${VOUCHERS}/batch-approve`, { ids: [written.body.id] }).set(LOCKED_PERIOD_HEADER, encodeLockedPeriodReason(reason));
      if (rest.body?.approvedCount !== 1) problems.push(`approving the locked one with a reason gave ${JSON.stringify(rest.body)}`);

      // a voucher that cannot be finalized anyway asks nothing and leaves no line of an exception
      await orm.update(journalVouchers).set({ totalDebit: money(4_000_000) }).where(eq(journalVouchers.id, written.body.id));
      await orm.update(journalVoucherItems).set({ debit: money(4_000_000) }).where(and(eq(journalVoucherItems.voucherId, written.body.id), gt(journalVoucherItems.debit, money(0))));
      const traces = (await lockAudit()).length;
      for (const why of ['', reason]) {
        const req = admin.post(`${VOUCHERS}/batch-finalize`, { ids: [written.body.id] });
        const unbalanced = await (why ? req.set(LOCKED_PERIOD_HEADER, encodeLockedPeriodReason(why)) : req);
        if (unbalanced.status !== 200 || unbalanced.body?.refused?.[0]?.id !== written.body.id) problems.push(`finalizing an unbalanced voucher gave ${unbalanced.status} ${JSON.stringify(unbalanced.body)}`);
      }
      const alone = await admin.post(`${VOUCHERS}/${written.body.id}/finalize`, {});
      if (alone.body?.code === 'ACCOUNTS_LOCKED' || alone.status < 400) problems.push(`finalizing it alone gave ${alone.status} ${alone.body?.code}`);
      if ((await lockAudit()).length !== traces) problems.push('a voucher that was not finalized left a line of an exception');

      // 7) back or off: the reopening permission and a reason
      const now = await read();
      const reopener = await sandboxClientWith(['accounting.view', 'accounting.vouchers', 'accounting.fiscal_reopen']);
      expect('taking it off with the closing permission', await closer.put(LOCK, { lockDate: null, reason, version: now.version }), 403, 'ACCOUNTING_LOCK_FORBIDDEN');
      expect('moving it back without a reason', await reopener.put(LOCK, { lockDate: '2026-04-20', version: now.version }), 422, 'ACCOUNTING_LOCK_REASON_REQUIRED');
      expect('moving it forward with the reopening permission', await reopener.put(LOCK, { lockDate: dayBefore(today), version: now.version }), 403, 'ACCOUNTING_LOCK_FORBIDDEN');
      expect('moving it back', await reopener.put(LOCK, { lockDate: '2026-04-20', reason, version: now.version }), 200);
      expect('a voucher on a day opened again', await viewer.post(VOUCHERS, voucher(INSIDE)), 201);
      expect('taking it off', await reopener.put(LOCK, { lockDate: null, reason, version: now.version + 1 }), 200);
      const last = await read();
      if (last.lockDate !== null || last.version !== now.version + 2) problems.push(`the lock taken off reads ${JSON.stringify(last)}`);
      const moves = (await lockAudit()).filter(a => (a.details as { before?: unknown })?.before !== undefined);
      if (moves.length !== 3 || !moves.slice(1).every(a => String(a.description).includes(reason))) problems.push(`moves in the history: ${JSON.stringify(moves.map(m => m.description))}`);
      assertNoProblems(problems);
      return 'the locked days refuse every write without a permission and a reason, and each exception is kept';
    }));
  }

  const yearId = 'reg_accounting_lock_year_end_v12';
  if (shouldRun(yearId, 'accounting', 'lock', 'fiscal', 'closing', 'package7')) {
    await runCase(results, yearId, 'v12: a year is closed and reopened while its days are locked, and a lock waits for a voucher that is being written', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const acc = await accountIdsByCode('1001', '4001', '5001');
      await postApproved('2016-05-01', acc['1001'], acc['4001'], 10_000, 'capital 1395');
      await postApproved('2016-06-01', acc['1001'], acc['5001'], 4_000, 'sale 1395');
      const by = { username: 'reg', mayLock: true, mayUnlock: true };
      let lock = await changeAccountingLock({ lockDate: '2018-01-10', version: 1 }, by);
      const admin = await sandboxAdminClient();
      const closed = await FiscalYearService.executeFiscalYearClosing({ year: 1395, createOpeningVoucher: true, username: 'reg' })
        .catch((err: Error) => { problems.push(`closing a locked year: ${err.message}`); return null; });
      if (closed) answers(problems)('reopening a locked year', await admin.post('/api/accounting/fiscal-closing/reopen', { year: 1395, reason: 'late sale' }), 200);

      // a voucher that is still being written when the lock moves: the lock waits, then finds the draft
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      let written!: () => void;
      const ready = new Promise<void>(resolve => { written = resolve; });
      const writing = orm.transaction(async (tx) => {
        await VoucherService.createJournalVoucher({
          date: INSIDE, voucherType: 'general', status: 'draft', description: 'slow voucher', referenceModule: 'manual',
          items: [{ accountId: acc['1001'], debit: 10, credit: 0 }, { accountId: acc['5001'], debit: 0, credit: 10 }],
        }, tx);
        written();
        await gate;
      });
      await ready;
      let settled = false;
      const locking = changeAccountingLock({ lockDate: LOCKED_TO, version: lock.version }, by)
        .then(() => 'locked', (err: { code?: string }) => String(err.code)).finally(() => { settled = true; });
      await new Promise(resolve => setTimeout(resolve, 400));
      if (settled) problems.push('the lock did not wait for the voucher that was being written');
      release();
      await writing;
      const outcome = await locking;
      if (outcome !== 'ACCOUNTING_LOCK_HAS_DRAFTS') problems.push(`the lock over a voucher just written gave ${outcome}`);
      const [draft] = await orm.select().from(journalVouchers).where(and(eq(journalVouchers.description, 'slow voucher'), eq(journalVouchers.isDeleted, 0)));
      await VoucherService.deleteJournalVoucher(draft.id);
      lock = await changeAccountingLock({ lockDate: LOCKED_TO, version: lock.version }, by);
      if (lock.lockDate !== LOCKED_TO) problems.push(`the lock reads ${lock.lockDate}`);
      assertNoProblems(problems);
      return 'closing and reopening pass a lock, and no voucher slips in under it';
    }));
  }

  return results;
}
