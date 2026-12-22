import { inArray, like } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { notifications, personnel, roles, users } from '../../db/schema.js';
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
    cleanup: async () => { if (ids.length > 0) await orm.delete(personnel).where(inArray(personnel.id, ids)); },
  };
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
      details: 'closeUserAccount on PUT and DELETE /personnel/:id closes the account in the same transaction and its open session stops at once; without the flag the account stays; without users.manage it is 403 PERSONNEL_ACCOUNT_CLOSE_FORBIDDEN, for another status 422, for one\'s own account 409, for a stronger account 403 GRANT_BEYOND_OWN_PERMISSIONS, and a refused close saves nothing; a closed or missing account is no error',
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

        // 1) the end of employment closes the account and its session
        const first = await account(weak.code);
        const session = await loginTestUserWithSession(h.app as never, first.username);
        const before = await h.get('/api/auth/me', session);
        if (before.status !== 200) throw new Error(`the employee's own session returned ${before.status} before the end of employment`);
        const p1 = await people.add('یک', first.id);
        const kept = await people.end(p1, { employmentStatus: ENDED }, manager);
        if (kept.status !== 200 || !(await people.isOpen(first.id))) wrong.push(`ending the employment without the flag returned ${kept.status} or closed the account`);
        const closed = await people.end(p1, { employmentStatus: ENDED, closeUserAccount: true }, manager);
        if (closed.status !== 200 || closed.body.closedAccount !== first.username) wrong.push(`closing with the end of employment returned ${closed.status} ${JSON.stringify(closed.body).slice(0, 160)}`);
        if (await people.isOpen(first.id)) wrong.push('the account stayed open after the asked close');
        const after = await h.get('/api/auth/me', session);
        if (after.status !== 401) wrong.push(`the employee's open session returned ${after.status} after the close, not 401`);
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
        if (beyond.status !== 403 || codeOf(beyond) !== 'GRANT_BEYOND_OWN_PERMISSIONS') wrong.push(`closing a stronger account returned ${beyond.status} ${codeOf(beyond)}`);
        if (await people.statusOf(p3) !== 'فعال' || !(await people.isOpen(strongUser.id))) wrong.push('a refused close of a stronger account was half saved');
        const p4 = await people.add('خود', manager.userId);
        const own = await people.end(p4, { employmentStatus: ENDED, closeUserAccount: true }, manager);
        if (own.status !== 409 || !(await people.isOpen(manager.userId))) wrong.push(`closing one's own account returned ${own.status}, not 409`);

        // 3) deleting the file
        const hrDelete = await h.del(`/api/personnel/${p2}?closeUserAccount=true`, hr);
        if (hrDelete.status !== 403) wrong.push(`deleting with the close without users.manage returned ${hrDelete.status}, not 403`);
        const deleted = await h.del(`/api/personnel/${p2}?closeUserAccount=true`, manager);
        if (deleted.status !== 200 || deleted.body.closedAccount !== second.username || await people.isOpen(second.id)) wrong.push(`deleting the file with the close returned ${deleted.status} ${JSON.stringify(deleted.body).slice(0, 160)}`);
        const third = await account(weak.code);
        const p5 = await people.add('پنج', third.id);
        const plain = await h.del(`/api/personnel/${p5}`, hr);
        if (plain.status !== 200 || !(await people.isOpen(third.id))) wrong.push(`deleting the file alone returned ${plain.status} or closed the account`);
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
