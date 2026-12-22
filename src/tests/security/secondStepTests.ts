import request from 'supertest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { notifications, userSecondSteps, users } from '../../db/schema.js';
import { ACCOUNT_LOCKOUT_THRESHOLD, LOCKOUT_THRESHOLD, LOGIN_ADDRESS_MAX_FAILURES, resetPhantomLockouts } from '../../services/auth/loginSecurity.service.js';
import { checkAfterPassword } from '../../services/auth/afterPassword.js';
import { consumeSecondStepCode } from '../../services/auth/secondStep.service.js';
import { listAdminAccounts, resetAdminAccess } from '../../services/auth/adminAccessReset.js';
import { totpCode, totpStepAt } from '../../services/auth/totp.js';
import { TestCaseResult } from '../types.js';
import { runCase, type Harness, type ShouldRun } from './workflowTestHarness.js';

/** Full review, package 1: the optional second sign-in step, and the server command for a system admin who cannot sign in */

const STEP_OFF = 'ورود دومرحله‌ای یک حساب خاموش شد';
/** what the activity log keeps of the step, beside its two status words */
const STARTED_ROW = 'کلید ورود دومرحله‌ای ساخته شد';
const ON_ROW = 'ورود دومرحله‌ای حساب خودش را روشن کرد';
const OFF_ROW = 'ورود دومرحله‌ای حساب خودش را خاموش کرد';
const managedOffRow = (name: string) => `ورود دومرحله‌ای کاربر ${name} خاموش شد`;
const SERVER_RESET = 'ورود یک مدیر سامانه روی سرور بازنشانی شد';

const codeOf = (res: request.Response) => `${res.status} ${String(res.body?.code ?? '')}`.trim();
const cookieOf = (res: request.Response, name: string) =>
  ((res.headers['set-cookie'] ?? []) as unknown as string[]).map(c => c.split(';')[0]).find(c => c.startsWith(`${name}=`)) ?? '';
const persian = (digits: string) => digits.replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
/** a code of now, or of a step beside it: each is taken only once */
const codeAt = (key: string, offset = 0) => totpCode(key, totpStepAt(Date.now()) + offset);
const wrongCodeOf = (key: string) => {
  const right = [-2, -1, 0, 1, 2].map(offset => codeAt(key, offset));
  return ['000000', '111111', '222222', '333333', '444444', '555555'].find(code => !right.includes(code)) ?? '666666';
};

async function deleteAccounts(prefix: string): Promise<void> {
  const mine = orm.select({ id: users.id }).from(users).where(like(users.username, `${prefix}%`));
  await orm.delete(notifications).where(inArray(notifications.userId, mine));
  await orm.delete(users).where(like(users.username, `${prefix}%`));
}

