import type request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { orm, pool } from '../../db/drizzle.js';
import { activityLogs, crmActivities, crmLeads, customers, documents, notifications, personnel, workflowInstances } from '../../db/schema.js';
import { LOST_LEAD_KEEP_HINT } from '../../lib/crm/lostLeadProforma.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { DocumentLifecycleService } from '../../services/documents/documentLifecycle.service.js';
import { proformaExpiredLink, VALID_DAY_PASSED } from '../../lib/documents/proformaValidity.js';
import { sendProformaExpiryNotices } from '../../services/documents/proformaExpiryNotices.js';
import { WorkflowTransitionExecutor } from '../../services/workflow/workflowTransitionExecutor.js';
import { WorkflowEngineService } from '../../services/workflow/workflowEngineService.js';
import { getDefaultWarehouseCode } from '../../services/inventory/warehouseResolver.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { assertNoProblems, type ShouldRun, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith } from './fiscalClosingTests.js';
import { brief, codeOf, ok, world } from './receiptsOnInvoicesV11Tests.js';

/**
 * v12 evaluation: the life of the proforma of a sales file: what the file's history says when the form only opens, a file
 * that is lost with its proforma still holding stock, and what the file shows of its document. Real Express routes on
 * PostgreSQL, each scenario in its own schema; each case is red on the code before it.
 */
interface Client {
  post: (url: string, body: unknown) => request.Test;
  put: (url: string, body: unknown) => Promise<request.Response>;
}
type NewLead = Partial<typeof crmLeads.$inferInsert>;

