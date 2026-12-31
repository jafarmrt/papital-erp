import type request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { activityLogs, crmActivities, crmLeads, customers, documents, personnel, workflowInstances } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { DocumentLifecycleService } from '../../services/documents/documentLifecycle.service.js';
import { WorkflowEngineService } from '../../services/workflow/workflowEngineService.js';
import { getDefaultWarehouseCode } from '../../services/inventory/warehouseResolver.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { assertNoProblems, type ShouldRun, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith } from './fiscalClosingTests.js';
import { brief, codeOf, ok } from './receiptsOnInvoicesV11Tests.js';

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
    return { file, issue };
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
    expect(problems, 'a cancel by who issues none', [refused.status, codeOf(refused), (await leadRow(theirs.id)).stage, (await documentRow(held)).isDeleted], [403, 'PROFORMA_CANCEL_NOT_ALLOWED', 'proposal', 0]);
    return 'own and assigned cancelled with the file freed; a colleague, an older version and an invoice refused';
  });

  return results;
}
