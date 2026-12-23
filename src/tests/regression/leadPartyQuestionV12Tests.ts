import request from 'supertest';
import { and, desc, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, crmActivities, crmLeads, crmLeadStageHistory, customers } from '../../db/schema.js';
import { resolveSiteCustomer } from '../../services/storefront/storefrontCustomer.js';
import { findActiveCustomerByPhone } from '../../services/customers/customerIdentity.js';
import { namesakeCustomerName } from '../../lib/customers/partyMatch.js';
import { openedNow } from '../setup/openedRecord.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { LEAD_PARTY_QUESTION_CODE, type LeadPartyQuestion } from '../../lib/customers/leadParty.js';

/**
 * Full review fixes, package 8, piece 1: who a sales file belongs to, and a party's numbers. A shared phone or a shared
 * name alone links nothing: the server answers with the parties it may be, and writes only after the seller's answer. The
 * phone field and the contact people of a party stay in step, and every number of a party finds it. Each case is red on the
 * code before it.
 */
const SHARED_NUMBER_NOTE = 'تلفن مشترک';
type ShouldRun = (id: string, ...extra: string[]) => boolean;
interface Body {
  id: number; customerId: number | null; notes?: string; code?: string; details?: LeadPartyQuestion; error?: string;
  version?: number; phone?: string; contactName?: string; customer?: { id: number } | null;
}
interface Ctx {
  tag: string;
  /** a mobile number of this run: 0912, the run's digits, then `n` */
  mobile: (n: number) => string;
  send: (method: 'post' | 'put', url: string, body?: object) => Promise<{ status: number; body: Body }>;
  lead: (over: object) => Promise<{ status: number; body: Body }>;
  party: (over: { name: string; phone?: string; contactName?: string; contacts?: object[] }) => Promise<typeof customers.$inferSelect>;
  stored: (id: number) => Promise<typeof customers.$inferSelect>;
  problems: string[];
}

