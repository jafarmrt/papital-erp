import request from 'supertest';
import { and, desc, eq, inArray, like, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, customers } from '../../db/schema.js';
import { CustomerService } from '../../services/customer.service.js';
import { phoneMatchKey } from '../../lib/search/phoneKey.js';
import { partyImportPayload, planPartySheet, type PartySheetRow } from '../../lib/customers/partyExcelRows.js';
import type { PartyImportDecision, PartyImportRow, PlannedParty } from '../../lib/customers/partyImportPlan.js';

/**
 * Full review fixes, package 5, piece 1: the party Excel import. A shared phone or a shared name alone never changes a
 * party: the row waits for a decision; an empty cell keeps the stored value; the audit row holds before and after.
 * What a row writes is what its preview showed, on the parties as they are at that moment. Every case is red on the code
 * before it.
 */
type ShouldRun = (id: string, ...extra: string[]) => boolean;
type Answer = { status: number; body?: { createdCount?: number; updatedCount?: number; unchangedCount?: number; errors?: Array<{ row: number; message: string; code?: string }> } };

type Preview = { payload: ReturnType<typeof partyImportPayload>; actions: string[]; asked: string[] };
interface Ctx {
  tag: string;
  /** rows as they are, straight to the server */
  send: (rows: object[], updateIfExists?: boolean) => Promise<Answer>;
  /** what the window makes of these rows and answers (Excel rows 2, 3, …), from the list it reads */
  preview: (rows: Array<Partial<PartyImportRow>>, answers?: Record<number, PartyImportDecision>) => Promise<Preview>;
  /** the window from file to answer: preview, then send */
  load: (rows: Array<Partial<PartyImportRow>>, answers?: Record<number, PartyImportDecision>) => Promise<Answer>;
  problems: string[];
}
const EMPTY_ROW: PartyImportRow = {
  name: '', contactName: '', phone: '', supplierCategory: '', country: '', province: '', city: '', address: '', notes: '',
  bankName: '', accountNumber: '', shaba: '', cardNumber: '', website: '', email: '', instagram: '',
};
const NOTE_WORD = 'تلفن مشترک';
const IRAN = 'ایران';
const ITALY = 'ایتالیا';