export async function runLeadProformaLifeV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const run = async (id: string, name: string, body: (problems: string[]) => Promise<string>) => {
    if (!shouldRun(id, 'v12', 'crm', 'lead_proforma_life')) return;
    await runCase(results, id, name, () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const details = await body(problems);
      assertNoProblems(problems);
      return details;
    }));
  };
  const expect = (problems: string[], label: string, actual: unknown, wanted: unknown) => {
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) problems.push(`${label}: ${JSON.stringify(actual)}, expected ${JSON.stringify(wanted)}`);
  };
  const newLead = async (over: NewLead) =>
    (await orm.insert(crmLeads).values({ title: 'lead', stage: 'lead', status: 'active', ...over }).returning())[0];
  const leadRow = async (id: number) => (await orm.select().from(crmLeads).where(eq(crmLeads.id, id)))[0];
  const historyOf = async (id: number) => orm.select().from(crmActivities).where(eq(crmActivities.leadId, id));
  const auditsOf = async (id: number) =>
    orm.select().from(activityLogs).where(and(eq(activityLogs.entity, 'فرصت فروش CRM'), eq(activityLogs.entityId, String(id))));

  await run('reg_lead_proforma_open_form_v12', 'opening the proforma form of a sales file writes in its history only when a customer was made', async problems => {
    const admin = await sandboxAdminClient();
    const lead = await newLead({ title: 'fresh', customerName: 'buyer of the file', phone: '09120000001' });
    const convert = (id: number) => admin.post(`/api/crm/leads/${id}/convert-to-customer`, {});

    const first = await convert(lead.id);
    const made = await leadRow(lead.id);
    if (first.status !== 200 || !made.customerId) problems.push(`the first opening: ${brief(first)}`);
    expect(problems, 'a customer was made', [first.body.customerCreated, (await historyOf(lead.id)).length, (await auditsOf(lead.id)).length], [true, 1, 1]);

    for (const again of [await convert(lead.id), await convert(lead.id)]) {
      expect(problems, 'an opening after it', [again.status, again.body.customerCreated, again.body.customer?.id], [200, false, made.customerId]);
    }
    const after = await leadRow(lead.id);
    expect(problems, 'rows after three openings', [(await historyOf(lead.id)).length, (await auditsOf(lead.id)).length, after.version], [1, 1, made.version]);

    // a customer that was found, not made: linked with its audit row, and no line in the history
    const [known] = await orm.select().from(customers).where(eq(customers.id, Number(made.customerId)));
    const second = await newLead({ title: 'second', customerName: known.name, phone: known.phone });
    const linked = await convert(second.id);
    expect(problems, 'a customer that was found', [linked.body.customerCreated, linked.body.customer?.id, (await historyOf(second.id)).length, (await auditsOf(second.id)).length], [false, known.id, 0, 1]);
    return 'one history row for the customer that was made; two more openings wrote nothing; a customer that was found has only its audit row';
  });

  /** a customer with an item of 92 in stock, and the proformas and invoices of a sales file on it */
  const shop = async (client: Client) => {
    await WorkflowEngineService.seedDefaultWorkflows();
    const location = String(await getDefaultWarehouseCode(orm));
    const item = await createTestItem({ type: 'product', stocks: { [location]: 92 } });
    const customer = await createTestCustomer();
    const today = await businessTodayIsoDate();
    const document = (over: object) => ({
      docType: 'invoice', status: 'proforma', refNumber: 'auto', date: today, location, buyer_name: customer.name, partyId: customer.id, inOut: 'out', ...over,
    });
    const file = (title: string) => newLead({ title, customerName: customer.name, customerId: customer.id });
    const issue = async (quantity: number, leadId?: number, by: Client = client): Promise<number> => {
      const res = await by.post('/api/documents', document({ crmLeadId: leadId, items: [{ itemId: item.id, quantity, unit_price: 100_000 }] }));
      if (!ok(res)) throw new Error(`a proforma of ${quantity}: ${brief(res)}`);
      return Number(res.body.docId);
    };
    return { file, issue, item, today, document };
  };
  const documentRow = async (id: number) => (await orm.select().from(documents).where(eq(documents.id, id)))[0];
  const openApprovals = async (id: number) => (await orm.select({ status: workflowInstances.status }).from(workflowInstances)
    .where(and(eq(workflowInstances.entityType, 'document'), eq(workflowInstances.entityId, String(id))))).filter(w => w.status === 'IN_PROGRESS').length;
  const finalize = (id: number) => DocumentLifecycleService.finalizeDocument(id, 'approver').then(() => 'final', (err: { code?: string }) => err.code ?? String(err));
  const lost = { stage: 'lost', lostReason: 'price' };

  await run('reg_lost_lead_proforma_v12', 'a file lost with its proforma still open asks about it; cancelled with the file, its goods are free for the next buyer', async problems => {
    const admin = await sandboxAdminClient();
    const { file, issue } = await shop(admin);
    const [first, second] = [await file('first'), await file('second')];
    const big = await issue(200, first.id);
    const small = await issue(5, second.id);
    expect(problems, 'approvals waiting for the big proforma', await openApprovals(big), 1);
    expect(problems, 'the small one while the big one holds the goods', await finalize(small), 'INSUFFICIENT_STOCK');

    const asked = await admin.put(`/api/crm/leads/${first.id}`, lost);
    expect(problems, 'lost without an answer', [asked.status, codeOf(asked), asked.body.details?.documentId], [409, 'CRM_LEAD_PROFORMA_DECISION_NEEDED', big]);
    const untouched = await leadRow(first.id);
    expect(problems, 'the file after the question', [untouched.stage, untouched.version, (await documentRow(big)).isDeleted], ['proposal', (await leadRow(first.id)).version, 0]);
    const byStatus = await admin.put(`/api/crm/leads/${first.id}`, { status: 'lost', lostReason: 'price' });
    expect(problems, 'lost by its status alone', codeOf(byStatus), 'CRM_LEAD_PROFORMA_DECISION_NEEDED');

    const closed = await admin.put(`/api/crm/leads/${first.id}`, { ...lost, proformaDecision: 'cancel' });
    const row = await leadRow(first.id);
    expect(problems, 'lost with the cancel', [closed.status, closed.body.stage, closed.body.hasProforma, closed.body.version], [200, 'lost', 0, row.version]);
    expect(problems, 'its proforma', [(await documentRow(big)).isDeleted, await openApprovals(big), row.proformaId], [1, 0, null]);
    expect(problems, 'the next buyer', await finalize(small), 'final');

    // opened again, the file has no proforma and holds nothing; a new one is issued as on any open file
    const reopened = await admin.put(`/api/crm/leads/${first.id}`, { stage: 'qualified' });
    expect(problems, 'opened again', [reopened.status, reopened.body.hasProforma], [200, 0]);
    const next = await issue(87, first.id);
    expect(problems, 'all that is left, for the file opened again', await finalize(next), 'final');
    const sold = await admin.put(`/api/crm/leads/${first.id}`, { ...lost, proformaDecision: 'cancel' });
    expect(problems, 'a file with a final invoice', [codeOf(sold), (await documentRow(next)).isDeleted], ['CRM_LEAD_SOLD', 0]);
    return 'asked with the document named; the cancel freed 200, closed the approval and let the 5 of the next file pass';
  });

  await run('reg_lost_lead_proforma_keep_v12', 'kept, the proforma of a lost file stays open and on the file, and a finalize at the same moment is never lost', async problems => {
    const admin = await sandboxAdminClient();
    const { file, issue } = await shop(admin);
    const lead = await file('kept');
    const id = await issue(10, lead.id);
    const kept = await admin.put(`/api/crm/leads/${lead.id}`, { ...lost, proformaDecision: 'keep' });
    expect(problems, 'kept', [kept.status, kept.body.stage, kept.body.proformaId, (await documentRow(id)).isDeleted, await openApprovals(id)], [200, 'lost', id, 0, 1]);
    const again = await admin.put(`/api/crm/leads/${lead.id}`, { lostReasonNote: 'a note' });
    expect(problems, 'an edit of a file that is lost already asks nothing', again.status, 200);

    // money stands on it: its cancel is refused as any void is, and the answer names the way to close the file without it
    const paidFile = await file('paid');
    const money = await world(admin);
    const paid = await money.doc('invoice', { id: Number(paidFile.customerId), name: String(paidFile.customerName) }, 1000, 'proforma', { crmLeadId: paidFile.id });
    const cheque = await money.cheque('received', 1000, { partyId: paidFile.customerId, partyName: paidFile.customerName, allocations: [{ documentId: paid, amount: 1000 }] });
    if (!ok(cheque)) problems.push(`a cheque on the proforma: ${brief(cheque)}`);
    const refused = await admin.put(`/api/crm/leads/${paidFile.id}`, { ...lost, proformaDecision: 'cancel' });
    expect(problems, 'a cancel with money on it', [refused.status, codeOf(refused), JSON.stringify(refused.body).includes(LOST_LEAD_KEEP_HINT), (await leadRow(paidFile.id)).stage, (await documentRow(paid)).isDeleted],
      [409, 'DOCUMENT_HAS_TREASURY_ROWS', true, 'proposal', 0]);

    // whoever is first wins: either the invoice stands and the file is won, or the proforma is void and the finalize is refused
    for (let i = 0; i < 4; i++) {
      const race = await file(`race ${i}`);
      const raced = await issue(1, race.id);
      const [closed, finalized] = await Promise.all([admin.put(`/api/crm/leads/${race.id}`, { ...lost, proformaDecision: 'cancel' }), finalize(raced)]);
      const [doc, after] = [await documentRow(raced), await leadRow(race.id)];
      const outcome = [doc.isDeleted, doc.status, after.stage, closed.status === 200, finalized === 'final'];
      const fits = [[0, 'final', 'won', false, true], [1, 'proforma', 'lost', true, false]].some(wanted => JSON.stringify(wanted) === JSON.stringify(outcome));
      if (!fits) problems.push(`race ${i}: ${JSON.stringify(outcome)} ${brief(closed)} ${finalized}`);
    }
    return 'kept as answered; four races left either an invoice on a won file or a void proforma on a lost one';
  });

  await run('reg_cancel_own_proforma_v12', 'a seller cancels their own open proforma and that of their file, never a colleague\'s or an invoice', async problems => {
    const admin = await sandboxAdminClient();
    const seller = await sandboxClientWith(['documents.view', 'documents.create', 'crm.view', 'crm.manage']);
    const other = await sandboxClientWith(['documents.view', 'documents.create']);
    const { file, issue } = await shop(admin);
    const cancel = async (by: Client, id: number, version?: number) => by.post(`/api/documents/${id}/cancel-proforma`, { version: version ?? (await documentRow(id)).version });

    const lead = await file('own');
    const own = await issue(3, lead.id, seller);
    expect(problems, 'a colleague', codeOf(await cancel(other, own)), 'PROFORMA_CANCEL_NOT_OWN');
    expect(problems, 'an older version', codeOf(await cancel(seller, own, 99)), 'OCC_CONFLICT');
    const done = await cancel(seller, own);
    const after = await leadRow(lead.id);
    expect(problems, 'the seller', [done.status, (await documentRow(own)).isDeleted, after.stage, after.hasProforma, await openApprovals(own)], [200, 1, 'proposal', 0, 0]);
    expect(problems, 'the same again', (await cancel(admin, own, 1)).status, 404);

    const [person] = await orm.insert(personnel).values({ fullName: 'seller of the file', userId: seller.userId }).returning({ id: personnel.id });
    const assigned = await newLead({ title: 'assigned', customerId: lead.customerId, assignedPersonnelId: person.id });
    const byAdmin = await issue(3, assigned.id);
    expect(problems, 'the seller of the file, of a proforma the admin recorded', (await cancel(seller, byAdmin)).status, 200);

    const invoice = await issue(2, undefined, seller);
    await finalize(invoice);
    expect(problems, 'an invoice', [codeOf(await cancel(seller, invoice)), codeOf(await cancel(admin, invoice)), (await documentRow(invoice)).isDeleted], ['DOCUMENT_NOT_OPEN_PROFORMA', 'DOCUMENT_NOT_OPEN_PROFORMA', 0]);

    // a user who manages files but issues no documents keeps the proforma; only «cancel» is refused
    const manager = await sandboxClientWith(['crm.view', 'crm.manage']);
    const theirs = await file('manager');
    const held = await issue(1, theirs.id);
    const refused = await manager.put(`/api/crm/leads/${theirs.id}`, { ...lost, proformaDecision: 'cancel' });
    expect(problems, 'a cancel by who issues none', [refused.status, codeOf(refused), (await leadRow(theirs.id)).stage, (await documentRow(held)).isDeleted], [403, 'PROFORMA_CANCEL_NOT_OWN', 'proposal', 0]);

    // closing a file is no way round it: a seller who may cancel their own keeps a colleague's, and their own goes with the file
    const colleagues = await seller.put(`/api/crm/leads/${theirs.id}`, { ...lost, proformaDecision: 'cancel' });
    expect(problems, 'a colleague\'s, with its file', [codeOf(colleagues), (await leadRow(theirs.id)).stage, (await documentRow(held)).isDeleted], ['PROFORMA_CANCEL_NOT_OWN', 'proposal', 0]);
    expect(problems, 'a colleague\'s, kept', (await seller.put(`/api/crm/leads/${theirs.id}`, { ...lost, proformaDecision: 'keep' })).status, 200);
    const mine = await file('mine');
    const ownOfFile = await issue(1, mine.id, seller);
    expect(problems, 'their own, with its file', [(await seller.put(`/api/crm/leads/${mine.id}`, { ...lost, proformaDecision: 'cancel' })).status, (await documentRow(ownOfFile)).isDeleted], [200, 1]);

    // an older proforma that only its file names is still that of the file's seller
    const older = await newLead({ title: 'older', customerId: lead.customerId, assignedPersonnelId: person.id });
    const unnamed = await issue(1, older.id);
    await orm.update(documents).set({ crmLeadId: null }).where(eq(documents.id, unnamed));
    expect(problems, 'an older proforma of the seller\'s file', [(await seller.get(`/api/crm/leads/${older.id}`)).body.document?.canCancel, (await cancel(seller, unnamed)).status], [true, 200]);
    return 'own and assigned cancelled with the file freed; a colleague, an older version and an invoice refused';
  });

  await run('reg_cancel_during_approval_v12', 'a proforma cancelled with its file while its last approval is being signed: one of the two waits, neither ends in a deadlock', async problems => {
    const admin = await sandboxAdminClient();
    const { file, issue, item } = await shop(admin);
    const lead = await file('signed now');
    const id = await issue(2, lead.id);
    const waiting = async () => (await orm.select().from(workflowInstances).where(and(eq(workflowInstances.entityType, 'document'), eq(workflowInstances.entityId, String(id)))))[0];
    type Graph = { states: { id: number; stateKey: string }[]; transitions: { id: number; fromStateId: number; toStateId: number }[] };
    const next = async (): Promise<{ instanceId: number; transitionId: number; to: string }> => {
      const instance = await waiting();
      const graph = instance.snapshotDsl as unknown as Graph;
      const keyOf = (stateId: number) => graph.states.find(s => s.id === stateId)?.stateKey ?? '';
      const step = graph.transitions.find(t => t.fromStateId === instance.currentStateId && !['rejected', 'draft'].includes(keyOf(t.toStateId)));
      if (!step) throw new Error(`no way on from ${keyOf(Number(instance.currentStateId))}`);
      return { instanceId: instance.id, transitionId: step.id, to: keyOf(step.toStateId) };
    };
    const sign = (step: { instanceId: number; transitionId: number }) => WorkflowTransitionExecutor.executeTransition({
      instanceId: step.instanceId, transitionId: step.transitionId, userName: 'approver', userRole: 'admin', userPermissions: ['*'],
    }).then(() => 'signed', (err: { code?: string; cause?: { code?: string } }) => `refused ${err.cause?.code ?? err.code ?? String(err)}`);
    let last = await next();
    for (let i = 0; i < 5 && last.to !== 'approved'; i++) {
      expect(problems, `the step to ${last.to}`, await sign(last), 'signed');
      last = await next();
    }

    const waiters = async (wanted: number) => {
      for (let i = 0; i < 100; i++) {
        const { rows } = await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database() AND query ILIKE ANY (ARRAY['%crm_leads%', '%"items"%', '%documents%', '%workflow_instances%'])`);
        if (rows[0].n >= wanted) return;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    };
    // the goods are held, so the cancel stops with the file locked and the approval comes behind it
    const holder = await pool.connect();
    let outcome: [request.Response, string];
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM items WHERE id = $1 FOR UPDATE', [item.id]);
      const closing = admin.put(`/api/crm/leads/${lead.id}`, { ...lost, proformaDecision: 'cancel' }).then(r => r);
      await waiters(1);
      const signing = sign(last);
      await waiters(2);
      await holder.query('COMMIT');
      outcome = await Promise.all([closing, signing]);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
    }
    const [closed, signed] = outcome;
    expect(problems, 'the cancel that was first', [closed.status, (await leadRow(lead.id)).stage, (await documentRow(id)).isDeleted, (await waiting()).status === 'IN_PROGRESS'], [200, 'lost', 1, false]);
    if (signed === 'signed' || /40P01|DEADLOCK/i.test(signed)) problems.push(`the approval behind it: ${signed}`);
    return `the file closed with its proforma; the approval that waited was told: ${signed}`;
  });

  await run('reg_lead_document_view_v12', 'a sales file shows the number, amount, status and last valid day of its proforma, and of its invoice once it is won', async problems => {
    const admin = await sandboxAdminClient();
    const seller = await sandboxClientWith(['crm.view', 'crm.manage', 'documents.create']);
    const reader = await sandboxClientWith(['crm.view']);
    const { file, issue } = await shop(admin);
    const lead = await file('shown');
    const url = `/api/crm/leads/${lead.id}`;
    const none = await admin.get(url);
    expect(problems, 'without a proforma', [none.status, none.body.document], [200, null]);
    const id = await issue(3, lead.id);
    const stored = await documentRow(id);
    const shown = (await seller.get(url)).body.document;
    expect(problems, 'the proforma', [shown?.id, shown?.refNumber, shown?.status, shown?.payable, shown?.currency, shown?.validUntil, shown?.version, shown?.canCancel],
      [id, stored.refNumber, 'proforma', 300_000, 'IRR', null, stored.version, false]);
    expect(problems, 'the admin may cancel it', (await admin.get(url)).body.document?.canCancel, true);
    expect(problems, 'a reader without documents', (await reader.get(url)).body.document, null);
    await finalize(id);
    const won = (await admin.get(url)).body;
    expect(problems, 'the invoice of the won file', [won.stage, won.document?.id, won.document?.status, won.document?.canCancel], ['won', id, 'final', false]);
    return 'the document of the file is read with it, for those who may read documents';
  });

  await run('reg_proforma_valid_until_v12', '«valid until»: the goods of a proforma are held through that day and free after it; a later day holds them again, and its seller is told once', async problems => {
    const admin = await sandboxAdminClient();
    const seller = await sandboxClientWith(['documents.create', 'documents.edit']);
    const { issue, item, today, document } = await shop(admin);
    const day = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const lines = (quantity: number) => [{ itemId: item.id, quantity, unit_price: 100_000 }];
    const create = (over: object) => seller.post('/api/documents', document({ items: lines(90), ...over }));
    const setDay = async (id: number, validUntil: string | null, version?: number) =>
      seller.put(`/api/documents/${id}/valid-until`, { validUntil, version: version ?? (await documentRow(id)).version });
    const past = (id: number, n: number) => orm.update(documents).set({ validUntil: day(n) }).where(eq(documents.id, id));

    expect(problems, 'before its own day', codeOf(await create({ validUntil: day(-1) })), 'DOCUMENT_VALID_UNTIL_BEFORE_DOCUMENT');
    expect(problems, 'on a final invoice', codeOf(await admin.post('/api/documents', document({ status: 'final', items: lines(1), validUntil: day(1) }))), 'DOCUMENT_VALID_UNTIL_TYPE');
    const made = await create({ validUntil: day(0) });
    const id = Number(made.body.docId);
    expect(problems, 'recorded', [made.status < 300, (await documentRow(id)).validUntil, (await documentRow(id)).createdById], [true, day(0), seller.userId]);
    const other = await issue(5);
    expect(problems, 'the last valid day still holds', await finalize(other), 'INSUFFICIENT_STOCK');

    await past(id, -1);
    expect(problems, 'no notice before the hour', await sendProformaExpiryNotices({ day: today, hour: 7 }), 0);
    await Promise.all([sendProformaExpiryNotices({ day: today, hour: 8 }), sendProformaExpiryNotices({ day: today, hour: 8 })]);
    const bell = () => orm.select().from(notifications).where(and(eq(notifications.userId, seller.userId), eq(notifications.type, 'proforma_expired')));
    expect(problems, 'the notice', (await bell()).map(n => n.link), [proformaExpiredLink(id, day(-1))]);

    // extended, the goods are held again; past the new day they are free for the next buyer
    const extended = await setDay(id, day(3));
    expect(problems, 'extended', [extended.status, extended.body.validUntil], [200, day(3)]);
    expect(problems, 'held again', await finalize(other), 'INSUFFICIENT_STOCK');
    expect(problems, 'an older version', codeOf(await setDay(id, null, 99)), 'OCC_CONFLICT');
    await past(id, -2);
    expect(problems, 'the next buyer after the day', await finalize(other), 'final');
    await sendProformaExpiryNotices({ day: today, hour: 9 });
    expect(problems, 'told again for the new day', (await bell()).length, 2);

    // one that ended long ago (it was a draft then, or the day was written late) is told too
    await past(id, -40);
    await sendProformaExpiryNotices({ day: today, hour: 9 });
    await sendProformaExpiryNotices({ day: today, hour: 10 });
    expect(problems, 'told late, once', (await bell()).length, 3);

    // a proforma of an earlier day: the answer says that a day in the past holds nothing, and who may not open the list gets the file
    const [person] = await orm.insert(personnel).values({ fullName: 'seller of the file', userId: seller.userId }).returning({ id: personnel.id });
    const file = await newLead({ title: 'late', assignedPersonnelId: person.id });
    const old = await admin.post('/api/documents', document({ date: day(-10), items: lines(1), crmLeadId: file.id }));
    if (!ok(old)) throw new Error(brief(old));
    const late = Number(old.body.docId);
    const passed = await setDay(late, day(-5));
    expect(problems, 'a day in the past', [passed.status, (passed.body.warnings ?? []).includes(VALID_DAY_PASSED)], [200, true]);
    await sendProformaExpiryNotices({ day: today, hour: 11 });
    expect(problems, 'the link of a seller who may not open the list', (await bell()).some(n => n.link === proformaExpiredLink(late, day(-5), file.id)), true);

    // its seller gone, the managers stand in: told once in all, not again to who becomes one later, nor of a day the seller was told of
    const everyBell = () => orm.select().from(notifications).where(eq(notifications.type, 'proforma_expired'));
    await sandboxClientWith(['crm.manage']);
    const orphan = await issue(1);
    await orm.update(documents).set({ createdById: null, validUntil: day(-1) }).where(eq(documents.id, orphan));
    const before = (await everyBell()).length;
    const managers = await sendProformaExpiryNotices({ day: today, hour: 11 });
    expect(problems, 'the managers', [managers > 0, (await everyBell()).length], [true, before + managers]);
    await sandboxClientWith(['crm.manage']);
    expect(problems, 'a manager who came later', await sendProformaExpiryNotices({ day: today, hour: 12 }), 0);
    await orm.update(documents).set({ createdById: null }).where(eq(documents.id, id));
    await past(id, -40);
    expect(problems, 'a day its seller was told of', await sendProformaExpiryNotices({ day: today, hour: 12 }), 0);

    const short = await setDay(id, day(5));
    expect(problems, 'extended without enough stock: the seller is warned', [short.status, (short.body.warnings ?? []).length], [200, 1]);
    const off = await setDay(id, null);
    expect(problems, 'taken off', [off.status, (await documentRow(id)).validUntil], [200, null]);
    expect(problems, 'on an invoice', codeOf(await setDay(other, day(3))), 'DOCUMENT_VALID_UNTIL_TYPE');

    // an edit that does not name the day keeps it, also when it has passed; and a proforma past its day can still be finalized
    const small = Number((await create({ items: lines(1), validUntil: day(1) })).body.docId);
    await past(small, -1);
    const edited = await seller.put(`/api/documents/${small}`, { notes: 'edited', version: (await documentRow(small)).version });
    expect(problems, 'an edit', [edited.status, (await documentRow(small)).validUntil], [200, day(-1)]);
    await setDay(id, day(0));
    await past(id, -1);
    expect(problems, 'finalized after its day', await finalize(small), 'final');

    const settings = (value: string) => admin.post('/api/settings', { settings: [{ key: 'proforma_valid_days', value }] });
    expect(problems, 'the setting', [(await settings('0')).status, (await settings('abc')).status, (await settings('10')).status, (await settings('')).status], [422, 422, 200, 200]);
    return 'held through the last day, free after it, held again when extended; the seller told once for each day';
  });

  return results;
}
