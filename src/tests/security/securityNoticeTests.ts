import type { Request } from 'express';
import request from 'supertest';
import { and, eq, gt, inArray, like, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { accounts, appSettings, bankAccounts, integrationDeliveryJobs, notifications, roles, userMessengerLinks, users } from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { clearTokenVersionGraceForTests } from '../../services/auth/tokenVersionGrace.js';
import { TestCaseResult } from '../types.js';
import { deleteTestRoles } from '../fixtures/roleCleanup.js';
import { runCase, type Harness, type ShouldRun } from './workflowTestHarness.js';

/** Full review, package 1: who may change where the site's money goes, and the events the system admins are told about */

const SITE_MONEY = 'مقصد پول سایت عوض شد';
const SITE_KEY = 'کلید تازه برای برنامه سایت';
const NEW_DEVICE = 'ورود مدیر سامانه از دستگاه تازه';
const NEW_ADMIN = 'حساب تازه با نقش مدیر سامانه';
const USER_ROLE = 'نقش یک کاربر عوض شد';
const ROLE_PERMISSIONS = 'مجوزهای یک نقش عوض شد';
const LOCKED = 'یک حساب کاربری موقت قفل شد';

/** what a user's bell got since the last look, oldest first */
async function bellOf(userId: number): Promise<() => Promise<string[]>> {
  let seen = Number((await orm.select({ last: sql<number>`coalesce(max(${notifications.id}), 0)::int` }).from(notifications))[0].last);
  return async () => {
    const rows = await orm.select({ id: notifications.id, title: notifications.title, message: notifications.message }).from(notifications)
      .where(and(eq(notifications.userId, userId), gt(notifications.id, seen))).orderBy(notifications.id);
    if (rows.length > 0) seen = rows[rows.length - 1].id;
    for (const row of rows) if (/[0-9۰-۹]/.test(`${row.title} ${row.message}`)) throw new Error(`a notice carries a number: ${row.message}`);
    return rows.map(r => r.title);
  };
}

async function deleteAccounts(prefix: string): Promise<void> {
  const mine = orm.select({ id: users.id }).from(users).where(like(users.username, `${prefix}%`));
  await orm.delete(notifications).where(inArray(notifications.userId, mine));
  await orm.delete(userMessengerLinks).where(inArray(userMessengerLinks.userId, mine));
  await orm.delete(users).where(like(users.username, `${prefix}%`));
}

/** the two cookies of a sign-in or a renewed session, as a browser sends them back */
function cookiesOf(res: request.Response): { device: string; session: string } {
  const set = ((res.headers['set-cookie'] ?? []) as unknown as string[]).map(c => c.split(';')[0]);
  return { device: set.find(c => c.startsWith('known_device=')) ?? '', session: set.find(c => c.startsWith('auth_token=')) ?? '' };
}
const csrfOf = (session: string) => JSON.parse(Buffer.from(session.replace('auth_token=', '').split('.')[1], 'base64url').toString()).csrfToken as string;

const codeOf = (res: request.Response) => `${res.status} ${String(res.body?.code ?? '')}`.trim();

async function siteMoneyCase(h: Harness, wrong: string[]): Promise<void> {
  const { createTestUser } = await import('../fixtures/factories.js');
  const { loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
  const saved = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const prefix = `sitemoney_${h.tag}`;
  let bankId = 0;
  try {
    const owner = await createTestUser({ username: `${prefix}_owner`, role: 'admin' });
    const bell = await bellOf(owner.id);
    const manager = await h.sessionWith(['storefront.view', 'storefront.manage']);
    const cashier = await h.sessionWith(['storefront.view', 'storefront.manage', 'accounting.view', 'accounting.treasury']);
    const keyMaker = await h.sessionWith(['storefront.view', 'storefront.key']);
    const [ledger] = await orm.select({ id: accounts.id }).from(accounts).where(eq(accounts.isDeleted, 0)).orderBy(accounts.id).limit(1);
    [{ id: bankId }] = await orm.insert(bankAccounts)
      .values({ code: `SM-${h.tag}`, title: `حساب آزمون ${h.tag}`, type: 'bank', bankName: 'بانک ملت شعبه شهر', accountId: ledger.id })
      .returning({ id: bankAccounts.id });

    const start = (await h.get('/api/storefront/settings')).body.data;
    const editable = ['cardNumber', 'cardHolder', 'bankName', 'iban', 'freeShippingThreshold', 'reservationHours', 'retailPriceList', 'wholesalePriceList', 'lowStockThreshold',
      'stockDisplay', 'warehouseCode', 'whatsappNumber', 'whatsappEnabled', 'enabled', 'ordersEnabled', 'treasuryAccountId', 'openOrdersPerPhone', 'approvalHours', 'version'];
    let form = Object.fromEntries(editable.map(key => [key, start[key]])) as Record<string, unknown>;
    const put = async (change: object, session?: Parameters<Harness['put']>[2]) => {
      const res = await h.put('/api/storefront/settings', { ...form, ...change }, session);
      if (res.status === 200) form = Object.fromEntries(editable.map(key => [key, res.body.data[key]]));
      return res;
    };

    const money = { cardNumber: '6037991234567893', cardHolder: 'گالری آزمون', bankName: 'ملی', iban: 'IR050170000000123456789012', treasuryAccountId: bankId };
    const first = await put({ ...money, ordersEnabled: false }, cashier);
    if (first.status !== 200) throw new Error(`the treasury and site keys together could not save the card: ${codeOf(first)}`);
    const [{ details: logged }] = await h.q(`SELECT details::text AS details FROM activity_logs WHERE entity_id = 'settings' AND action = 'SETTING_CHANGE' ORDER BY id DESC LIMIT 1`);
    if ([money.cardNumber, money.iban].some(number => String(logged).includes(number)) || !String(logged).includes(money.cardNumber.slice(-4))) wrong.push(`the activity log row: ${String(logged).slice(0, 400)}`);
    const bank = first.body.data.treasuryAccounts.find((a: { id: number }) => a.id === bankId)?.bankCode;
    if (bank !== '012') wrong.push(`the bank of the receiving account is read as «${bank}»`);
    const told = await bell();
    if (told.join() !== SITE_MONEY) wrong.push(`after the card was set the admin's bell got [${told.join(' | ')}]`);

    for (const [field, value] of Object.entries({ cardNumber: '6104337000000008', cardHolder: 'کس دیگر', bankName: 'ملت', iban: 'IR430120000000000000000001', treasuryAccountId: 0 })) {
      const res = await put({ [field]: value, reservationHours: 11 }, manager);
      if (codeOf(res) !== '403 STOREFRONT_MONEY_FORBIDDEN') wrong.push(`the site manager changed ${field}: ${codeOf(res)}`);
    }
    const kept = (await h.get('/api/storefront/settings')).body.data;
    if (kept.cardNumber !== money.cardNumber || kept.reservationHours !== form.reservationHours || kept.version !== form.version) wrong.push('a refused save changed the settings');
    const other = await put({ reservationHours: Number(form.reservationHours) === 12 ? 13 : 12 }, manager);
    if (other.status !== 200) wrong.push(`the site manager could not save the rest: ${codeOf(other)}`);
    if ((await bell()).length > 0) wrong.push('a refused save, or one that leaves the money as it was, rang the bell');

    // the receiving account is closed: the site manager still saves the rest while orders are off, and nobody chooses it again
    await orm.update(bankAccounts).set({ isActive: 0 }).where(eq(bankAccounts.id, bankId));
    const closed = await put({ lowStockThreshold: Number(form.lowStockThreshold) === 4 ? 5 : 4 }, manager);
    if (closed.status !== 200) wrong.push(`with a closed receiving account the rest was not saved: ${codeOf(closed)}`);
    const open = await put({ ordersEnabled: true }, manager);
    if (codeOf(open) !== '422 STOREFRONT_TREASURY_ACCOUNT_CLOSED') wrong.push(`orders on with a closed receiving account: ${codeOf(open)}`);
    const cleared = await put({ treasuryAccountId: 0 }, cashier);
    if (cleared.status !== 200) wrong.push(`the receiving account could not be cleared: ${codeOf(cleared)}`);
    const again = await put({ treasuryAccountId: bankId }, cashier);
    if (codeOf(again) !== '422 STOREFRONT_TREASURY_ACCOUNT_INVALID') wrong.push(`a closed account was chosen: ${codeOf(again)}`);
    await bell();

    for (const [who, session] of [['manager', manager], ['cashier', cashier]] as const) {
      const res = await h.post('/api/storefront/api-key', {}, session);
      if (res.status !== 403) wrong.push(`the ${who} made a site key: ${codeOf(res)}`);
    }
    const made = await h.post('/api/storefront/api-key', {}, keyMaker);
    if (made.status !== 201) wrong.push(`the holder of storefront.key: ${codeOf(made)}`);
    const keyTold = await bell();
    if (keyTold.join() !== SITE_KEY) wrong.push(`after a new key the admin's bell got [${keyTold.join(' | ')}]`);

    // an admin's own change is told to them too: their account may be the one misused
    const self = await loginTestUserWithSession(h.app, owner.username);
    await bell();
    const own = await put({ cardHolder: 'صاحب تازه' }, self);
    const ownTold = await bell();
    if (own.status !== 200 || ownTold.join() !== SITE_MONEY) wrong.push(`the admin's own change: ${codeOf(own)}, bell [${ownTold.join(' | ')}]`);
    const ownKey = await h.post('/api/storefront/api-key', {}, self);
    const ownKeyTold = await bell();
    if (ownKey.status !== 201 || ownKeyTold.join() !== SITE_KEY) wrong.push(`the admin's own new key: ${codeOf(ownKey)}, bell [${ownKeyTold.join(' | ')}]`);

    // the previous token of a device that has just closed the others moves neither the money nor the key
    if ((await h.post('/api/auth/sessions/close-others', {}, self)).status !== 200) throw new Error('close-others failed');
    const late = [await put({ cardHolder: 'صاحب دیگر' }, self), await h.post('/api/storefront/api-key', {}, self)];
    if (late.some(res => codeOf(res) !== '409 TOKEN_GRACE_REFUSED')) wrong.push(`with the previous token: ${late.map(codeOf).join(', ')}`);
    if ((await put({ reservationHours: 14 }, self)).status !== 200) wrong.push('the previous token could not save the rest');
    if ((await bell()).length > 0) wrong.push('a refused request of the previous token rang the bell');
    clearTokenVersionGraceForTests();
  } finally {
    await orm.delete(appSettings).where(like(appSettings.key, 'sf\\_%'));
    if (saved.length > 0) await orm.insert(appSettings).values(saved);
    invalidateSettingsCache();
    if (bankId) await orm.delete(bankAccounts).where(eq(bankAccounts.id, bankId));
    await deleteAccounts(prefix);
  }
}

async function accountEventsCase(h: Harness, wrong: string[]): Promise<void> {
  const { TEST_PASSWORD, createTestRole, createTestUser } = await import('../fixtures/factories.js');
  const { ACCOUNT_LOCKOUT_THRESHOLD, recordFailedAttempt, resetPhantomLockouts } = await import('../../services/auth/loginSecurity.service.js');
  const prefix = `notice_${h.tag}`;
  const roleCodes: string[] = [];
  const jobIds = async (linkId: number) => orm.select({ event: integrationDeliveryJobs.event }).from(integrationDeliveryJobs)
    .where(and(eq(integrationDeliveryJobs.kind, 'messenger'), eq(integrationDeliveryJobs.targetId, linkId))).orderBy(integrationDeliveryJobs.id);
  let linkId = 0;
  try {
    const owner = await createTestUser({ username: `${prefix}_owner`, role: 'admin' });
    const second = await createTestUser({ username: `${prefix}_second`, role: 'admin' });
    const bell = await bellOf(owner.id);
    const secondBell = await bellOf(second.id);
    const expectBell = async (what: string, expected: string[], read = bell) => {
      const got = await read();
      if (got.join() !== expected.join()) wrong.push(`${what}: the bell got [${got.join(' | ')}], expected [${expected.join(' | ')}]`);
    };
    const login = async (username: string, cookie = '') => {
      const res = await request(h.app as never).post('/api/login').set('Cookie', cookie).send({ username, password: TEST_PASSWORD });
      if (res.status !== 200) throw new Error(`login of ${username}: ${res.status}`);
      return cookiesOf(res);
    };

    // 1) an admin's sign-in from a browser that has not signed in to that account
    const at = await login(owner.username);
    await expectBell('a first sign-in', [NEW_DEVICE]);
    await expectBell('a first sign-in, the other admin', [NEW_DEVICE], secondBell);
    await login(owner.username, at.device);
    await expectBell('the same browser again', []);
    const both = await login(second.username, at.device);
    await expectBell('another admin in the same browser', [NEW_DEVICE]);
    await login(owner.username, both.device);
    await expectBell('the first admin again in the shared browser', []);
    const key = at.device.replace('known_device=', '');
    for (const [what, value] of Object.entries({
      'a changed session key': `${key.startsWith('a') ? 'b' : 'a'}${key.slice(1)}`,
      'the browser of the other admin': both.device.replace('known_device=', '').split('.')[0],
      'a value of another shape': `${'9'.repeat(4000)}.x.' OR 1=1`,
    })) {
      await login(owner.username, `known_device=${encodeURIComponent(value)}`);
      await expectBell(what, [NEW_DEVICE]);
    }
    const me = await request(h.app as never).get('/api/auth/me').set('Cookie', at.device);
    if (me.status !== 401) wrong.push(`the device cookie alone answered ${me.status}`);
    const asSession = await request(h.app as never).get('/api/auth/me').set('Cookie', at.device.replace('known_device=', 'auth_token='));
    if (asSession.status !== 401 && asSession.status !== 403) wrong.push(`the device value as a session answered ${asSession.status}`);
    const clerkRole = await createTestRole({ code: `${prefix}_clerk`, permissions: ['customers.view'] });
    const otherRole = await createTestRole({ code: `${prefix}_other`, permissions: ['customers.view'] });
    roleCodes.push(clerkRole.code, otherRole.code);
    const clerk = await createTestUser({ username: `${prefix}_clerk`, role: clerkRole.code });
    if ((await login(clerk.username)).device) wrong.push('a user who is not an admin got the device cookie');
    await expectBell('the sign-in of another user', []);

    // «خروج» leaves the browser known; one device closed from the profile, or signed out with the others, is new again
    const desk = await login(owner.username, at.device);
    await expectBell('the browser before it signs out', []);
    const asDesk = { cookie: desk.session, csrfToken: csrfOf(desk.session) };
    if ((await h.post('/api/auth/logout', {}, asDesk)).status !== 200) throw new Error('logout failed');
    const lost = await login(owner.username, desk.device);
    await expectBell('the browser after it signed out', []);
    const main = await login(owner.username);
    await expectBell('the second browser', [NEW_DEVICE]);
    const asMain = { cookie: main.session, csrfToken: csrfOf(main.session) };
    const [lostRow] = await h.q('SELECT id FROM user_sessions WHERE sid = $1', [lost.device.replace('known_device=', '').split('.')[0]]);
    const closed = await h.del(`/api/auth/sessions/${lostRow.id}`, asMain);
    if (closed.status !== 200) throw new Error(`closing one device: ${closed.status}`);
    const found = await login(owner.username, lost.device);
    await expectBell('a device that was closed from the profile', [NEW_DEVICE]);
    if ((await h.post('/api/auth/sessions/close-others', {}, asMain)).status !== 200) throw new Error('close-others failed');
    clearTokenVersionGraceForTests();
    await login(owner.username, main.device);
    await expectBell('the device that closed the others', []);
    const again = await login(owner.username, found.device);
    await expectBell('a device that was signed out with the others', [NEW_DEVICE]);
    // a new password closes no session row; it raises the account's version, which the device that did it takes too
    const mine = await login(owner.username, main.device);
    const changed = await h.put('/api/users/profile', { current_password: TEST_PASSWORD, new_password: 'Zarrin-kooh-57' }, { cookie: mine.session, csrfToken: csrfOf(mine.session) });
    if (changed.status !== 200) throw new Error(`a new password: ${changed.status} ${JSON.stringify(changed.body)}`);
    clearTokenVersionGraceForTests();
    await h.q('UPDATE users SET password = (SELECT password FROM users WHERE id = $1) WHERE id = $2', [second.id, owner.id]);
    await login(owner.username, mine.device);
    await expectBell('the device that changed the password', []);
    await login(owner.username, again.device);
    await expectBell('a device from before the new password', [NEW_DEVICE]);

    // a notice that cannot be written stops neither the sign-in nor the lock, and the browser stays new
    await orm.update(users).set({ isDeleted: 1 }).where(eq(users.id, second.id));
    await bell();
    await secondBell();
    await h.q(`ALTER TABLE notifications ADD CONSTRAINT chk_notice_test CHECK (title NOT IN ('${NEW_DEVICE}', '${LOCKED}')) NOT VALID`);
    try {
      if ((await login(owner.username)).device) wrong.push('the browser was remembered although its notice was not written');
      await orm.update(users).set({ failedLoginCount: ACCOUNT_LOCKOUT_THRESHOLD - 1, lastFailedLoginAt: new Date().toISOString() }).where(eq(users.id, clerk.id));
      if (!(await recordFailedAttempt(clerk.username, '10.9.8.9')).locked) wrong.push('the account was not locked without its notice');
      if ((await h.q('SELECT locked_until FROM users WHERE id = $1', [clerk.id]))[0].locked_until === null) wrong.push('the lock was not stored without its notice');
    } finally {
      await h.q('ALTER TABLE notifications DROP CONSTRAINT chk_notice_test');
      await orm.update(users).set({ failedLoginCount: 0, lockedUntil: null, lastFailedLoginAt: null }).where(eq(users.id, clerk.id));
    }
    const back = await login(owner.username);
    await expectBell('the next sign-in of that browser', [NEW_DEVICE]);
    await expectBell('a deleted admin', [], secondBell);
    await orm.update(users).set({ isDeleted: 0 }).where(eq(users.id, second.id));

    // 2) roles: the admin who did it is left out, except when an account becomes an admin
    await secondBell();
    const edit = await h.put(`/api/users/${clerk.id}`, { full_name: 'کارمند', role: otherRole.code });
    if (edit.status !== 200) throw new Error(`changing a role: ${edit.status}`);
    await expectBell('a changed role', [USER_ROLE]);
    await h.put(`/api/users/${clerk.id}`, { full_name: 'کارمند دیگر', role: otherRole.code });
    await expectBell('a changed name', []);
    const permissions = (list: string[]) => h.put(`/api/roles/${otherRole.id}`, { name: 'نقش آزمون', permissions: list });
    if ((await permissions(['customers.view', 'customers.manage'])).status !== 200) throw new Error('the role was not saved');
    await expectBell('a permission added to a role', [ROLE_PERMISSIONS]);
    await permissions(['customers.view', 'customers.manage']);
    await expectBell('a role saved as it was', []);
    const asOwner = { cookie: back.session, csrfToken: csrfOf(back.session) };
    await secondBell();
    await h.put(`/api/users/${clerk.id}`, { full_name: 'کارمند', role: clerkRole.code }, asOwner);
    await expectBell('the owner\'s own role edit', []);
    await expectBell('the owner\'s role edit, the other admin', [USER_ROLE], secondBell);
    await h.put(`/api/users/${clerk.id}`, { full_name: 'کارمند', role: 'admin' }, asOwner);
    await expectBell('a user made admin by the owner', [NEW_ADMIN]);
    const created = await h.post('/api/users', { username: `${prefix}_made`, password: 'Zarrin-kooh-58', full_name: 'مدیر ساخته', role: 'admin' });
    if (created.status >= 300) throw new Error(`creating an admin: ${created.status} ${JSON.stringify(created.body)}`);
    await expectBell('a new admin account', [NEW_ADMIN]);
    const madeId = Number((await h.q('SELECT id FROM users WHERE username = $1', [`${prefix}_made`]))[0].id);
    await h.del(`/api/users/${madeId}`);
    await expectBell('a deleted admin account', []);
    const restored = await h.post(`/api/users/${madeId}/restore`, { password: 'Zarrin-kooh-59', role: 'admin' });
    if (restored.status >= 300) throw new Error(`restoring an admin: ${restored.status} ${JSON.stringify(restored.body)}`);
    await expectBell('a restored admin account', [NEW_ADMIN]);

    // 3) a locked account: told once, on the failure that starts the lock, and in the messenger as the fixed sentence
    [{ id: linkId }] = await orm.insert(userMessengerLinks).values({ userId: owner.id, messenger: 'telegram', chatId: `notice-${h.tag}` }).returning({ id: userMessengerLinks.id });
    await orm.update(users).set({ failedLoginCount: ACCOUNT_LOCKOUT_THRESHOLD - 2, lastFailedLoginAt: new Date().toISOString() }).where(eq(users.id, clerk.id));
    await recordFailedAttempt(clerk.username, '10.9.8.1');
    await expectBell('the failure before the lock', []);
    await recordFailedAttempt(clerk.username, '10.9.8.2');
    await expectBell('the failure that locks the account', [LOCKED]);
    await recordFailedAttempt(clerk.username, '10.9.8.3');
    await expectBell('a further failure', []);
    for (let i = 0; i <= ACCOUNT_LOCKOUT_THRESHOLD; i += 1) await recordFailedAttempt(`${prefix}_nobody`, '10.9.8.4');
    await expectBell('an unknown username', []);
    const jobs = await jobIds(linkId);
    const sent = JSON.stringify(jobs.map(j => j.event));
    if (jobs.length !== 1 || !sent.includes('یک رویداد امنیتی در حساب‌های کاربری ثبت شد') || !sent.includes('/activity-logs') || sent.includes(clerk.username)) wrong.push(`the messenger jobs: ${sent.slice(0, 300)}`);
    await h.q(`INSERT INTO user_notification_preferences (user_id, category, send_to_messenger) VALUES ($1, 'security', 0)`, [owner.id]);
    await h.q('DELETE FROM user_notification_preferences WHERE user_id = $1', [owner.id]);
    resetPhantomLockouts();
  } finally {
    if (linkId) await orm.delete(integrationDeliveryJobs).where(and(eq(integrationDeliveryJobs.kind, 'messenger'), eq(integrationDeliveryJobs.targetId, linkId)));
    await deleteAccounts(prefix);
    if (roleCodes.length > 0) await deleteTestRoles(inArray(roles.code, roleCodes));
  }
}

/**
 * The notices are written while the changed account or role is locked, and they refer to every admin. Pairs of saves that lock the
 * same rows in the other order run together; without one order of locks many rounds end in a deadlock (409).
 */
async function noticeLockCase(h: Harness, wrong: string[]): Promise<void> {
  const { createTestRole, createTestUser } = await import('../fixtures/factories.js');
  const { updateUser } = await import('../../services/users/userAccount.service.js');
  const { updateRole } = await import('../../services/users/roleAdmin.service.js');
  const { closeAllUserSessionsByAdmin } = await import('../../services/auth/userSessions.service.js');
  const prefix = `noticelock_${h.tag}`;
  const role = await createTestRole({ code: `${prefix}_role`, permissions: ['customers.view'] });
  try {
    const first = await createTestUser({ username: `${prefix}_first`, role: 'admin' });
    const second = await createTestUser({ username: `${prefix}_second`, role: 'admin' });
    const by = (id: number, username: string) => ({ user: { id, username, role: 'admin' }, headers: {}, ip: '10.9.8.7' }) as unknown as Request;
    const other = await createTestUser({ username: `${prefix}_third`, role: 'admin' });
    const third = by(other.id, other.username);
    const together = async (what: string, start: (round: number) => Array<Promise<unknown>>) => {
      const failures: string[] = [];
      for (let round = 0; round < 5; round += 1) {
        await orm.update(users).set({ role: 'admin' }).where(eq(users.id, second.id));
        for (const done of await Promise.allSettled(start(round))) if (done.status === 'rejected') failures.push(String((done.reason as Error).message));
      }
      if (failures.length > 0) wrong.push(`${what}: ${failures.length} of 10 saves failed (${failures[0]})`);
    };
    await together('an admin closes the devices of another while losing the role', () => [
      closeAllUserSessionsByAdmin(by(second.id, second.username), first.id),
      updateUser(third, second.id, { full_name: 'دوم', role: role.code }),
    ]);
    await together('a role is edited while an admin is moved to it', round => [
      updateRole(third, role.id, { name: 'نقش آزمون', permissions: round % 2 ? ['customers.view'] : ['customers.view', 'customers.manage'] }),
      updateUser(third, second.id, { full_name: 'دوم', role: role.code }),
    ]);
  } finally {
    await deleteAccounts(prefix);
    await deleteTestRoles(inArray(roles.code, [role.code]));
  }
}

export async function runSecurityNoticeTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  if (shouldRun('sec_site_money_destination', 'security', 'storefront', 'settings', 'full-review')) {
    await runCase(results, {
      id: 'sec_site_money_destination',
      name: 'The card, Sheba, holder, bank and receiving account of the site need the treasury key, the site key its own permission, and the system admins are told of a change',
      details: 'PUT /storefront/settings by a holder of storefront.manage alone is 403 STOREFRONT_MONEY_FORBIDDEN when one of the five changes and saves nothing, and saves the rest when they are as stored, also with a receiving account that was closed while orders are off; POST /storefront/api-key needs storefront.key; each change rings the bell of every admin, the one who made it too, with no number in it',
    }, siteMoneyCase);
  }
  if (shouldRun('sec_account_event_notices', 'security', 'users', 'auth', 'notification', 'full-review')) {
    await runCase(results, {
      id: 'sec_account_event_notices',
      name: 'The system admins are told of an admin\'s sign-in from a new browser, a locked account, a changed role and a new admin account',
      details: 'the device cookie silences the notice only for the account whose session it names and opens nothing by itself; a changed cookie and a device that was closed or signed out with the others count as new, a device that signed out by itself or closed the others does not; a notice that fails stops neither the sign-in nor the lock; a deleted admin is not told; a role edit leaves out the admin who made it, a new admin account does not; the lock is told once, on the failure that starts it, and never for an unknown username; the messenger gets the fixed sentence and a link',
    }, accountEventsCase);
  }
  if (shouldRun('sec_admin_notice_lock_order', 'security', 'users', 'notification', 'concurrency', 'full-review')) {
    await runCase(results, {
      id: 'sec_admin_notice_lock_order',
      name: 'A notice to the system admins does not deadlock with another save of an admin\'s account or of a role',
      details: 'closing the devices of one admin by a second while the second loses the role, and editing a role while an admin is moved to it: five rounds each at the same time, every save succeeds',
    }, noticeLockCase);
  }
  return results;
}
