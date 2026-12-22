import request from 'supertest';
import { and, desc, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, customers } from '../../db/schema.js';
import { phoneMatchKey } from '../../lib/search/phoneKey.js';

/**
 * Full review fixes, package 5, piece 1: the party Excel import. A shared phone or a shared name alone never changes a
 * party: the row waits for a decision; an empty cell keeps the stored value; the audit row holds before and after.
 * Every case is red on the code before it.
 */
type ShouldRun = (id: string, ...extra: string[]) => boolean;
type Answer = { status: number; body?: { createdCount?: number; updatedCount?: number; unchangedCount?: number; errors?: Array<{ row: number; message: string; code?: string }> } };

const NOTE_WORD = 'تلفن مشترک';
const IRAN = 'ایران';
const ITALY = 'ایتالیا';

export async function runCustomerImportMatchV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
  const { createTestCustomer } = await import('../fixtures/factories.js');

  const run = async (id: string, name: string, body: (ctx: { tag: string; send: (rows: object[], updateIfExists?: boolean) => Promise<Answer>; problems: string[] }) => Promise<string>) => {
    if (!shouldRun(id, 'v12', 'customer', 'excel', 'import', 'party_import')) return;
    const tStart = Date.now();
    const tag = `pim${String(Date.now()).slice(-7)}${results.length}`;
    const problems: string[] = [];
    try {
      const app = await getTestApp();
      const admin = await getAdminSession();
      const send = async (rows: object[], updateIfExists = true): Promise<Answer> => request(app).post('/api/customers/bulk-import')
        .set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send({ rows, updateIfExists }) as unknown as Promise<Answer>;
      const details = await body({ tag, send, problems });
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

  await run('reg_party_import_phone_only_asks_v12', 'v12 party Excel: a row whose phone alone belongs to another party changes nothing until the user decides; «same» keeps the name, «rename» changes it, «separate» creates another party', async ({ tag, send, problems }) => {
    const p = phone(1);
    const shop = await createTestCustomer({ name: `shop ${tag}`, phone: p, city: 'تهران' });
    const row = { name: `person ${tag}`, phone: p, city: 'شیراز' };

    const asked = await send([row]);
    const kept = await byId(shop.id);
    if (asked.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED' || asked.body?.updatedCount !== 0 || asked.body?.createdCount !== 0) problems.push(`an undecided row answered ${summary(asked)}`);
    if (kept.name !== `shop ${tag}` || kept.city !== 'تهران' || kept.version !== shop.version) problems.push(`an undecided row changed the party: ${kept.name}, ${kept.city}, v${kept.version}`);

    const other = await send([{ ...row, decision: 'same', decisionPartyId: shop.id + 100000 }]);
    if (other.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED') problems.push(`a decision about another party was used: ${summary(other)}`);

    const same = await send([{ ...row, decision: 'same', decisionPartyId: shop.id }]);
    const afterSame = await byId(shop.id);
    if (same.body?.updatedCount !== 1 || afterSame.name !== `shop ${tag}` || afterSame.city !== 'شیراز') problems.push(`«same» answered ${summary(same)} and left ${afterSame.name}, ${afterSame.city}`);

    const separate = await send([{ ...row, notes: 'VIP', decision: 'separate', decisionPartyId: shop.id }]);
    const created = (await live(tag)).find(c => c.name === `person ${tag}`);
    if (separate.body?.createdCount !== 1 || !created || created.phone !== '' || !created.notes?.includes(NOTE_WORD) || !phoneMatchKey(created.notes).endsWith(p.slice(-10)) || !created.notes.includes('VIP')) {
      problems.push(`«separate» answered ${summary(separate)} and made ${JSON.stringify(created && { phone: created.phone, notes: created.notes })}`);
    }
    const renamed = await send([{ name: `renamed ${tag}`, phone: p, decision: 'rename', decisionPartyId: shop.id }]);
    if (renamed.body?.updatedCount !== 1 || (await byId(shop.id)).name !== `renamed ${tag}`) problems.push(`«rename» answered ${summary(renamed)}`);
    return 'undecided and foreign decisions wrote nothing; same, separate and rename did exactly what they say';
  });

  await run('reg_party_import_shared_phone_in_file_v12', 'v12 party Excel: two rows of one file with one phone never become one party', async ({ tag, send, problems }) => {
    const p = phone(2);
    const first = await send([{ name: `first ${tag}`, phone: p }, { name: `second ${tag}`, phone: p }]);
    const names = (await live(tag)).map(c => c.name);
    if (first.body?.createdCount !== 1 || first.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED' || JSON.stringify(names) !== JSON.stringify([`first ${tag}`])) {
      problems.push(`the file answered ${summary(first)} and left ${JSON.stringify(names)}`);
    }
    const q = phone(3);
    const decided = await send([{ name: `third ${tag}`, phone: q }, { name: `fourth ${tag}`, phone: q, decision: 'separate' }]);
    const now = await live(tag);
    if (decided.body?.createdCount !== 2 || now.filter(c => c.phone === q).length !== 1) problems.push(`with «separate» the file answered ${summary(decided)}`);
    return 'the second row waited for a decision, and with it became its own party without the shared phone';
  });

  await run('reg_party_import_namesake_asks_v12', 'v12 party Excel: the same name with another phone waits for a decision; «separate» makes a party with a distinct name; a name of one party with the phone of another is refused', async ({ tag, send, problems }) => {
    const [a, b, c] = [phone(4), phone(5), phone(6)];
    const known = await createTestCustomer({ name: `ali ${tag}`, phone: a });
    const noPhone = await createTestCustomer({ name: `quiet ${tag}`, phone: '' });
    const asked = await send([{ name: `ali ${tag}`, phone: b }]);
    if (asked.body?.errors?.[0]?.code !== 'PARTY_DECISION_NEEDED' || (await byId(known.id)).phone !== a) problems.push(`a namesake with another phone answered ${summary(asked)}, phone ${(await byId(known.id)).phone}`);
    const separate = await send([{ name: `ali ${tag}`, phone: b, decision: 'separate' }]);
    const twin = (await live(tag)).find(r => r.phone === b);
    if (separate.body?.createdCount !== 1 || !twin || twin.name === `ali ${tag}` || !twin.name.startsWith(`ali ${tag} (`)) problems.push(`«separate» answered ${summary(separate)} and made «${twin?.name}»`);
    const moved = await send([{ name: `ali ${tag}`, phone: c, decision: 'same', decisionPartyId: known.id }]);
    if (moved.body?.updatedCount !== 1 || (await byId(known.id)).phone !== c) problems.push(`«same» with a new phone answered ${summary(moved)}`);
    const filled = await send([{ name: `quiet ${tag}`, phone: a }]);
    if (filled.body?.updatedCount !== 1 || (await byId(noPhone.id)).phone !== a) problems.push(`a first phone for a party without one answered ${summary(filled)}`);
    const mixed = await send([{ name: `quiet ${tag}`, phone: b, city: 'قم' }]);
    if (mixed.body?.errors?.length !== 1 || mixed.body.errors[0].code || (await byId(noPhone.id)).city === 'قم') problems.push(`a name and a phone of two parties answered ${summary(mixed)}`);
    return 'nothing was guessed for a namesake; a party without a phone got its first one; mixed identities were refused';
  });

  await run('reg_party_import_empty_cell_keeps_v12', 'v12 party Excel: a missing country keeps the stored one, an unchanged row writes nothing, and a row with an id never takes another party\'s name or phone', async ({ tag, send, problems }) => {
    const [a, b] = [phone(7), phone(8)];
    const abroad = await createTestCustomer({ name: `roma ${tag}`, phone: a, country: ITALY, city: 'رم' });
    const other = await createTestCustomer({ name: `other ${tag}`, phone: b });
    await send([{ name: `roma ${tag}`, city: 'میلان' }]);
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

  return results;
}