export async function runCustomerImportMatchV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
  const { createTestCustomer } = await import('../fixtures/factories.js');

  const run = async (id: string, name: string, body: (ctx: Ctx) => Promise<string>) => {
    if (!shouldRun(id, 'v12', 'customer', 'excel', 'import', 'party_import')) return;
    const tStart = Date.now();
    const tag = `pim${String(Date.now()).slice(-7)}${results.length}`;
    const problems: string[] = [];
    try {
      const app = await getTestApp();
      const admin = await getAdminSession();
      const send = async (rows: object[], updateIfExists = true): Promise<Answer> => request(app).post('/api/customers/bulk-import')
        .set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send({ rows, updateIfExists }) as unknown as Promise<Answer>;
      const preview: Ctx['preview'] = async (rows, answers = {}) => {
        const list = (await request(app).get('/api/customers?export=true').set('Cookie', admin.cookie)).body as PlannedParty[];
        const sheet: PartySheetRow[] = rows.map((row, i) => ({ sheetRow: i + 2, cellIssues: [], row: { ...EMPTY_ROW, ...row } }));
        const questions = planPartySheet(sheet, list, true, {});
        const decisions = Object.fromEntries(Object.entries(answers).flatMap(([row, decision]) => {
          const question = questions.find(q => q.sheetRow === Number(row))?.question;
          return question ? [[row, { decision, partyId: question.party.id }]] : [];
        }));
        const planned = planPartySheet(sheet, list, true, decisions);
        return { payload: partyImportPayload(planned), actions: planned.map(p => p.plan.action), asked: questions.flatMap(q => (q.question ? [q.question.party.name] : [])) };
      };
      const load: Ctx['load'] = async (rows, answers) => send((await preview(rows, answers)).payload);
      const details = await body({ tag, send, preview, load, problems });
      if (problems.length > 0) throw new Error(problems.join(' | '));
      results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart, details }));
    } catch (err) {
      results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart, error: err instanceof Error ? err.message : String(err) }));
    } finally {
      await orm.update(customers).set({ isDeleted: 1 }).where(like(customers.name, `%${tag}%`)).catch(() => undefined);
    }
  };
  const live = (tag: string) => orm.select().from(customers).where(and(like(customers.name, `%${tag}%`), eq(customers.isDeleted, 0))).orderBy(customers.id);
  const byId = async (id: number) => (await orm.select().from(customers).where(eq(customers.id, id)))[0];
  const phone = (n: number) => `0912${String(Date.now()).slice(-6)}${n}`;
  const summary = (a: Answer) => `${a.status}: ${JSON.stringify({ c: a.body?.createdCount, u: a.body?.updatedCount, e: a.body?.errors })}`;

  await run('reg_party_import_phone_only_asks_v12', 'v12 party Excel: a row whose phone alone belongs to another party changes nothing until the user decides; «same» keeps the name, «rename» changes it, «separate» creates another party', async ({ tag, send, load, problems }) => {
    const p = phone(1);
    const shop = await createTestCustomer({ name: `shop ${tag}`, phone: p, city: 'تهران' });
    const row = { name: `person ${tag}`, phone: p, city: 'شیراز' };

    const asked = await send([row]);
    const kept = await byId(shop.id);
    if (asked.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED' || asked.body?.updatedCount !== 0 || asked.body?.createdCount !== 0) problems.push(`an undecided row answered ${summary(asked)}`);
    if (kept.name !== `shop ${tag}` || kept.city !== 'تهران' || kept.version !== shop.version) problems.push(`an undecided row changed the party: ${kept.name}, ${kept.city}, v${kept.version}`);

    const other = await send([{ ...row, decision: 'same', decisionPartyId: shop.id + 100000, seen: { partyId: shop.id, version: shop.version } }]);
    if (other.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED') problems.push(`a decision about another party was used: ${summary(other)}`);

    const same = await load([row], { 2: 'same' });
    const afterSame = await byId(shop.id);
    if (same.body?.updatedCount !== 1 || afterSame.name !== `shop ${tag}` || afterSame.city !== 'شیراز') problems.push(`«same» answered ${summary(same)} and left ${afterSame.name}, ${afterSame.city}`);

    const separate = await load([{ ...row, notes: 'VIP' }], { 2: 'separate' });
    const created = (await live(tag)).find(c => c.name === `person ${tag}`);
    if (separate.body?.createdCount !== 1 || !created || created.phone !== '' || !created.notes?.includes(NOTE_WORD) || !phoneMatchKey(created.notes).endsWith(p.slice(-10)) || !created.notes.includes('VIP')) {
      problems.push(`«separate» answered ${summary(separate)} and made ${JSON.stringify(created && { phone: created.phone, notes: created.notes })}`);
    }
    const renamed = await load([{ name: `renamed ${tag}`, phone: p }], { 2: 'rename' });
    if (renamed.body?.updatedCount !== 1 || (await byId(shop.id)).name !== `renamed ${tag}`) problems.push(`«rename» answered ${summary(renamed)}`);
    return 'undecided and foreign decisions wrote nothing; same, separate and rename did exactly what they say';
  });

  await run('reg_party_import_shared_phone_in_file_v12', 'v12 party Excel: two rows of one file with one phone never become one party', async ({ tag, send, load, problems }) => {
    const p = phone(2);
    const first = await send([{ name: `first ${tag}`, phone: p }, { name: `second ${tag}`, phone: p }]);
    const names = (await live(tag)).map(c => c.name);
    if (first.body?.createdCount !== 1 || first.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED' || JSON.stringify(names) !== JSON.stringify([`first ${tag}`])) {
      problems.push(`the file answered ${summary(first)} and left ${JSON.stringify(names)}`);
    }
    const q = phone(3);
    const decided = await load([{ name: `third ${tag}`, phone: q }, { name: `fourth ${tag}`, phone: q }], { 3: 'separate' });
    const now = await live(tag);
    if (decided.body?.createdCount !== 2 || now.filter(c => c.phone === q).length !== 1) problems.push(`with «separate» the file answered ${summary(decided)}`);
    return 'the second row waited for a decision, and with it became its own party without the shared phone';
  });

  await run('reg_party_import_namesake_asks_v12', 'v12 party Excel: the same name with another phone waits for a decision; «separate» makes a party with a distinct name; a name of one party with the phone of another is refused', async ({ tag, send, load, problems }) => {
    const [a, b, c] = [phone(4), phone(5), phone(6)];
    const known = await createTestCustomer({ name: `ali ${tag}`, phone: a });
    const noPhone = await createTestCustomer({ name: `quiet ${tag}`, phone: '' });
    const asked = await send([{ name: `ali ${tag}`, phone: b }]);
    if (asked.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED' || (await byId(known.id)).phone !== a) problems.push(`a namesake with another phone answered ${summary(asked)}, phone ${(await byId(known.id)).phone}`);
    const separate = await load([{ name: `ali ${tag}`, phone: b }], { 2: 'separate' });
    const twin = (await live(tag)).find(r => r.phone === b);
    if (separate.body?.createdCount !== 1 || !twin || twin.name === `ali ${tag}` || !twin.name.startsWith(`ali ${tag} (`)) problems.push(`«separate» answered ${summary(separate)} and made «${twin?.name}»`);
    const again = await load([{ name: `ali ${tag}`, phone: b, city: 'قم' }]);
    if (again.body?.updatedCount !== 1 || (await live(tag)).filter(r => r.phone === b).length !== 1) problems.push(`the same row after «separate» answered ${summary(again)}`);
    const moved = await load([{ name: `ali ${tag}`, phone: c }], { 2: 'same' });
    if (moved.body?.updatedCount !== 1 || (await byId(known.id)).phone !== c) problems.push(`«same» with a new phone answered ${summary(moved)}`);
    const filled = await load([{ name: `quiet ${tag}`, phone: a }]);
    if (filled.body?.updatedCount !== 1 || (await byId(noPhone.id)).phone !== a) problems.push(`a first phone for a party without one answered ${summary(filled)}`);
    const mixed = await send([{ name: `quiet ${tag}`, phone: b, city: 'قم' }]);
    if (mixed.body?.errors?.length !== 1 || mixed.body.errors[0].code || (await byId(noPhone.id)).city === 'قم') problems.push(`a name and a phone of two parties answered ${summary(mixed)}`);
    return 'nothing was guessed for a namesake; a party without a phone got its first one; mixed identities were refused';
  });

  await run('reg_party_import_empty_cell_keeps_v12', 'v12 party Excel: a missing country keeps the stored one, an unchanged row writes nothing, and a row with an id never takes another party\'s name or phone', async ({ tag, send, load, problems }) => {
    const [a, b] = [phone(7), phone(8)];
    const abroad = await createTestCustomer({ name: `roma ${tag}`, phone: a, country: ITALY, city: 'رم' });
    const other = await createTestCustomer({ name: `other ${tag}`, phone: b });
    await load([{ name: `roma ${tag}`, city: 'میلان' }]);
    const after = await byId(abroad.id);
    if (after.country !== ITALY || after.city !== 'میلان') problems.push(`a row without a country left ${after.country}, ${after.city}`);
    const [log] = await orm.select().from(activityLogs).where(and(eq(activityLogs.entityId, String(abroad.id)), eq(activityLogs.action, 'UPDATE'))).orderBy(desc(activityLogs.id)).limit(1);
    const details = log?.details as { before?: { city?: string; name?: string }; after?: { city?: string } } | undefined;
    if (details?.before?.city !== 'رم' || details?.before?.name !== `roma ${tag}` || details?.after?.city !== 'میلان') problems.push(`the audit row holds ${JSON.stringify(details)}`);

    const still = await send([{ name: `roma ${tag}`, city: 'میلان' }]);
    if (still.body?.unchangedCount !== 1 || (await byId(abroad.id)).version !== after.version) problems.push(`an unchanged row answered ${summary(still)}, version ${(await byId(abroad.id)).version} after ${after.version}`);
    const fresh = await send([{ name: `new ${tag}` }]);
    if (fresh.body?.createdCount !== 1 || (await live(tag)).find(c => c.name === `new ${tag}`)?.country !== IRAN) problems.push(`a new row without a country answered ${summary(fresh)}`);

    const taken = await send([
      { id: other.id, version: other.version, name: `other ${tag}`, phone: a },
      { id: other.id, version: other.version, name: `roma ${tag}`, phone: b },
    ]);
    const otherNow = await byId(other.id);
    if (taken.body?.errors?.length !== 2 || otherNow.phone !== b || otherNow.name !== `other ${tag}`) problems.push(`taking another party's phone or name answered ${summary(taken)} and left ${otherNow.name}, ${otherNow.phone}`);
    const gone = await send([{ id: 2000000000, version: 3, name: `gone ${tag}` }]);
    if (gone.body?.createdCount !== 0 || gone.body?.errors?.length !== 1) problems.push(`a row of a party no longer in the list answered ${summary(gone)}`);
    return 'empty cells kept the stored values, unchanged rows kept the version, identities stayed with their parties';
  });

  await run('reg_party_import_rows_in_order_v12', 'v12 party Excel: each row is judged after the rows above it: a freed name is free, and one party takes at most one row of a file', async ({ tag, send, problems }) => {
    const party = await createTestCustomer({ name: `old ${tag}`, phone: phone(9) });
    const res = await send([
      { id: party.id, version: party.version, name: `changed ${tag}` },
      { name: `old ${tag}`, city: 'یزد' },
      { name: `changed ${tag}`, city: 'قم' },
    ]);
    const rows = await live(tag);
    const changed = rows.find(r => r.id === party.id);
    if (res.body?.updatedCount !== 1 || res.body?.createdCount !== 1 || res.body?.errors?.length !== 1) problems.push(`the file answered ${summary(res)}`);
    if (changed?.name !== `changed ${tag}` || changed?.city === 'قم' || !rows.some(r => r.name === `old ${tag}` && r.id !== party.id)) problems.push(`the parties are ${JSON.stringify(rows.map(r => [r.id, r.name, r.city]))}`);
    await orm.delete(activityLogs).where(inArray(activityLogs.entityId, rows.map(r => String(r.id)))).catch(() => undefined);
    return 'the freed name made a new party and the second row of one party was refused';
  });

  await run('reg_party_import_stale_preview_v12', 'v12 party Excel: a row whose party was edited, renamed or made after the preview is refused, and so is an update that carries no version', async ({ tag, send, preview, problems }) => {
    const [a, b] = [phone(1), phone(2)];
    const edited = await createTestCustomer({ name: `edited ${tag}`, phone: a, city: 'تهران' });
    const shop = await createTestCustomer({ name: `shop ${tag}`, phone: b });
    const seen = await preview([{ name: `edited ${tag}`, city: 'شیراز' }, { name: `person ${tag}`, phone: b }, { name: `made ${tag}`, city: 'قم' }], { 3: 'rename' });
    await orm.update(customers).set({ city: 'اصفهان', version: edited.version + 1 }).where(eq(customers.id, edited.id));
    await orm.update(customers).set({ name: `corrected ${tag}`, version: shop.version + 1 }).where(eq(customers.id, shop.id));
    const made = await createTestCustomer({ name: `made ${tag}`, phone: phone(3), notes: 'call first' });
    const answer = await send(seen.payload);
    const now = [await byId(edited.id), await byId(shop.id), await byId(made.id)];
    if (JSON.stringify(seen.actions) !== JSON.stringify(['update', 'update', 'create']) || seen.payload.length !== 3) problems.push(`the preview was ${JSON.stringify(seen.actions)}`);
    if (answer.body?.updatedCount !== 0 || answer.body?.createdCount !== 0 || (answer.body?.errors ?? []).some(e => e.code !== 'PARTY_PREVIEW_STALE') || answer.body?.errors?.length !== 3) problems.push(`the old preview answered ${summary(answer)}`);
    if (now[0].city !== 'اصفهان' || now[1].name !== `corrected ${tag}` || now[2].city === 'قم') problems.push(`the parties became ${JSON.stringify(now.map(p => [p.name, p.city]))}`);
    const blind = await send([{ name: `edited ${tag}`, city: 'شیراز' }]);
    if (blind.body?.errors?.[0]?.code !== 'PARTY_PREVIEW_STALE' || (await byId(edited.id)).city !== 'اصفهان') problems.push(`an update without a version answered ${summary(blind)}`);
    const wrongParty = await send([{ name: `person ${tag}`, phone: b, decision: 'separate', decisionPartyId: edited.id, seen: null }]);
    if (wrongParty.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED') problems.push(`«separate» about a party the user did not see answered ${summary(wrongParty)}`);
    return 'nothing the user had not seen was written';
  });

  await run('reg_party_import_every_number_v12', 'v12 party Excel: every number of a party counts: a second number asks too, a row never takes another party\'s number, and a changed number reaches the contact people the screens show', async ({ tag, preview, load, problems }) => {
    const [a, b, c, d, free, next] = [1, 2, 3, 4, 5, 6].map(phone);
    await createTestCustomer({ name: `office ${tag}`, phone: `${a}, ${b}` });
    const known = await createTestCustomer({ name: `ali ${tag}`, phone: c });
    await orm.update(customers).set({ contacts: [{ id: '1', name: 'Ali', role: '', phone: c, isPrimary: true }, { id: '2', name: 'Sara', role: '', phone: d, isPrimary: false }] }).where(eq(customers.id, known.id));
    const shop = await createTestCustomer({ name: `shop ${tag}`, phone: d });

    const first = await preview([{ name: `boss ${tag}`, phone: a }, { name: `clerk ${tag}`, phone: b }, { name: `both ${tag}`, phone: `${free}، ${b}` }]);
    if (JSON.stringify(first.asked) !== JSON.stringify([1, 2, 3].map(() => `office ${tag}`))) problems.push(`numbers of one phone field: ${JSON.stringify(first.actions)}, asked about ${JSON.stringify(first.asked)}`);
    const split = await load([{ name: `both ${tag}`, phone: `${free}، ${b}` }], { 2: 'separate' });
    const both = (await live(tag)).find(r => r.name === `both ${tag}`);
    if (split.body?.createdCount !== 1 || both?.phone !== free || !both.notes?.includes(NOTE_WORD)) problems.push(`«separate» with one free number answered ${summary(split)}: ${both?.phone}, ${both?.notes}`);

    const taking = await preview([{ name: `ali ${tag}`, phone: d }]);
    if (taking.payload.length !== 0) problems.push(`a row that takes the shop's number was sent (${JSON.stringify(taking.actions)})`);
    const moved = await load([{ name: `ali ${tag}`, phone: next }], { 2: 'same' });
    const contacts = (await byId(known.id)).contacts as Array<{ name: string; phone: string }>;
    if (moved.body?.updatedCount !== 1 || JSON.stringify(contacts.map(p => [p.name, p.phone])) !== JSON.stringify([['Ali', next], ['Sara', d]])) problems.push(`the new number answered ${summary(moved)} and left the contact people ${JSON.stringify(contacts)}`);
    if ((await byId(shop.id)).phone !== d) problems.push('the shop lost its number');
    return 'both numbers of a field were found, no number changed hands, and the contact person has the new number';
  });

  await run('reg_party_import_namesakes_in_data_v12', 'v12 party Excel: with two live parties of one name, the phone or the id says which one a row is, and the name alone is refused; a name spelled with Arabic letters asks', async ({ tag, load, preview, problems }) => {
    const [a, b] = [phone(1), phone(2)];
    await orm.execute(sql`DROP INDEX IF EXISTS uq_customers_name_active`);
    try {
      const one = await createTestCustomer({ name: `reza ${tag}`, phone: a });
      const two = await createTestCustomer({ name: `Reza ${tag}`, phone: b });
      const byPhone = await load([{ name: `reza ${tag}`, phone: b, city: 'کرج' }]);
      if (byPhone.body?.updatedCount !== 1 || (await byId(two.id)).city !== 'کرج' || (await byId(two.id)).name !== `Reza ${tag}`) problems.push(`the namesake with this phone answered ${summary(byPhone)}`);
      const byIdRow = await load([{ id: two.id, version: two.version + 1, name: `Reza ${tag}`, phone: b, city: 'یزد' }]);
      if (byIdRow.body?.updatedCount !== 1 || (await byId(two.id)).city !== 'یزد') problems.push(`the namesake by its id answered ${summary(byIdRow)}`);
      const alone = await preview([{ name: `reza ${tag}`, city: 'قم' }]);
      if (alone.payload.length !== 0 || (await byId(one.id)).city === 'قم') problems.push(`the shared name alone was ${JSON.stringify(alone.actions)}`);
      await createTestCustomer({ name: `علی‌رضا کریمی ${tag}`, phone: '' });
      const spelled = await preview([{ name: `علي رضا كريمي ${tag}` }, { name: `علیرضا کریمی ${tag}` }]);
      if (JSON.stringify(spelled.actions) !== JSON.stringify(['ask', 'ask'])) problems.push(`another spelling of the name was ${JSON.stringify(spelled.actions)}`);
    } finally {
      await orm.update(customers).set({ isDeleted: 1 }).where(like(customers.name, `%${tag}%`));
      await orm.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_name_active ON customers (lower(btrim(name))) WHERE is_deleted = 0`);
    }
    return 'each row reached the party its phone or id names, and nothing was guessed from the name';
  });

  await run('reg_party_import_together_v12', 'v12 party Excel: two files running at once, or a party made while a file runs, never give one phone to two parties', async ({ tag, send, problems }) => {
    const p = phone(7);
    // a save that holds the lock and has not committed yet: the row waits for it, then sees its number
    let commit = () => {};
    const held = new Promise<void>(resolve => { commit = resolve; });
    let inserted = () => {};
    const started = new Promise<void>(resolve => { inserted = resolve; });
    const form = orm.transaction(async tx => {
      await CustomerService.createCustomer({ name: `form ${tag}`, phone: p }, tx);
      inserted();
      await held;
    });
    await started;
    const waiting = send([{ name: `file ${tag}`, phone: p }]);
    setTimeout(commit, 150);
    const [answer] = await Promise.all([waiting, form]);
    if (answer.body?.createdCount !== 0 || answer.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED') problems.push(`a row beside a form save with its number: ${summary(answer)}`);

    const q = phone(8);
    const known = await createTestCustomer({ name: `known ${tag}`, phone: phone(6), version: 1 });
    const running = send([
      { name: `known ${tag}`, city: 'قم', seen: { partyId: known.id, version: known.version } },
      ...Array.from({ length: 40 }, (_v, i) => ({ name: `slow${i} ${tag}` })), { name: `late ${tag}`, phone: q }, { name: `known ${tag}`, city: 'یزد' },
    ]);
    while (!(await live(tag)).some(r => r.name === `slow0 ${tag}`)) await new Promise(resolve => setTimeout(resolve, 5));
    await createTestCustomer({ name: `other form ${tag}`, phone: q });
    const slow = await running;
    // the parties were read again in between: the taken number asks, and the party the file already wrote is still known
    if (slow.body?.createdCount !== 40 || slow.body?.updatedCount !== 1 || slow.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED' || slow.body.errors[1]?.code !== undefined || slow.body.errors.length !== 2) {
      problems.push(`a party made while the file ran: ${summary(slow)}`);
    }
    return 'one party has the phone, and the row waits for a decision';
  });

  await run('reg_party_form_contacts_lead_v12', 'v12 party form: an edit that sends only the contact people renews the contact name and the phone field the phone checks and the Excel file read; a number no contact person had stays', async ({ tag, problems }) => {
    const [a, b, c] = [phone(1), phone(2), phone(3)];
    const made = await CustomerService.createCustomer({ name: `form ${tag}`, contacts: [{ id: '1', name: 'Ali', role: 'مدیر', phone: a, isPrimary: true }] });
    const { current } = await CustomerService.updateCustomer(made.id, { version: made.version, contacts: [{ id: '1', name: 'Reza', role: 'مدیر', phone: b, isPrimary: true }] });
    if (current.phone !== b || current.contactName !== 'Reza (مدیر)') problems.push(`after the edit the fields are «${current.contactName}», ${current.phone}`);
    const unseen = await createTestCustomer({ name: `unseen ${tag}`, phone: c });
    await orm.update(customers).set({ contacts: [{ id: '1', name: 'Sara', phone: a, isPrimary: true }] }).where(eq(customers.id, unseen.id));
    const { current: kept } = await CustomerService.updateCustomer(unseen.id, { version: unseen.version, contacts: [{ id: '1', name: 'Sara', phone: a, isPrimary: true }] });
    if (kept.phone !== `${c}, ${a}`) problems.push(`a number that was only in the field: ${kept.phone}`);
    return 'the fields follow the contact people';
  });

  return results;
}
