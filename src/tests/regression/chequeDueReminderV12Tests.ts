import { TestCaseResult, makeTestCase } from '../types.js';
import { createHarness, type Harness, type Row, type ShouldRun } from '../security/workflowTestHarness.js';
import { CHEQUE_REMINDER_DAYS_KEY } from '../../lib/settings/settingValues.js';
import { addDaysIso } from '../../lib/treasury/chequeReminder.js';
import type { ChequeFundsRow } from '../../lib/treasury/chequeFunds.js';
import { ChequeDueReminderWorker, sendChequeDueReminders } from '../../services/notifications/chequeDueReminders.js';

/**
 * Full review fixes, package 11: an open cheque is reminded a few days before its due day and on the day, in the bell of
 * every holder of the cheque book and once a run on the messenger, without its amount or a name; and the cheque book says
 * whether the account of each open paid cheque holds enough for it.
 */
const PARTY = 'Reminder party';
const AMOUNT = 7_351_973;

interface World {
  h: Harness;
  wrong: string[];
  check(label: string, got: unknown, expected: unknown): void;
  cheque(input: { due: string; type?: 'received' | 'paid'; status?: string; amount?: number; bank?: number; deleted?: number; currency?: string }): Promise<number>;
}

async function runCase(results: TestCaseResult[], id: string, name: string, body: (w: World) => Promise<string>): Promise<void> {
  const started = Date.now();
  let error: string | undefined;
  let details = '';
  const h = await createHarness();
  const wrong: string[] = [];
  const made: number[] = [];
  try {
    details = await body({
      h, wrong,
      check(label, got, expected) {
        if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push(`${label}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
      },
      async cheque({ due, type = 'received', status, amount = AMOUNT, bank, deleted = 0, currency = 'IRR' }) {
        const [row] = await h.q(
          `INSERT INTO cheques (type, cheque_number, bank_name, issue_date, due_date, amount, party_name, status, bank_account_id, is_deleted, currency)
           VALUES ($1, $2, 'ملی', '2031-01-01', $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [type, `12${h.tag}${made.length}`, due, amount, PARTY, status ?? (type === 'paid' ? 'in_treasury' : 'received'), bank ?? null, deleted, currency],
        );
        made.push(Number(row.id));
        return Number(row.id);
      },
    });
    if (wrong.length > 0) error = wrong.join('; ');
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    const links = made.map(id => `%&cheque=${id}`);
    await h.q(`DELETE FROM integration_delivery_jobs WHERE kind = 'messenger' AND event_id IN (SELECT 'notification:' || id FROM notifications WHERE link LIKE ANY ($1))`, [links]).catch(() => undefined);
    await h.q('DELETE FROM notifications WHERE link LIKE ANY ($1)', [links]).catch(() => undefined);
    await h.q('DELETE FROM cheques WHERE id = ANY ($1)', [made]).catch(() => undefined);
    await h.cleanup();
  }
  results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: !error, durationMs: Date.now() - started, ...(error ? { error } : { details }) }));
}