export async function runLeadPartyQuestionV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const { businessTodayIsoDate } = await import('../../lib/businessClock.js');

  const run = async (id: string, name: string, body: (ctx: Ctx) => Promise<string>) => {
    if (!shouldRun(id, 'v12', 'customer', 'crm', 'lead_party')) return;
    const tStart = Date.now();
    const digits = `${String(Date.now()).slice(-5)}${results.length}`;
    const tag = `lpq${digits}`;
    const problems: string[] = [];
    try {
      const app = await getTestApp();
      const admin = await getAdminSession();
      const today = await businessTodayIsoDate();
      const send: Ctx['send'] = async (method, url, payload = {}) =>
        request(app)[method](url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken)
          .send(method === 'put' ? await openedNow(url, payload) : payload) as unknown as Promise<{ status: number; body: Body }>;
      const details = await body({
        tag, problems, send,
        mobile: n => `0912${digits}${n}`,
        lead: over => send('post', '/api/crm/leads', { title: `lead ${tag}`, expectedCloseDate: today, ...over }),
        party: async over => createTestCustomer({ ...over, name: `${over.name} ${tag}` }) as Promise<typeof customers.$inferSelect>,
        stored: async partyId => (await orm.select().from(customers).where(eq(customers.id, partyId)))[0],
      });
      if (problems.length) throw new Error(problems.join(' | '));
      results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart, details }));
    } catch (err) {
      results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart, error: err instanceof Error ? err.message : String(err) }));
    } finally {
      const leads = (await orm.select({ id: crmLeads.id }).from(crmLeads).where(like(crmLeads.title, `%${tag}%`))).map(r => r.id);
      if (leads.length) {
        await orm.delete(crmActivities).where(inArray(crmActivities.leadId, leads)).catch(() => undefined);
        await orm.delete(crmLeadStageHistory).where(inArray(crmLeadStageHistory.leadId, leads)).catch(() => undefined);
        await orm.delete(crmLeads).where(inArray(crmLeads.id, leads)).catch(() => undefined);
      }
      await orm.update(customers).set({ isDeleted: 1 }).where(like(customers.name, `%${tag}%`)).catch(() => undefined);
    }
  };

  const expect = (problems: string[], label: string, actual: unknown, wanted: unknown) => {
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) problems.push(`${label}: ${JSON.stringify(actual)}, expected ${JSON.stringify(wanted)}`);
  };
  const asked = (answer: { status: number; body: Body }) =>
    (answer.status === 409 && answer.body.code === LEAD_PARTY_QUESTION_CODE ? (answer.body.details?.candidates ?? []).map(c => [c.id, c.by]) : `not asked: ${answer.status} customer ${answer.body.customerId}`);

  await run('reg_lead_party_question_v12', 'a sales file with only the name or only the phone of a party asks who it is, and writes nothing before the answer', async ({ tag, mobile, lead, party, stored, problems }) => {
    const first = await party({ name: 'reza', phone: mobile(1) });
    const name = first.name;

    const namesake = await lead({ customerName: name, phone: mobile(2) });
    expect(problems, 'same name, other phone', asked(namesake), [[first.id, 'name']]);
    const byPhone = await lead({ company: `company ${tag}`, customerName: 'x', phone: mobile(1) });
    expect(problems, 'same phone, other name', asked(byPhone), [[first.id, 'phone']]);
    expect(problems, 'files written before the answer', (await orm.select({ id: crmLeads.id }).from(crmLeads).where(like(crmLeads.title, `%${tag}%`))).length, 0);

    const same = await lead({ customerName: name, phone: mobile(2), partyDecision: { choice: 'same', partyId: first.id } });
    expect(problems, 'answer «same»', [same.status, same.body.customerId], [201, first.id]);
    if (!String(same.body.notes ?? '').includes('تلفن پرونده')) problems.push('the other phone is not in the notes of the file');

    const other = await lead({ customerName: name, phone: mobile(2), partyDecision: { choice: 'separate', seenPartyIds: [first.id] } });
    const second = await stored(Number(other.body.customerId));
    if (!second || second.id === first.id) problems.push(`answer «new»: linked to ${other.body.customerId}`);
    else expect(problems, 'the new namesake', [second.name.startsWith(`${name} (`), second.phone], [true, mobile(2)]);
    expect(problems, 'the first party', await stored(first.id).then(p => [p.name, p.phone, p.version]), [name, mobile(1), first.version]);

    // the same person again: the name and the phone together say who it is
    const again = await lead({ customerName: name, phone: mobile(2) });
    expect(problems, 'the namesake again', [again.status, again.body.customerId], [201, second?.id]);

    const sharedPhone = await lead({ company: `company ${tag}`, phone: mobile(1), partyDecision: { choice: 'separate', seenPartyIds: [first.id] } });
    const third = await stored(Number(sharedPhone.body.customerId));
    expect(problems, 'a new party on a shared phone', [third?.name, third?.phone, String(third?.notes).includes(SHARED_NUMBER_NOTE)], [`company ${tag}`, '', true]);
    const thirdAgain = await lead({ company: `company ${tag}`, phone: mobile(1) });
    expect(problems, 'the party on the shared phone again', [thirdAgain.status, thirdAgain.body.customerId], [201, third?.id]);
    const [audit] = await orm.select({ details: activityLogs.details }).from(activityLogs)
      .where(and(eq(activityLogs.entityId, String(third?.id)), eq(activityLogs.entity, 'طرف حساب'), eq(activityLogs.action, 'CREATE'))).orderBy(desc(activityLogs.id)).limit(1);
    if (!JSON.stringify(audit?.details ?? '').includes('otherThan')) problems.push('the audit row does not name the parties the seller saw');
    return 'asked twice with the party and the reason, nothing written; «same» linked, «new» made a distinct party, and each was found again by itself';
  });

  await run('reg_lead_party_conflict_v12', 'the name of one party with the phone of another asks with both; an answer about a party not seen is asked again', async ({ mobile, lead, party, problems }) => {
    const named = await party({ name: 'named', phone: mobile(1) });
    const holder = await party({ name: 'holder', phone: mobile(2) });
    const body = { customerName: named.name, phone: mobile(2) };
    const question = await lead(body);
    expect(problems, 'conflict', asked(question), [[holder.id, 'phone'], [named.id, 'name']]);
    expect(problems, '«new» without having seen both', asked(await lead({ ...body, partyDecision: { choice: 'separate', seenPartyIds: [named.id] } })), [[holder.id, 'phone'], [named.id, 'name']]);
    expect(problems, '«same» as a party it cannot be', asked(await lead({ ...body, partyDecision: { choice: 'same', partyId: 2147483000 } })), [[holder.id, 'phone'], [named.id, 'name']]);
    const picked = await lead({ ...body, partyDecision: { choice: 'same', partyId: holder.id } });
    expect(problems, 'the holder picked', [picked.status, picked.body.customerId], [201, holder.id]);
    const byId = await lead({ ...body, customerId: named.id });
    expect(problems, 'a party chosen from the list', [byId.status, byId.body.customerId], [201, named.id]);
    // a new customer with the name of one party and the phone of another is found again by the two together
    const both = await lead({ ...body, partyDecision: { choice: 'separate', seenPartyIds: [named.id, holder.id] } });
    const bothAgain = await lead(body);
    expect(problems, 'the separate party again', [both.status, bothAgain.status, bothAgain.body.customerId], [201, 201, both.body.customerId]);
    if ([named.id, holder.id].includes(Number(both.body.customerId))) problems.push('no separate party was made');
    // but not in place of the party that has the very name and one of the numbers: the seller is asked, with all of them
    const more = await lead({ customerName: named.name, phone: `${mobile(1)}, ${mobile(2)}` });
    expect(problems, 'the numbers of both namesakes', asked(more), [[named.id, 'phone'], [holder.id, 'phone'], [both.body.customerId, 'phone']]);
    await orm.update(customers).set({ phone: '' }).where(eq(customers.id, holder.id));
    const refusedOne = await lead({ ...body, partyDecision: { choice: 'separate', seenPartyIds: [named.id] } });
    expect(problems, 'the separate party after its number was given up', [refusedOne.status, refusedOne.body.customerId], [201, both.body.customerId]);
    // the name a new party would get is taken by one that has another phone by now
    const renamed = await party({ name: 'renamed', phone: mobile(4) });
    await orm.update(customers).set({ name: namesakeCustomerName(named.name, mobile(3)) }).where(eq(customers.id, renamed.id));
    const taken = await lead({ customerName: named.name, phone: mobile(3), partyDecision: { choice: 'separate', seenPartyIds: [named.id] } });
    expect(problems, 'a name that is taken', [taken.status, taken.body.code], [422, 'CRM_PARTY_NAME_TAKEN']);
    return 'both parties shown, a stale answer asked again, a party picked from the list linked at once';
  });

  await run('reg_lead_party_certain_v12', 'a contact person with the phone, or a file with only a phone, is linked without a question', async ({ tag, mobile, lead, party, problems }) => {
    const gallery = await party({ name: 'gallery', phone: `${mobile(1)}, ${mobile(2)}`, contactName: `maryam ${tag}`, contacts: [{ id: '1', name: `maryam ${tag}`, role: 'buyer', phone: mobile(1), isPrimary: true }] });
    const person = await lead({ customerName: `Maryam ${tag}`, phone: mobile(1) });
    expect(problems, 'the contact person', [person.status, person.body.customerId], [201, gallery.id]);
    const phoneOnly = await lead({ phone: mobile(2) });
    expect(problems, 'only a phone', [phoneOnly.status, phoneOnly.body.customerId], [201, gallery.id]);
    // the number of another person of the party is not this person's
    await orm.update(customers).set({ contacts: [...(gallery.contacts as object[]), { id: '2', name: `sara ${tag}`, phone: mobile(3) }] }).where(eq(customers.id, gallery.id));
    expect(problems, 'the number of a colleague', asked(await lead({ customerName: `maryam ${tag}`, phone: mobile(3) })), [[gallery.id, 'phone']]);

    // two older parties share a number: a new customer who gave only that number is found again by it
    const twin = await party({ name: 'twin', phone: mobile(2) });
    const phoneQuestion = await lead({ phone: mobile(2) });
    expect(problems, 'a phone of two parties', asked(phoneQuestion), [[gallery.id, 'phone'], [twin.id, 'phone']]);
    const made = await lead({ phone: mobile(2), partyDecision: { choice: 'separate', seenPartyIds: [gallery.id, twin.id] } });
    const again = await lead({ phone: `+98${mobile(2).slice(1)}` });
    expect(problems, 'the party of the phone alone again', [made.status, again.status, again.body.customerId], [201, 201, made.body.customerId]);
    // one person of two companies on one number: the file has to say which
    const firm = await lead({ company: `firm ${tag}`, customerName: `maryam ${tag}`, phone: mobile(1), partyDecision: { choice: 'separate', seenPartyIds: [gallery.id] } });
    const either = await lead({ customerName: `maryam ${tag}`, phone: mobile(1) });
    expect(problems, 'a person of two companies', asked(either), [[gallery.id, 'phone'], [firm.body.customerId, 'phone']]);
    expect(problems, 'the shared number is shown', either.body.details?.candidates[1].phone, toPersianDigits(mobile(1)));
    const wider = await lead({ phone: `${mobile(2)}, ${mobile(6)}` });
    expect(problems, 'more numbers than that party has', asked(wider), [[gallery.id, 'phone'], [twin.id, 'phone'], [made.body.customerId, 'phone']]);
    await orm.update(customers).set({ name: `renamed ${tag}` }).where(eq(customers.id, Number(made.body.customerId)));
    expect(problems, 'that party under its real name', asked(await lead({ phone: mobile(2) })), [[gallery.id, 'phone'], [twin.id, 'phone'], [made.body.customerId, 'phone']]);
    return 'the first and the last number of the field both find the party';
  });

  await run('reg_lead_party_edit_convert_v12', 'moving a file to another stage does not look for its party; the conversion asks, and may take a new party in place of the linked one', async ({ mobile, tag, lead, party, send, problems }) => {
    const owner = await party({ name: 'owner', phone: mobile(1) });
    // a file of the site has no party yet
    const [site] = await orm.insert(crmLeads).values({ title: `site ${tag}`, customerName: `visitor ${tag}`, phone: mobile(1), stage: 'lead', status: 'active' }).returning();
    const moved = await send('put', `/api/crm/leads/${site.id}`, { stage: 'qualified' });
    expect(problems, 'stage only', [moved.status, moved.body.customerId], [200, null]);
    expect(problems, 'conversion', asked(await send('post', `/api/crm/leads/${site.id}/convert-to-customer`)), [[owner.id, 'phone']]);
    const linked = await send('post', `/api/crm/leads/${site.id}/convert-to-customer`, { partyDecision: { choice: 'same', partyId: owner.id } });
    expect(problems, 'conversion with an answer', [linked.status, linked.body.customer?.id], [200, owner.id]);
    const separate = await send('post', `/api/crm/leads/${site.id}/convert-to-customer`, { partyDecision: { choice: 'separate', seenPartyIds: [owner.id] } });
    const [now] = await orm.select({ customerId: crmLeads.customerId }).from(crmLeads).where(eq(crmLeads.id, site.id));
    if (separate.status !== 200 || !separate.body.customer || separate.body.customer.id === owner.id || now.customerId !== separate.body.customer.id) {
      problems.push(`a new party in place of the linked one: ${separate.status} ${JSON.stringify(separate.body).slice(0, 200)}`);
    }
    // the file is linked to one party but names a second one: the answer to the next question wins over the link
    const second = await party({ name: 'second', phone: mobile(4) });
    const [linkedFile] = await orm.insert(crmLeads).values({ title: `chain ${tag}`, customerId: owner.id, customerName: second.name, phone: mobile(5), stage: 'lead', status: 'active' }).returning();
    const convertAs = (partyDecision: object) => send('post', `/api/crm/leads/${linkedFile.id}/convert-to-customer`, { partyDecision });
    expect(problems, 'not the linked one', asked(await convertAs({ choice: 'separate', seenPartyIds: [owner.id] })), [[second.id, 'name']]);
    const other = await convertAs({ choice: 'same', partyId: second.id });
    expect(problems, 'the second party in place of the linked one', [other.status, other.body.customer?.id], [200, second.id]);
    // a refused party is not taken again because another one uses the number too
    const plain = await party({ name: 'plain' });
    const noted = await lead({ company: `noted ${tag}`, phone: mobile(4), partyDecision: { choice: 'separate', seenPartyIds: [second.id] } });
    await orm.update(customers).set({ phone: '' }).where(eq(customers.id, second.id));
    const refused = await lead({ customerName: plain.name, phone: mobile(4), partyDecision: { choice: 'separate', seenPartyIds: [plain.id] } });
    expect(problems, 'a refused party', asked(refused), [[noted.body.customerId, 'phone'], [plain.id, 'name']]);
    const edited = await lead({ customerName: `other ${tag}`, phone: mobile(3) });
    expect(problems, 'an edit to the phone of another party', asked(await send('put', `/api/crm/leads/${edited.body.id}`, { customerId: '', phone: mobile(1) })), [[owner.id, 'phone'], [separate.body.customer?.id, 'phone'], [edited.body.customerId, 'name']]);
    return 'a stage move kept the file without a party, the conversion asked, and a wrong link was replaced by a new party';
  });

  await run('reg_party_fields_follow_contacts_v12', 'editing a contact person\'s number changes the phone field too, and a number only the field holds is kept', async ({ mobile, party, stored, send, tag, problems }) => {
    const person = { id: '1', name: `ali ${tag}`, role: 'buyer', phone: mobile(1), isPrimary: true };
    const p = await party({ name: 'two', phone: `${mobile(1)}, ${mobile(2)}`, contactName: person.name, contacts: [person] });
    const edited = await send('put', `/api/customers/${p.id}`, { contacts: [{ ...person, name: `reza ${tag}`, phone: mobile(3) }], version: p.version });
    expect(problems, 'edit', edited.status, 200);
    let now = await stored(p.id);
    expect(problems, 'fields after the edit', [now.phone, now.contactName], [`${mobile(3)}, ${mobile(2)}`, `reza ${tag} (buyer)`]);
    // the form says the fields itself, so a number the user removed goes
    await send('put', `/api/customers/${p.id}`, { contacts: [{ ...person, phone: mobile(3) }], phone: mobile(3), contactName: person.name, version: now.version });
    now = await stored(p.id);
    expect(problems, 'fields the form sent', [now.phone, now.contactName], [mobile(3), person.name]);
    // a party without contact people keeps the numbers of its field when only people are sent
    const old = await party({ name: 'old', phone: `${mobile(7)}, ${mobile(8)}` });
    await send('put', `/api/customers/${old.id}`, { contacts: [{ id: '1', name: 'x', phone: mobile(7), isPrimary: true }], version: old.version });
    expect(problems, 'the numbers of an older party', (await stored(old.id)).phone, `${mobile(7)}, ${mobile(8)}`);
    const noName = await send('post', '/api/customers', { name: `role only ${tag}`, contacts: [{ id: '1', name: '', role: 'buyer', phone: mobile(5), isPrimary: true }] });
    expect(problems, 'a contact with a role and no name', [noName.status, (await stored(noName.body.id)).contactName], [200, '']);
    return 'the fields followed the contact people, by the server and by the form';
  });

  await run('reg_party_every_number_v12', 'each number of a party finds it and is refused to another party; an older shared number does not stop an edit', async ({ mobile, party, stored, send, tag, problems }) => {
    const p = await party({ name: 'office', phone: `${mobile(1)}, ${mobile(2)}`, contacts: [{ id: '1', name: 'a', phone: mobile(1), isPrimary: true }, { id: '2', name: 'b', phone: mobile(3) }] });
    for (const n of [1, 2, 3]) expect(problems, `number ${n}`, (await findActiveCustomerByPhone(mobile(n)))?.id, p.id);
    // an order of the shop or of the site names its buyer by the phone (TD-703), and two parties never hold one phone (TD-419)
    const buyer = { name: `buyer ${tag}`, city: '', address: '' };
    for (const n of [1, 3]) {
      const site = await orm.transaction(tx => resolveSiteCustomer(tx, 'test', { ...buyer, phone: mobile(n) }));
      expect(problems, `a site order with number ${n}`, site.id, p.id);
    }
    const taken = await send('post', '/api/customers', { name: `second ${tag}`, contacts: [{ id: '1', name: 'c', phone: mobile(1), isPrimary: true }, { id: '2', name: 'd', phone: mobile(6) }] });
    expect(problems, 'the first number at another party', taken.status, 400);
    // a party whose whole field is the number keeps its orders, although an older party has it among others
    const alone = await party({ name: 'alone', phone: mobile(1) });
    expect(problems, 'the party of the number alone', (await findActiveCustomerByPhone(mobile(1)))?.id, alone.id);
    const kept = await send('put', `/api/customers/${alone.id}`, { contacts: [{ id: '1', name: 'e', phone: mobile(1), isPrimary: true }], address: 'x', version: alone.version });
    expect(problems, 'an edit with the older shared number', [kept.status, (await stored(alone.id)).phone], [200, mobile(1)]);
    const added = await send('put', `/api/customers/${alone.id}`, { contacts: [{ id: '1', name: 'e', phone: mobile(1), isPrimary: true }, { id: '2', name: 'f', phone: mobile(3) }], version: alone.version + 1 });
    expect(problems, 'a number of another party added', added.status, 400);
    return 'first, second and contact numbers all count, only new numbers are checked';
  });

  await run('reg_lead_party_race_v12', 'two files saved at once for one new customer make one party', async ({ mobile, tag, lead, problems }) => {
    const body = { customerName: `race ${tag}`, phone: mobile(1) };
    const answers = await Promise.all([lead(body), lead(body), lead(body)]);
    expect(problems, 'answers', answers.map(a => a.status), [201, 201, 201]);
    expect(problems, 'parties', new Set(answers.map(a => a.body.customerId)).size, 1);
    return 'one party for the three files';
  });

  return results;
}