async function secondStepCase(h: Harness, wrong: string[]): Promise<void> {
  const { TEST_PASSWORD, createTestRole, createTestUser } = await import('../fixtures/factories.js');
  const { loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
  const { resetLoginRateLimiter } = await import('../../app.js');
  const prefix = `step_${h.tag}`;
  const expect = (what: string, res: request.Response, expected: string) => { if (codeOf(res) !== expected) wrong.push(`${what}: ${codeOf(res)}, expected ${expected}`); };
  const login = (username: string, code?: string, password = TEST_PASSWORD) =>
    request(h.app as never).post('/api/login').send({ username, password, ...(code === undefined ? {} : { code }) });
  const forget = (userId: number) => orm.update(userSecondSteps).set({ lastUsedStep: 0 }).where(eq(userSecondSteps.userId, userId));
  try {
    const role = await createTestRole({ permissions: ['customers.view'] });
    const user = await createTestUser({ username: `${prefix}_user`, role: role.code });
    const owner = await createTestUser({ username: `${prefix}_owner`, role: 'admin' });
    const s = await loginTestUserWithSession(h.app, user.username);

    // 1) off until its first right code
    expect('a sign-in with the step off', await login(user.username), '200');
    if ((await h.get('/api/auth/second-step', s)).body?.enabled !== false) wrong.push('the step of a new account is not off');
    expect('a key with a wrong password', await h.post('/api/auth/second-step/start', { password: 'not-the-one' }, s), '400 BAD_REQUEST');
    expect('a code before a key', await h.post('/api/auth/second-step/confirm', { code: '123456' }, s), '409 SECOND_STEP_NOT_STARTED');
    const started = await h.post('/api/auth/second-step/start', { password: TEST_PASSWORD }, s);
    const key = String(started.body?.secretKey ?? '');
    if (started.status !== 200 || !/^[A-Z2-7]{32}$/.test(key) || !String(started.body.link).startsWith('otpauth://totp/') || !String(started.body.link).includes(key)) throw new Error(`the key: ${codeOf(started)}`);
    if (started.headers['cache-control'] !== 'no-store') wrong.push(`the answer with the key may be cached: ${String(started.headers['cache-control'])}`);
    const [stored] = await orm.select().from(userSecondSteps).where(eq(userSecondSteps.userId, user.id));
    if (!stored.secret.startsWith('enc:v1:') || stored.enabledAt !== null) wrong.push('the key is not stored encrypted, or is on before its first code');
    expect('a sign-in before the first code', await login(user.username), '200');
    expect('a wrong first code', await h.post('/api/auth/second-step/confirm', { code: wrongCodeOf(key) }, s), '422 SECOND_STEP_WRONG');
    // a code of now and then one of the next step: both stay valid when a step of thirty seconds ends in between
    const first = codeAt(key);
    const on = await h.post('/api/auth/second-step/confirm', { code: first }, s);
    if (on.status !== 200 || on.body?.enabled !== true) throw new Error(`the first right code: ${codeOf(on)}`);
    expect('a new key while the step is on', await h.post('/api/auth/second-step/start', { password: TEST_PASSWORD }, s), '409 SECOND_STEP_ON');

    // 2) the sign-in asks for the code after a right password alone, and takes each code once
    const asked = await login(user.username);
    expect('a sign-in without the code', asked, '401 SECOND_STEP_REQUIRED');
    if (cookieOf(asked, 'auth_token') || asked.body?.user) wrong.push('the question for the code carried a session or the user');
    expect('a wrong password without a code', await login(user.username, undefined, 'not-the-one'), '401 UNAUTHORIZED');
    expect('a wrong password with a code', await login(user.username, codeAt(key), 'not-the-one'), '401 UNAUTHORIZED');
    expect('a wrong code', await login(user.username, wrongCodeOf(key)), '401 SECOND_STEP_WRONG');
    expect('the code that turned the step on', await login(user.username, first), '401 SECOND_STEP_WRONG');
    const now = codeAt(key, 1);
    const right = await login(user.username, ` ${persian(now.slice(0, 3))} ${persian(now.slice(3))} `);
    expect('a right code in Persian digits', right, '200');
    if (!cookieOf(right, 'auth_token')) wrong.push('a right code gave no session');
    expect('the same code again', await login(user.username, now), '401 SECOND_STEP_WRONG');
    await forget(user.id);
    const both = await Promise.all([login(user.username, codeAt(key)), login(user.username, codeAt(key))]);
    if (both.filter(res => res.status === 200).length !== 1) wrong.push(`one code in two sign-ins at once: ${both.map(codeOf).join(', ')}`);

    // 3) wrong codes lock like wrong passwords; a question for the code neither counts nor clears the count
    resetPhantomLockouts();
    resetLoginRateLimiter();
    await orm.update(users).set({ failedLoginCount: 0 }).where(eq(users.id, user.id));
    for (let i = 0; i < LOCKOUT_THRESHOLD - 1; i += 1) await login(user.username, wrongCodeOf(key));
    for (let i = 0; i < 3; i += 1) expect('the question between wrong codes', await login(user.username), '401 SECOND_STEP_REQUIRED');
    if ((await login(user.username, wrongCodeOf(key))).status !== 429) wrong.push('the last wrong code did not lock the sign-in');
    await forget(user.id);
    if ((await login(user.username, codeAt(key))).status !== 429) wrong.push('a right code passed a lock');
    resetPhantomLockouts();
    resetLoginRateLimiter();
    for (let i = 0; i <= LOGIN_ADDRESS_MAX_FAILURES; i += 1) await login(user.username);
    expect('the question after many questions from one address', await login(user.username), '401 SECOND_STEP_REQUIRED');
    resetLoginRateLimiter();

    // 4) turning it off: one's own with the password and a code, another's by a stronger account
    const manager = await h.sessionWith(['users.manage', 'customers.view']);
    const weak = await h.sessionWith(['users.manage']);
    const clerk = await h.sessionWith(['customers.view']);
    if ((await h.post(`/api/users/${user.id}/second-step/turn-off`, {}, clerk)).status !== 403) wrong.push('a user without users.manage turned the step off');
    if ((await h.post(`/api/users/${user.id}/second-step/turn-off`, {}, weak)).status !== 403) wrong.push('a weaker account turned the step off');
    if ((await h.post(`/api/users/${owner.id}/second-step/turn-off`, {}, manager)).status !== 403) wrong.push('a manager reached the step of an admin');
    if ((await h.get(`/api/users/${owner.id}/second-step`, manager)).status !== 403) wrong.push('a manager read the step of an admin');
    if ((await h.get(`/api/users/${user.id}/second-step`, manager)).body?.enabled !== true) wrong.push('the users page does not see the step');
    expect('off with a wrong code', await h.post('/api/auth/second-step/turn-off', { password: TEST_PASSWORD, code: wrongCodeOf(key) }, s), '422 SECOND_STEP_WRONG');
    await forget(user.id);
    expect('off with a wrong password', await h.post('/api/auth/second-step/turn-off', { password: 'not-the-one', code: codeAt(key) }, s), '400 BAD_REQUEST');
    const off = await h.post('/api/auth/second-step/turn-off', { password: TEST_PASSWORD, code: codeAt(key) }, s);
    if (off.status !== 200 || off.body?.enabled !== false) wrong.push(`turning it off: ${codeOf(off)}`);
    expect('a sign-in after it was turned off', await login(user.username), '200');
    if ((await orm.select().from(userSecondSteps).where(eq(userSecondSteps.userId, user.id)))[0].secret !== '') wrong.push('the key stayed after the step was turned off');

    const again = String((await h.post('/api/auth/second-step/start', { password: TEST_PASSWORD }, s)).body?.secretKey ?? '');
    if (again === key) wrong.push('the new key is the earlier one');
    expect('the second right code', await h.post('/api/auth/second-step/confirm', { code: codeAt(again) }, s), '200');
    const bell = () => orm.select({ title: notifications.title }).from(notifications).where(and(eq(notifications.userId, owner.id), eq(notifications.title, STEP_OFF)));
    expect('a manager turns it off', await h.post(`/api/users/${user.id}/second-step/turn-off`, {}, manager), '200');
    expect('a manager turns it off twice', await h.post(`/api/users/${user.id}/second-step/turn-off`, {}, manager), '200');
    if ((await bell()).length !== 1) wrong.push(`the admin was told ${(await bell()).length} times`);
    expect('a sign-in after a manager turned it off', await login(user.username), '200');
    expect('one\'s own from the users page', await h.post(`/api/users/${manager.userId}/second-step/turn-off`, {}, manager), '409 SECOND_STEP_OWN_ACCOUNT');

    // 5) a key the server cannot open refuses the sign-in, and no log carries a key or a code
    await orm.update(userSecondSteps).set({ secret: 'enc:v1:AAAA:AAAA:AAAA', enabledAt: new Date().toISOString() }).where(eq(userSecondSteps.userId, user.id));
    expect('a key that cannot be opened', await login(user.username, '123456'), '409 SECOND_STEP_UNREADABLE');
    const { buildSecretsAtRestHealthTest, countSecretsAtRest } = await import('../../services/system/secretsAtRestHealth.js');
    const counts = await countSecretsAtRest();
    if (counts.unreadableSecondSteps !== 1 || !JSON.stringify(buildSecretsAtRestHealthTest(counts).items).includes('ورود دومرحله‌ای')) wrong.push('the health check does not show the key that cannot be opened');
    const logged = JSON.stringify(await h.q('SELECT description, details FROM activity_logs WHERE entity_id = $1 OR user_id = $2', [String(user.id), user.id]));
    if ([key, again, now].some(secret => logged.includes(secret))) wrong.push('the activity log carries a key or a code');
    const statuses = ['wrong_second_step', 'second_step_asked', 'second_step_unreadable'];
    const missing = statuses.concat(STARTED_ROW, ON_ROW, OFF_ROW, managedOffRow(user.fullName || user.username)).filter(text => !logged.includes(text));
    if (missing.length > 0) wrong.push(`the activity log has no row for: ${missing.join(' | ')}`);
  } finally {
    resetPhantomLockouts();
    resetLoginRateLimiter();
    await deleteAccounts(prefix);
  }
}

async function triesCase(h: Harness, wrong: string[]): Promise<void> {
  const { TEST_PASSWORD, createTestUser } = await import('../fixtures/factories.js');
  const { loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
  const { resetLoginRateLimiter } = await import('../../app.js');
  const prefix = `steptries_${h.tag}`;
  try {
    const admin = await createTestUser({ username: `${prefix}_admin`, role: 'admin' });
    const s = await loginTestUserWithSession(h.app, admin.username);
    const started = await h.post('/api/auth/second-step/start', { password: TEST_PASSWORD }, s);
    let key = String(started.body?.secretKey ?? '');
    const confirm = (code: string) => h.post('/api/auth/second-step/confirm', { code }, s);
    const turnOff = (code: string) => h.post('/api/auth/second-step/turn-off', { password: TEST_PASSWORD, code }, s);
    const login = (code: string, address?: string) => {
      const req = request(h.app as never).post('/api/login');
      return (address ? req.set('X-Forwarded-For', address) : req).send({ username: admin.username, password: TEST_PASSWORD, code });
    };
    const unlock = async () => {
      resetPhantomLockouts();
      resetLoginRateLimiter();
      await orm.update(users).set({ failedLoginCount: 0, lockedUntil: null }).where(eq(users.id, admin.id));
      await orm.update(userSecondSteps).set({ lastUsedStep: 0 }).where(eq(userSecondSteps.userId, admin.id));
    };
    let bad = wrongCodeOf(key);
    const tally = (all: request.Response[]) => all.map(codeOf).join(', ');

    // the first code of a key: wrong ones lock too
    const firsts: request.Response[] = [];
    for (let i = 0; i <= LOCKOUT_THRESHOLD; i += 1) firsts.push(await confirm(bad));
    if (firsts.slice(LOCKOUT_THRESHOLD - 1).some(res => codeOf(res) !== '429 SECOND_STEP_LOCKED')) wrong.push(`wrong first codes: ${tally(firsts)}`);
    await unlock();
    if ((await confirm(codeAt(key))).status !== 200) throw new Error('the step was not turned on');

    // turning it off: the wrong codes lock, and neither a right password elsewhere nor a right code in between ends the lock
    await unlock();
    const offs: request.Response[] = [];
    for (let i = 0; i < LOCKOUT_THRESHOLD; i += 1) {
      offs.push(await turnOff(bad));
      if (codeOf(await h.post('/api/auth/second-step/start', { password: TEST_PASSWORD }, s)) !== '409 SECOND_STEP_ON') wrong.push('a new key while the step is on');
      await h.put('/api/users/profile', { current_password: TEST_PASSWORD, new_password: 'password123' }, s);
    }
    if (offs.slice(0, -1).some(res => codeOf(res) !== '422 SECOND_STEP_WRONG') || codeOf(offs[offs.length - 1]) !== '429 SECOND_STEP_LOCKED') wrong.push(`wrong codes at turning off: ${tally(offs)}`);
    const whileLocked = await turnOff(codeAt(key));
    if (codeOf(whileLocked) !== '429 SECOND_STEP_LOCKED') wrong.push(`the right code while locked: ${codeOf(whileLocked)}`);

    // a right code ends the count: four mistakes before it are not added to the next one
    await unlock();
    for (let i = 0; i < LOCKOUT_THRESHOLD - 1; i += 1) await turnOff(bad);
    if ((await turnOff(codeAt(key))).status !== 200) wrong.push('a right code after four mistakes');
    const key2 = String((await h.post('/api/auth/second-step/start', { password: TEST_PASSWORD }, s)).body?.secretKey ?? '');
    const typo = await confirm(wrongCodeOf(key2));
    if (codeOf(typo) !== '422 SECOND_STEP_WRONG') wrong.push(`one mistake after a right code: ${codeOf(typo)}`);
    if ((await confirm(codeAt(key2))).status !== 200) throw new Error('the step was not turned on again');
    key = key2;
    bad = wrongCodeOf(key);

    // a lock by the codes of a lost phone does not wait for the next phone
    await unlock();
    const helper = await createTestUser({ username: `${prefix}_helper`, role: 'admin' });
    const hs = await loginTestUserWithSession(h.app, helper.username);
    for (let i = 0; i < LOCKOUT_THRESHOLD; i += 1) await turnOff(bad);
    if ((await h.post(`/api/users/${admin.id}/second-step/turn-off`, {}, hs)).status !== 200) wrong.push('another admin did not turn the step off');
    key = String((await h.post('/api/auth/second-step/start', { password: TEST_PASSWORD }, s)).body?.secretKey ?? '');
    const next = await confirm(codeAt(key));
    if (next.status !== 200) throw new Error(`the first code of the next phone: ${codeOf(next)}`);
    bad = wrongCodeOf(key);

    // wrong passwords lock too, here and in the password change, also when they are sent together
    for (const [what, send] of [
      ['a new key', () => h.post('/api/auth/second-step/start', { password: 'not-the-one' }, s)],
      ['turning off', () => h.post('/api/auth/second-step/turn-off', { password: 'not-the-one', code: bad }, s)],
      ['a password change', () => h.put('/api/users/profile', { current_password: 'not-the-one', new_password: 'N3w-river-88' }, s)],
    ] as const) {
      await unlock();
      const together = await Promise.all(Array.from({ length: LOCKOUT_THRESHOLD + 3 }, send));
      const answers = [400, 429].map(status => together.filter(res => res.status === status).length);
      // each one compared past the lock would lengthen it, so the lock of one minute shows that they waited for one another
      const minutes = together.filter(res => res.status === 429).map(res => Number(res.body?.details?.remainingMinutes));
      if (answers[0] !== LOCKOUT_THRESHOLD - 1 || answers[1] !== 4 || minutes.some(m => m !== 1)) wrong.push(`wrong passwords at ${what} sent together: ${tally(together)}, minutes ${minutes.join(', ')}`);
    }

    // wrong codes at the sign-in fill the limit of the address too; one of its own, since the limit stays full for the next tests
    const crowded = '198.51.100.160';
    await unlock();
    for (let i = 0; i < LOGIN_ADDRESS_MAX_FAILURES; i += 1) {
      resetPhantomLockouts();
      await login(bad, crowded);
    }
    resetPhantomLockouts();
    const address = await login(bad, crowded);
    if (address.status !== 429 || codeOf(address) === '429 LOGIN_LOCKED') wrong.push(`one address after ${LOGIN_ADDRESS_MAX_FAILURES} wrong codes: ${codeOf(address)}`);

    // tries sent together: at most the allowed number is compared, so the right one behind them finds the lock
    await unlock();
    const offBurst = await Promise.all([...Array.from({ length: LOCKOUT_THRESHOLD + 3 }, () => turnOff(bad)), turnOff(codeAt(key))]);
    const compared = offBurst.filter(res => codeOf(res) === '422 SECOND_STEP_WRONG').length;
    if (compared >= LOCKOUT_THRESHOLD) wrong.push(`${compared} wrong codes sent together were compared: ${tally(offBurst)}`);
    await unlock();
    const inBurst = await Promise.all([...Array.from({ length: LOCKOUT_THRESHOLD + 3 }, () => login(bad))]);
    if (inBurst.filter(res => codeOf(res) === '401 SECOND_STEP_WRONG').length >= LOCKOUT_THRESHOLD || !inBurst.some(res => res.status === 429)) wrong.push(`sign-ins sent together: ${tally(inBurst)}`);

    // the same in a known order: past the lock not even the right code is compared
    await unlock();
    const inOrder = await Promise.all([...Array.from({ length: LOCKOUT_THRESHOLD + 3 }, () => bad), codeAt(key)]
      .map(code => checkAfterPassword(admin.id, { username: admin.username, ip: '203.0.113.7', code })));
    const results = inOrder.map(r => r.result).join(', ');
    if (results !== [...Array(LOCKOUT_THRESHOLD).fill('code_wrong'), ...Array(4).fill('locked')].join(', ')) wrong.push(`codes in order: ${results}`);

    // one code in two checks at once is taken once, whatever the order
    for (let i = 0; i < 5; i += 1) {
      await unlock();
      const code = codeAt(key);
      const taken = await Promise.all([consumeSecondStepCode(admin.id, code), consumeSecondStepCode(admin.id, code)]);
      if (taken.filter(Boolean).length !== 1) wrong.push(`one code in two checks at once: ${taken.join(', ')}`);
    }

    // an admin's own step turned off is told to the admins, and a wrong code leaves a row
    await unlock();
    await orm.delete(notifications).where(eq(notifications.userId, admin.id));
    const [{ enabled_at: stillOn }] = await h.q('SELECT enabled_at FROM user_second_steps WHERE user_id = $1', [admin.id]);
    if (!stillOn) throw new Error('the step was turned off by a try that should have been refused');
    if ((await turnOff(codeAt(key))).status !== 200) wrong.push('the right code did not turn the step off');
    const told = await orm.select({ title: notifications.title }).from(notifications).where(and(eq(notifications.userId, admin.id), eq(notifications.title, STEP_OFF)));
    if (told.length !== 1) wrong.push(`an admin's own step was told ${told.length} times`);
    const [{ n }] = await h.q("SELECT count(*)::int AS n FROM activity_logs WHERE entity_id = $1 AND details::text LIKE '%wrong_code%'", [String(admin.id)]);
    if (Number(n) < LOCKOUT_THRESHOLD) wrong.push(`${String(n)} rows of wrong codes in the activity log`);
  } finally {
    resetPhantomLockouts();
    resetLoginRateLimiter();
    await deleteAccounts(prefix);
  }
}

async function adminResetCase(h: Harness, wrong: string[]): Promise<void> {
  const { TEST_PASSWORD, createTestUser } = await import('../fixtures/factories.js');
  const { loginTestUserWithSession } = await import('../fixtures/httpTestHelper.js');
  const prefix = `stepreset_${h.tag}`;
  try {
    const admin = await createTestUser({ username: `${prefix}_admin`, role: 'admin' });
    const other = await createTestUser({ username: `${prefix}_other`, role: 'admin' });
    const clerk = await h.sessionWith(['customers.view']);
    const [{ username: clerkName }] = await h.q('SELECT username FROM users WHERE id = $1', [clerk.userId]);
    const s = await loginTestUserWithSession(h.app, admin.username);
    const started = await h.post('/api/auth/second-step/start', { password: TEST_PASSWORD }, s);
    await h.post('/api/auth/second-step/confirm', { code: codeAt(String(started.body?.secretKey)) }, s);
    await orm.update(users).set({ failedLoginCount: ACCOUNT_LOCKOUT_THRESHOLD, lockedUntil: new Date(Date.now() + 600_000).toISOString() }).where(eq(users.id, admin.id));

    if (await resetAdminAccess(String(clerkName)) !== null || await resetAdminAccess(`${prefix}_nobody`) !== null) wrong.push('an account that is not an admin was reset');
    if ((await h.get('/api/auth/me', clerk)).status !== 200) wrong.push('the refused reset ended a session');
    const listed = (await listAdminAccounts()).find(a => a.id === admin.id);
    if (!listed?.secondStep || !listed.locked) wrong.push(`the list of admins: ${JSON.stringify(listed)}`);

    await orm.delete(notifications).where(inArray(notifications.userId, [admin.id, other.id]));
    const done = await resetAdminAccess(` ${admin.username.toUpperCase()} `);
    if (!done || done === 'several' || done.username !== admin.username || !done.secondStepWasOn || !/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/.test(done.password)) throw new Error('the admin was not reset');
    const { invalidateUserAuthCache } = await import('../../middleware/auth.js');
    invalidateUserAuthCache(admin.id);
    if ((await h.get('/api/auth/me', s)).status !== 401) wrong.push('a device of the admin stayed signed in');
    const signIn = (password: string) => request(h.app as never).post('/api/login').send({ username: admin.username, password });
    if ((await signIn(TEST_PASSWORD)).status !== 401) wrong.push('the earlier password still works');
    const fresh = await signIn(done.password);
    if (fresh.status !== 200 || !cookieOf(fresh, 'auth_token')) wrong.push(`the temporary password: ${codeOf(fresh)}`);
    const locked = await request(h.app as never).get('/api/users').set('Cookie', cookieOf(fresh, 'auth_token'));
    if (codeOf(locked) !== '403 PASSWORD_RESET_REQUIRED') wrong.push(`before a new password: ${codeOf(locked)}`);
    for (const id of [admin.id, other.id]) {
      const told = await orm.select({ title: notifications.title }).from(notifications).where(and(eq(notifications.userId, id), eq(notifications.title, SERVER_RESET)));
      if (told.length !== 1) wrong.push(`admin ${id === admin.id ? 'reset' : 'other'} was told ${told.length} times`);
    }
    // two old accounts whose names differ in letter case only (a server where they kept the unique index away): the exact name is taken, any other is refused
    await h.q('DROP INDEX IF EXISTS uq_users_username_key');
    const twin = await createTestUser({ username: `${prefix}_twin`, role: 'admin' });
    const upper = await createTestUser({ username: `${prefix}_TWIN`, role: 'admin' });
    const exact = await resetAdminAccess(upper.username);
    if (!exact || exact === 'several' || exact.username !== upper.username) wrong.push('the exact name did not reset its own account');
    if (await resetAdminAccess(`${prefix}_Twin`) !== 'several') wrong.push('a name that fits two accounts reset one of them');
    if (Number((await h.q('SELECT must_reset_password AS m FROM users WHERE id = $1', [twin.id]))[0].m) !== 0) wrong.push('the account with the other letter case was reset');

    const logged = JSON.stringify(await h.q('SELECT description, details FROM activity_logs WHERE entity_id = $1', [String(admin.id)]));
    if (!logged.includes('دستور روی سرور') || logged.includes(done.password)) wrong.push('the audit row is missing or carries the password');
  } finally {
    await deleteAccounts(prefix);
    await h.q('CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_key ON users USING btree (lower(btrim(username))) WHERE (is_deleted = 0)');
  }
}

export async function runSecondStepTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  if (shouldRun('sec_second_sign_in_step', 'security', 'auth', 'users', 'full-review')) {
    await runCase(results, {
      id: 'sec_second_sign_in_step',
      name: 'The second sign-in step is off until its user turns it on, then the sign-in needs a fresh code of the authenticator app',
      details: 'POST /auth/second-step/start needs the password and answers the key once, stored encrypted; the first right code turns it on; POST /login answers 401 SECOND_STEP_REQUIRED after a right password, takes each code once (two sign-ins at once too), counts wrong codes in the lock and keeps the count at a question; every change and question leaves an audit row; off with the password and a code, or by a stronger holder of users.manage; a key that cannot be opened is 409, never a way in',
    }, secondStepCase);
  }
  if (shouldRun('sec_second_step_tries', 'security', 'auth', 'users', 'full-review')) {
    await runCase(results, {
      id: 'sec_second_step_tries',
      name: 'Wrong codes of the second step lock its change in the profile and the sign-in, also when they are sent together',
      details: 'POST /auth/second-step/confirm and /turn-off: the fifth wrong code is 429 SECOND_STEP_LOCKED, no right password ends the count, a right code or a manager who turns the step off does; wrong passwords lock too; of tries sent together no more than the allowed number is compared; one code is taken once by two checks at once; an admin\'s own step turned off is told to the admins',
    }, triesCase);
  }
  if (shouldRun('sec_admin_server_reset', 'security', 'auth', 'users', 'full-review')) {
    await runCase(results, {
      id: 'sec_admin_server_reset',
      name: 'The server command gives a system admin a temporary password, turns the second step off and ends the lock and the sessions',
      details: 'resetAdminAccess: only a live system admin account, found in any letter case; the password must be changed at the first sign-in, is in no log, and every admin is told',
    }, adminResetCase);
  }
  return results;
}