async function reminders({ h, check, wrong, cheque }: World): Promise<string> {
  const today = '2031-03-10';
  const day = (n: number) => addDaysIso(today, n);
  const holder = await h.sessionWith(['accounting.view', 'accounting.cheques']);
  const second = await h.sessionWith(['accounting.view', 'accounting.cheques']);
  const reader = await h.sessionWith(['accounting.view']);
  const [link] = await h.q(`INSERT INTO user_messenger_links (user_id, messenger, chat_id, chat_name) VALUES ($1, 'bale', $2, 'test') RETURNING id`, [holder.userId, `77${h.tag}`]);
  const setDays = (value: string) => h.post('/api/settings', { settings: [{ key: CHEQUE_REMINDER_DAYS_KEY, value }] });
  const storedDays = async () => (await h.q('SELECT value FROM app_settings WHERE key = $1', [CHEQUE_REMINDER_DAYS_KEY]))[0]?.value ?? null;
  await h.q('DELETE FROM app_settings WHERE key = $1', [CHEQUE_REMINDER_DAYS_KEY]);

  const names = new Map<number, string>();
  const add = async (name: string, input: Parameters<typeof cheque>[0]) => { const id = await cheque(input); names.set(id, name); return id; };
  await add('late', { due: day(-3) });
  await add('today', { due: day(0), type: 'paid' });
  await add('ahead', { due: day(3), type: 'paid', status: 'in_safe' });
  await add('at the bank', { due: day(2), status: 'in_collection' });
  await add('too late', { due: day(-4) });
  await add('next', { due: day(4) });
  for (const status of ['passed', 'bounced', 'returned', 'spent']) await add(status, { due: day(0), status });
  await add('deleted', { due: day(0), deleted: 1 });

  const bell = (userId: number) => h.q(`SELECT id, type, title, message, link, is_read FROM notifications WHERE user_id = $1 AND type LIKE 'cheque_due%' ORDER BY id`, [userId]);
  const nameOf = (row: Row) => `${names.get(Number(/&cheque=(\d+)$/.exec(String(row.link))?.[1]))} ${row.type}`;
  const newRows = async (userId: number, before: Row[]) => (await bell(userId)).filter(r => !before.some(b => b.id === r.id));
  const jobs = () => h.q(`SELECT event FROM integration_delivery_jobs WHERE kind = 'messenger' AND target_id = $1 ORDER BY id`, [Number(link.id)]);

  check('before the hour', [await sendChequeDueReminders({ day: today, hour: 7 }), (await bell(holder.userId)).length], [0, 0]);
  // two runs at once write one row of each
  await Promise.all([sendChequeDueReminders({ day: today, hour: 8 }), sendChequeDueReminders({ day: today, hour: 8 })]);
  const first = await bell(holder.userId);
  const expected = ['late cheque_due', 'today cheque_due', 'at the bank cheque_due_soon', 'ahead cheque_due_soon'];
  check('the bell of a holder', first.map(nameOf), expected);
  check('the bell of the other holder', (await bell(second.userId)).map(nameOf).sort(), [...expected].sort());
  check('the bell of a reader', (await bell(reader.userId)).length, 0);
  const sent = await jobs();
  const payload = (sent[0]?.event as { payload?: Record<string, unknown> } | undefined)?.payload ?? {};
  check('messenger messages of the run', [sent.length, payload.category, payload.link], [1, 'cheque_due', '/accounting/cheques']);
  for (const text of [...first.flatMap(r => [r.title, r.message, r.link]), payload.text].map(String)) {
    if (/[۰-۹0-9][٬,]?[۰-۹0-9]{3}[٬,]|7351973|۷۳۵۱۹۷۳|ریال|تومان/.test(text) || text.includes(PARTY)) wrong.push(`a text carries an amount or a name: ${text}`);
  }
  const paidToday = `چک پرداختی شمارهٔ ${faDigits(await numberOf(h, first[1]))}، امروز (۱۴۰۹/۱۲/۱۹) سررسید می‌شود. حساب آن باید ماندهٔ کافی داشته باشد.`;
  check('the text of a paid cheque', first[1]?.message, paidToday);

  // a dismissed reminder does not come back; the next day brings only what is new
  await h.del(`/api/notifications/${first[0]?.id}`, holder);
  check('a second run', await sendChequeDueReminders({ day: today, hour: 15 }), 0);
  await sendChequeDueReminders({ day: day(1), hour: 9 });
  const second1 = await newRows(holder.userId, first);
  check('the next day', second1.map(nameOf), ['next cheque_due_soon']);
  const known = await bell(holder.userId);
  await sendChequeDueReminders({ day: day(3), hour: 9 });
  check('on their due day', (await newRows(holder.userId, known)).map(nameOf), ['at the bank cheque_due', 'ahead cheque_due']);
  check('messenger messages in all', (await jobs()).length, 3);

  // the setting: the default is not stored, a number of another keyboard is, zero is only the day itself, 31 is refused
  await setDays('3');
  check('the default is not stored', await storedDays(), null);
  check('a number out of range', (await setDays('31')).body?.code, 'SETTING_CHEQUE_REMINDER_DAYS_INVALID');
  await setDays('۰');
  check('the stored number', await storedDays(), '0');
  const later = '2031-05-10';
  await add('tomorrow', { due: addDaysIso(later, 1) });
  await add('that day', { due: later });
  const before = await bell(holder.userId);
  await sendChequeDueReminders({ day: later, hour: 9 });
  check('with zero days', (await newRows(holder.userId, before)).map(nameOf), ['that day cheque_due']);
  await setDays('3');
  check('the default over a stored number', await storedDays(), '3');
  check('the run of the timer, at the hour it is', typeof await ChequeDueReminderWorker.runExclusive(), 'number');
  await h.q('DELETE FROM app_settings WHERE key = $1', [CHEQUE_REMINDER_DAYS_KEY]);
  await h.q('DELETE FROM user_messenger_links WHERE id = $1', [Number(link.id)]);
  return 'late, due and coming cheques reached both holders once, one messenger message a run; settled, deleted and other days did not';
}

