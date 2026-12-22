import type { Request } from 'express';
import { TransactionRollbackError, eq, inArray, like, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { notifications, personnel, pieceworkPayrolls, roles, users } from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { ACCOUNT_CLOSE_UNTICK } from '../../lib/personnel/personnelAccountClose.js';
import { PERSONNEL_DETAIL_COLUMNS } from '../../services/personnel/personnelList.js';
import { closeLeaverAccount } from '../../services/personnel/personnelAccountClose.js';
import { SYSTEM_ADMIN_ROLE, lockSystemAdminSet } from '../../services/users/lastAdminGuard.js';
import { TestCaseResult } from '../types.js';
import { deleteTestRoles } from '../fixtures/roleCleanup.js';
import { personnelVersion } from '../fixtures/personnelVersion.js';
import { runCase, type Harness, type Session, type ShouldRun } from './workflowTestHarness.js';

/** Full review, package 1: the sign-in account of a person whose employment ends, over the real routes with real sessions */

const ENDED = 'قطع همکاری';
const codeOf = (res: { body?: { code?: unknown; error?: { code?: unknown } } }): string => String(res.body?.code ?? res.body?.error?.code ?? '');

interface People {
  add(label: string, userId: number | null, fields?: object): Promise<number>;
  end(id: number, fields: object, session?: Session): Promise<{ status: number; body: Record<string, unknown> }>;
  isOpen(userId: number): Promise<boolean>;
  statusOf(id: number): Promise<string>;
  accountStateOf(id: number): Promise<unknown>;
  cleanup(): Promise<void>;
}

function peopleOf(h: Harness): People {
  const ids: number[] = [];
  const names = (label: string) => ({ firstName: label, lastName: `پایان همکاری ${h.tag}` });
  return {
    async add(label, userId, fields = {}) {
      const res = await h.post('/api/personnel', { ...names(label), userId, ...fields });
      if (res.status !== 201) throw new Error(`creating a person returned ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
      ids.push(Number(res.body.id));
      return Number(res.body.id);
    },
    end: async (id, fields, session) => h.put(`/api/personnel/${id}`, { ...names('پرسنل'), version: await personnelVersion(id), ...fields }, session),
    isOpen: async userId => (await h.q('SELECT 1 FROM users WHERE id = $1 AND is_deleted = 0', [userId])).length === 1,
    statusOf: async id => String((await h.q('SELECT employment_status FROM personnel WHERE id = $1', [id]))[0]?.employment_status),
    accountStateOf: async id => (await h.get(`/api/personnel/${id}`)).body?.accountState,
    cleanup: async () => { if (ids.length > 0) await orm.delete(personnel).where(inArray(personnel.id, ids)); },
  };
}

/** until a request of this database waits for a lock (the advisory lock of the admin set, or any), at most five seconds */
async function waitForWaiter(h: Harness, kind: 'advisory' | 'any'): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if ((await h.q(`SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE NOT l.granted AND a.datname = current_database() AND ($1 = 'any' OR l.locktype = $1)`, [kind])).length > 0) return;
    await new Promise(resolve => { setTimeout(resolve, 50); });
  }
  throw new Error('no request came to wait for the lock');
}

async function deleteTestAccounts(prefix: string): Promise<void> {
  const mine = like(users.username, `${prefix}%`);
  await orm.delete(notifications).where(inArray(notifications.userId, orm.select({ id: users.id }).from(users).where(mine)));
  await orm.delete(users).where(mine);
}

export async function runLeaverAccountTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  if (shouldRun('sec_leaver_account_close', 'security', 'personnel', 'users', 'full-review')) {
    await runCase(results, {
      id: 'sec_leaver_account_close',
      name: 'Ending a person\'s employment, or deleting the file, closes the linked sign-in account when asked, under the rules of the users page',
      details: 'closeUserAccount on PUT (true) and DELETE (the account id) /personnel/:id closes the account in the same transaction and its open session stops at once, also on a route that trusts the account cache; without the flag the account stays; without users.manage it is 403 PERSONNEL_ACCOUNT_CLOSE_FORBIDDEN, for another status 422, for one\'s own account 409, for a stronger account or a system admin 403; a stale version, a wrong date, an open balance or a changed link refuses the close with the save; a closed or missing account is no error',
    }, async (h, wrong) => {
      const { createTestRole, createTestUser } = await import('../fixtures/factories.js');
      const { loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
      const prefix = `leaver_${h.tag}`;
      const people = peopleOf(h);
      try {
        const weak = await createTestRole({ code: `${prefix}_weak`, permissions: ['customers.view'] });
        const strong = await createTestRole({ code: `${prefix}_strong`, permissions: ['customers.view', 'accounting.vouchers'] });
        const hr = await h.sessionWith(['personnel.manage', 'personnel.view', 'customers.view']);
        const manager = await h.sessionWith(['personnel.manage', 'personnel.view', 'users.manage', 'customers.view']);
        let n = 0;
        const account = (role: string) => createTestUser({ username: `${prefix}_${n += 1}`, role });
        // a route behind the account cache: only the dropped cache ends the session at once there
        const cached = (s: Session) => h.get('/api/users/list-simple', s);
        const stillSignedIn = async (s: Session, who: string) => {
          const res = await cached(s);
          if (res.status !== 200) throw new Error(`the session of ${who} returned ${res.status} before the close`);
        };
        const signedOut = async (s: Session, who: string) => {
          const res = await cached(s);
          if (res.status !== 401) wrong.push(`the open session of ${who} returned ${res.status} after the close, not 401`);
        };

        // 1) the end of employment closes the account and its session
        const first = await account(weak.code);
        const session = await loginTestUserWithSession(h.app as never, first.username);
        await stillSignedIn(session, 'the first employee');
        const p1 = await people.add('یک', first.id);
        if (await people.accountStateOf(p1) !== 'open') wrong.push(`the file of a live account reads ${String(await people.accountStateOf(p1))}`);
        const kept = await people.end(p1, { employmentStatus: ENDED }, manager);
        if (kept.status !== 200 || !(await people.isOpen(first.id))) wrong.push(`ending the employment without the flag returned ${kept.status} or closed the account`);
        const closed = await people.end(p1, { employmentStatus: ENDED, closeUserAccount: true }, manager);
        if (closed.status !== 200 || closed.body.closedAccount !== first.username) wrong.push(`closing with the end of employment returned ${closed.status} ${JSON.stringify(closed.body).slice(0, 160)}`);
        if (await people.isOpen(first.id) || await people.accountStateOf(p1) !== 'closed') wrong.push('the account stayed open after the asked close, or the file does not say it is closed');
        await signedOut(session, 'the first employee');
        const [audit] = await h.q(`SELECT details FROM activity_logs WHERE entity = 'کاربران سیستم' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [String(first.id)]);
        const details = typeof audit?.details === 'string' ? JSON.parse(audit.details) : audit?.details;
        if (details?.closedWith?.personnelId !== p1) wrong.push(`the audit row does not name the person: ${JSON.stringify(details ?? null).slice(0, 200)}`);
        const again = await people.end(p1, { employmentStatus: ENDED, closeUserAccount: true }, manager);
        if (again.status !== 200 || again.body.closedAccount !== null) wrong.push(`closing a closed account returned ${again.status} ${String(again.body.closedAccount)}`);
        const p0 = await people.add('بی حساب', null);
        const none = await people.end(p0, { employmentStatus: ENDED, closeUserAccount: true }, manager);
        if (none.status !== 200 || none.body.closedAccount !== null) wrong.push(`closing for a person without an account returned ${none.status}`);

        // 2) refusals: nothing of the save is kept
        const second = await account(weak.code);
        const p2 = await people.add('دو', second.id);
        const byHr = await people.end(p2, { employmentStatus: ENDED, closeUserAccount: true }, hr);
        if (byHr.status !== 403 || codeOf(byHr) !== 'PERSONNEL_ACCOUNT_CLOSE_FORBIDDEN') wrong.push(`closing without users.manage returned ${byHr.status} ${codeOf(byHr)}`);
        const active = await people.end(p2, { employmentStatus: 'مرخصی', closeUserAccount: true }, manager);
        if (active.status !== 422) wrong.push(`closing for a person on leave returned ${active.status}, not 422`);
        if (await people.statusOf(p2) !== 'فعال' || !(await people.isOpen(second.id))) wrong.push('a refused close changed the person or the account');
        const strongUser = await account(strong.code);
        const p3 = await people.add('سه', strongUser.id);
        const beyond = await people.end(p3, { employmentStatus: ENDED, closeUserAccount: true }, manager);
        if (beyond.status !== 403 || codeOf(beyond) !== 'GRANT_BEYOND_OWN_PERMISSIONS' || !JSON.stringify(beyond.body).includes(ACCOUNT_CLOSE_UNTICK)) wrong.push(`closing a stronger account returned ${beyond.status} ${codeOf(beyond)}`);
        if (await people.statusOf(p3) !== 'فعال' || !(await people.isOpen(strongUser.id))) wrong.push('a refused close of a stronger account was half saved');
        const p4 = await people.add('خود', manager.userId);
        const own = await people.end(p4, { employmentStatus: ENDED, closeUserAccount: true }, manager);
        if (own.status !== 409 || !(await people.isOpen(manager.userId))) wrong.push(`closing one's own account returned ${own.status}, not 409`);

        const admin = await account(SYSTEM_ADMIN_ROLE);
        const p6 = await people.add('شش', admin.id);
        const adminByEdit = await people.end(p6, { employmentStatus: ENDED, closeUserAccount: true }, manager);
        const adminByDelete = await h.del(`/api/personnel/${p6}?closeUserAccount=${admin.id}`, manager);
        if (adminByEdit.status !== 403 || adminByDelete.status !== 403 || !(await people.isOpen(admin.id))) wrong.push(`closing an admin's account returned ${adminByEdit.status} and ${adminByDelete.status}, not 403`);
        const stale = await people.end(p2, { version: 999, employmentStatus: ENDED, closeUserAccount: true }, manager);
        const badDate = await people.end(p2, { employmentStatus: ENDED, endDate: '1405/13/45', closeUserAccount: true }, manager);
        if (stale.status !== 409 || badDate.status !== 422 || !(await people.isOpen(second.id))) wrong.push(`a stale version returned ${stale.status} and a wrong date ${badDate.status}, or the account closed with the refused save`);

        // 3) the link is taken off in the same save: the account that was linked closes
        const fourth = await account(weak.code);
        const p7 = await people.add('هفت', fourth.id);
        const unlinked = await people.end(p7, { employmentStatus: ENDED, userId: null, closeUserAccount: true }, manager);
        if (unlinked.status !== 200 || unlinked.body.closedAccount !== fourth.username || await people.isOpen(fourth.id)) wrong.push(`unlinking and closing in one save returned ${unlinked.status} ${String(unlinked.body.closedAccount)}`);

        // 4) deleting the file
        const close = `/api/personnel/${p2}?closeUserAccount=${second.id}`;
        const secondSession = await loginTestUserWithSession(h.app as never, second.username);
        await stillSignedIn(secondSession, 'the second employee');
        const hrDelete = await h.del(close, hr);
        if (hrDelete.status !== 403) wrong.push(`deleting with the close without users.manage returned ${hrDelete.status}, not 403`);
        const other = await h.del(`/api/personnel/${p2}?closeUserAccount=${strongUser.id}`, manager);
        if (other.status !== 409 || codeOf(other) !== 'PERSONNEL_ACCOUNT_CHANGED') wrong.push(`deleting with another account's id returned ${other.status} ${codeOf(other)}`);
        const [log] = await orm.insert(pieceworkPayrolls).values({ payrollNumber: `LV-${h.tag}`, personnelId: p2, startDate: '2026-09-23', endDate: '2026-10-22', title: 'فیش باز', netPayable: money(1000), status: 'draft' }).returning({ id: pieceworkPayrolls.id });
        const open = await h.del(close, manager);
        await orm.delete(pieceworkPayrolls).where(eq(pieceworkPayrolls.id, log.id));
        if (open.status !== 409 || !JSON.stringify(open.body).includes('PERSONNEL_HAS_OPEN_ITEMS') || !(await people.isOpen(second.id))) wrong.push(`deleting a file with an open payslip returned ${open.status} ${codeOf(open)} or closed the account`);
        const deleted = await h.del(close, manager);
        await signedOut(secondSession, 'the second employee');
        if (deleted.status !== 200 || deleted.body.closedAccount !== second.username || await people.isOpen(second.id)) wrong.push(`deleting the file with the close returned ${deleted.status} ${JSON.stringify(deleted.body).slice(0, 160)}`);
        const third = await account(weak.code);
        const p5 = await people.add('پنج', third.id);
        const plain = await h.del(`/api/personnel/${p5}`, hr);
        if (plain.status !== 200 || !(await people.isOpen(third.id))) wrong.push(`deleting the file alone returned ${plain.status} or closed the account`);

        // 5) a save of the person that writes a notice to the account goes on beside a close that holds the account
        const sixth = await account(weak.code);
        const p9 = await people.add('نه', sixth.id);
        const asAdmin = { user: { id: 0, role: SYSTEM_ADMIN_ROLE }, headers: {} } as unknown as Request;
        let beside: Promise<number> | undefined;
        await orm.transaction(async tx => {
          await closeLeaverAccount(tx, asAdmin, sixth.id, { personnelId: p9, personnelName: 'نه', event: 'employment_ended' });
          beside = people.end(p9, { userId: null }).then(r => r.status);
          await Promise.race([beside, waitForWaiter(h, 'any')]);
          await tx.select({ id: personnel.id }).from(personnel).where(eq(personnel.id, p9)).for('update');
          tx.rollback();
        }).catch((err: unknown) => { if (!(err instanceof TransactionRollbackError)) wrong.push(`the close beside a save of the person failed: ${err instanceof Error ? err.message : String(err)}`); });
        const besideStatus = await beside;
        await orm.update(personnel).set({ userId: sixth.id }).where(eq(personnel.id, p9));
        if (besideStatus !== 200) wrong.push(`a save of the person beside a close returned ${besideStatus}, not 200`);

        // 6) an old database where another live file has the same account: the row says so, and the page leaves the account alone
        await orm.transaction(async tx => {
          await tx.execute(sql`DROP INDEX IF EXISTS uq_personnel_user_active`);
          await tx.insert(personnel).values({ fullName: `پروندهٔ دوم ${h.tag}`, userId: sixth.id });
          const [row] = await tx.select({ state: PERSONNEL_DETAIL_COLUMNS.accountState }).from(personnel).leftJoin(users, eq(personnel.userId, users.id)).where(eq(personnel.id, p9));
          if (row?.state !== 'shared') wrong.push(`an account of two live files reads ${String(row?.state)}, not shared`);
          tx.rollback();
        }).catch((err: unknown) => { if (!(err instanceof TransactionRollbackError)) throw err; });

        // 7) the users page closes the account while this save waits behind the account locks: the save goes on
        const seventh = await account(weak.code);
        const p10 = await people.add('ده', seventh.id);
        let waitingSave: ReturnType<People['end']> | undefined;
        await orm.transaction(async tx => {
          await lockSystemAdminSet(tx);
          waitingSave = people.end(p10, { employmentStatus: ENDED, closeUserAccount: true }, manager);
          await waitForWaiter(h, 'advisory');
          await tx.update(users).set({ isDeleted: 1 }).where(eq(users.id, seventh.id));
        });
        const beaten = await waitingSave;
        if (beaten?.status !== 200 || beaten.body.closedAccount !== null || await people.statusOf(p10) !== ENDED) wrong.push(`a save beaten to the close returned ${beaten?.status} ${JSON.stringify(beaten?.body).slice(0, 120)}`);

        // 8) the file is deleted by someone else while this delete waits behind the account locks: nothing closes
        const fifth = await account(weak.code);
        const p8 = await people.add('هشت', fifth.id);
        let late: Promise<{ status: number }> | undefined;
        await orm.transaction(async tx => {
          await lockSystemAdminSet(tx);
          late = h.del(`/api/personnel/${p8}?closeUserAccount=${fifth.id}`, manager).then(r => ({ status: r.status }));
          await waitForWaiter(h, 'advisory');
          await tx.update(personnel).set({ isDeleted: 1 }).where(eq(personnel.id, p8));
        });
        const lateAnswer = await late;
        if (lateAnswer?.status !== 404 || !(await people.isOpen(fifth.id))) wrong.push(`a delete that lost the race returned ${lateAnswer?.status} or closed the account`);
      } finally {
        await people.cleanup();
        await deleteTestAccounts(prefix);
        await deleteTestRoles(like(roles.code, `${prefix}%`));
      }
    });
  }

  if (shouldRun('sec_leaver_account_health', 'security', 'personnel', 'users', 'health', 'full-review')) {
    await runCase(results, {
      id: 'sec_leaver_account_health',
      name: 'The health page lists live accounts of people whose employment is over, and changes nothing',
      details: 'listed: ended with a past end date or none, also from a deleted file; not listed: a future end date, a person still working, a closed account, and an account that a working person has too; the check is in the health report as a warning',
    }, async (h, wrong) => {
      const { createTestUser } = await import('../fixtures/factories.js');
      const { findOpenLeaverAccounts } = await import('../../services/users/leaverAccountsHealth.js');
      const { FinancialHealthService } = await import('../../services/accounting/financialHealth.service.js');
      const prefix = `leaverh_${h.tag}`;
      const people = peopleOf(h);
      try {
        const cases = [
          { key: 'past', fields: { employmentStatus: ENDED, endDate: '2026-01-10' }, listed: true },
          { key: 'undated', fields: { employmentStatus: ENDED }, listed: true },
          { key: 'future', fields: { employmentStatus: ENDED, endDate: '2099-01-10' }, listed: false },
          { key: 'working', fields: {}, listed: false },
          { key: 'deleted_file', fields: { employmentStatus: ENDED, endDate: '2026-01-10' }, listed: true },
          { key: 'back_again', fields: { employmentStatus: ENDED, endDate: '2026-01-10' }, listed: false },
          { key: 'closed', fields: { employmentStatus: ENDED, endDate: '2026-01-10' }, listed: false },
        ];
        const accounts = new Map<string, number>();
        for (const c of cases) {
          const user = await createTestUser({ username: `${prefix}_${c.key}`, role: 'daily_logger' });
          accounts.set(c.key, user.id);
          const id = await people.add(c.key, user.id, c.fields);
          if (c.key === 'deleted_file' || c.key === 'back_again') await h.del(`/api/personnel/${id}`);
          if (c.key === 'back_again') await people.add('بازگشته', user.id);
          if (c.key === 'closed') await h.del(`/api/users/${user.id}`);
        }
        const found = new Set((await findOpenLeaverAccounts(orm)).map(r => r.id));
        for (const c of cases) {
          if (found.has(accounts.get(c.key) ?? 0) !== c.listed) wrong.push(`${c.key}: ${c.listed ? 'not listed' : 'listed'}`);
        }
        const check = (await FinancialHealthService.runHealthCheck()).tests.find(t => t.id === 'leaver_open_accounts');
        if (check?.status !== 'warning' || check.count < 3) wrong.push(`the health report returned ${JSON.stringify({ status: check?.status, count: check?.count })}`);
        if (!(await people.isOpen(accounts.get('past') ?? 0))) wrong.push('the health check closed an account');
      } finally {
        await people.cleanup();
        await deleteTestAccounts(prefix);
      }
    });
  }

  return results;
}