const faDigits = (text: string) => text.replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
const numberOf = async (h: Harness, row: Row | undefined) =>
  String((await h.q('SELECT cheque_number FROM cheques WHERE id = $1', [Number(/&cheque=(\d+)$/.exec(String(row?.link))?.[1])]))[0]?.cheque_number);

async function funds({ h, check, cheque }: World): Promise<string> {
  const bank = async (label: string, balance: number, type = 'bank', currency = 'IRR') => Number((await h.q(
    `INSERT INTO bank_accounts (code, title, type, currency, current_balance) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [`CF${h.tag}${label}`, `funds ${label} ${h.tag}`, type, currency, balance],
  ))[0].id);
  const main = await bank('main', 100);
  const other = await bank('other', 60);
  const fund = await bank('fund', 1_000, 'petty_cash');
  const euro = await bank('euro', 1_000, 'bank', 'EUR');
  const paid = (due: string, amount: number, account?: number, more = {}) => cheque({ due, amount, type: 'paid', bank: account, ...more });
  try {
    const a = await paid('2031-03-01', 60, main);
    const b = await paid('2031-03-05', 30, main);
    const c = await paid('2031-03-05', 20.5, main);
    const last = await paid('2031-03-09', 5, main);
    const exact = await paid('2031-03-09', 60, other);
    const outside = [
      await paid('2031-02-01', 500, main, { status: 'passed' }), await paid('2031-02-01', 500, main, { deleted: 1 }), await paid('2031-02-01', 500, main, { currency: 'EUR' }),
      await cheque({ due: '2031-02-01', amount: 500, bank: main }),
    ];
    const unknown = [await paid('2031-03-01', 10), await paid('2031-03-01', 10, fund), await paid('2031-03-01', 10, euro)];
    const res = await h.get('/api/accounting/cheques/funds', await h.sessionWith(['accounting.view']));
    const rows = (res.body?.data ?? []) as ChequeFundsRow[];
    const shortage = (id: number) => rows.find(r => r.chequeId === id)?.shortage;
    check('what each cheque lacks', [a, b, c, last, exact].map(shortage), [0, 10.5, 10.5, 15.5, 0]);
    check('cheques that need nothing', outside.map(shortage), outside.map(() => undefined));
    check('cheques of no known account', unknown.map(id => rows.find(r => r.chequeId === id)), unknown.map(chequeId => ({ chequeId, bankAccountTitle: null, shortage: 0 })));
    check('the account of a cheque', rows.find(r => r.chequeId === a)?.bankAccountTitle, `funds main ${h.tag}`);
    check('a user who may not read balances', (await h.get('/api/accounting/cheques/funds', await h.sessionWith(['accounting.cheques']))).status, 403);
    return 'the balance is set against every open paid cheque of the account up to the due day';
  } finally {
    await h.q('UPDATE cheques SET bank_account_id = NULL WHERE bank_account_id = ANY ($1)', [[main, other, fund, euro]]);
    await h.q('DELETE FROM bank_accounts WHERE id = ANY ($1)', [[main, other, fund, euro]]);
  }
}

export async function runChequeDueReminderTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const reminderId = 'reg_cheque_due_reminder_v12';
  if (shouldRun(reminderId, 'cheque', 'notifications', 'reminder', 'package11')) {
    await runCase(results, reminderId, 'package 11: an open cheque is reminded once some days before its due day and once on it, to the holders of the cheque book, without its amount or a name', reminders);
  }
  const fundsId = 'reg_cheque_funds_v12';
  if (shouldRun(fundsId, 'cheque', 'treasury', 'package11')) {
    await runCase(results, fundsId, 'package 11: the cheque book says what the account of each open paid cheque lacks for all its cheques up to that day', funds);
  }
  return results;
}
