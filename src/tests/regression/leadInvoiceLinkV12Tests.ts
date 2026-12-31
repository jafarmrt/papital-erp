import { and, eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { crmActivities, crmLeadStageHistory, crmLeads, documents, notifications } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import type { LinkableInvoicePage } from '../../lib/crm/leadInvoiceLink.js';
import { linkRecordedInvoice } from '../../services/crm/leadInvoiceLink.js';
import { DocumentService } from '../../services/document.service.js';
import { getDefaultWarehouseCode } from '../../services/inventory/warehouseResolver.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith } from './fiscalClosingTests.js';
import { brief, codeOf, ok } from './receiptsOnInvoicesV11Tests.js';

/**
 * Request 24 of the 1405 data entry: a recorded final invoice is put on an open sales file of its customer, which moves to
 * won; nothing of the invoice changes, and its void frees the file. Real Express routes and services on PostgreSQL, each
 * scenario in its own schema. Red before this change: the two routes did not exist, and a void outside the documents route
 * (an online order that was cancelled) left the file won on a voided invoice.
 */

type Admin = Awaited<ReturnType<typeof sandboxAdminClient>>;
type LeadRow = typeof crmLeads.$inferSelect;

const leadOf = async (id: number): Promise<LeadRow> => (await orm.select().from(crmLeads).where(eq(crmLeads.id, id)))[0];
const stateOf = (l: LeadRow) => `${l.stage}/${l.status}/${l.hasProforma}/${l.proformaId ?? '-'}`;

/** everything of the invoice and of the stock and books behind it, without the link and the version */
async function traceOf(docId: number): Promise<string> {
  const res = await orm.execute(sql`SELECT jsonb_build_object(
    'doc', (SELECT to_jsonb(d) - 'crm_lead_id' - 'version' FROM documents d WHERE d.id = ${docId}),
    'lines', (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM document_items i WHERE i.document_id = ${docId}),
    'kardex', (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM transactions t),
    'stock', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.item_id, s.warehouse_code) FROM item_warehouse_stocks s),
    'vouchers', (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM journal_vouchers v),
    'rows', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM journal_voucher_items r),
    'money', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM treasury_transactions m))::text AS t`);
  return (res.rows[0] as { t: string }).t;
}

async function scene() {
  const admin = await sandboxAdminClient();
  const today = await businessTodayIsoDate();
  const main = String(await getDefaultWarehouseCode(orm));
  const item = await createTestItem({ type: 'product', stocks: { [main]: 100 }, weightedAverageCost: 1_000 });
  const customer = await createTestCustomer({ partyType: 'customer' });
  const other = await createTestCustomer({ partyType: 'customer' });
  const issue = async (party: { id: number; name: string }, extra: Record<string, unknown> = {}) => {
    const res = await admin.post('/api/documents', {
      docType: 'invoice', status: 'final', refNumber: 'auto', date: today, location: main, buyer_name: party.name, partyId: party.id, inOut: 'out',
      items: [{ itemId: item.id, quantity: 2, unit_price: 100_000 }], ...extra,
    });
    const id = Number(res.body?.docId);
    if (!ok(res) || !id) throw new Error(`the document was not issued: ${brief(res)}`);
    const [doc] = await orm.select({ id: documents.id, refNumber: documents.refNumber }).from(documents).where(eq(documents.id, id));
    return doc;
  };
  const file = async (title: string, extra: Partial<typeof crmLeads.$inferInsert> = {}) =>
    (await orm.insert(crmLeads).values({ title, customerId: customer.id, customerName: customer.name, stage: 'proposal', status: 'active', ...extra }).returning())[0];
  return { admin, customer, other, issue, file };
}
const link = async (client: Admin | Awaited<ReturnType<typeof sandboxClientWith>>, leadId: number, documentId: number, version?: number) =>
  client.post(`/api/crm/leads/${leadId}/link-invoice`, { documentId, version: version ?? (await leadOf(leadId)).version });

export async function runLeadInvoiceLinkV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const main = 'reg_lead_recorded_invoice_link_v12';
  if (shouldRun(main, 'crm', 'lead', 'documents', 'invoice')) {
    await runCase(results, main, 'v12 (request 24): a recorded final invoice chosen from the open sales file of its customer moves the file to won with its history, note and notice; the invoice, its Kardex, stock, voucher and money stay as they were; its void brings the file back to proposal, free for another invoice, also when an online order voids it', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const { admin, customer, other, issue, file } = await scene();
      const colleague = await sandboxClientWith(['crm.view', 'crm.manage']);
      const lead = await file('open file');
      const first = await issue(customer);
      const second = await issue(customer);
      const foreign = await issue(other);
      const proforma = await issue(customer, { status: 'proforma' });
      const heldBy = await file('file with its own proforma');
      const held = await issue(customer);
      await orm.update(crmLeads).set({ hasProforma: 1, proformaId: held.id }).where(eq(crmLeads.id, heldBy.id));

      const listOf = async (query = '') => (await admin.get(`/api/crm/leads/${lead.id}/linkable-invoices${query}`)).body as LinkableInvoicePage;
      const list = await listOf();
      const ids = (list.data ?? []).map(d => d.id).sort((a, b) => a - b);
      if (JSON.stringify(ids) !== JSON.stringify([first.id, second.id]) || list.total !== 2) problems.push(`the list holds ${JSON.stringify(ids)} of ${list.total}, expected ${first.id} and ${second.id} (not another customer's ${foreign.id}, the proforma ${proforma.id} or ${held.id}, which another file has)`);
      if (list.data?.[0]?.payableAmount !== 200_000 || !list.data[0].date || !list.data[0].refNumber) problems.push(`a listed invoice reads ${JSON.stringify(list.data?.[0])}, expected its number, date and 200,000`);
      const paged = await listOf('?page=2&limit=1');
      if (paged.data?.length !== 1 || paged.total !== 2 || paged.page !== 2) problems.push(`the second page of one reads ${JSON.stringify(paged)}`);
      const searched = await listOf(`?search=${encodeURIComponent(first.refNumber)}`);
      if (JSON.stringify(searched.data?.map(d => d.id)) !== JSON.stringify([first.id])) problems.push(`searching ${first.refNumber} found ${JSON.stringify(searched.data)}, expected that invoice alone`);
      const byBuyer = await listOf(`?search=${encodeURIComponent(customer.name)}`);
      if (byBuyer.total !== 0) problems.push(`searching the buyer's name, which every row has, found ${byBuyer.total} invoices, expected 0 (the search reads the number)`);

      const before = await traceOf(first.id);
      const linked = await link(admin, lead.id, first.id);
      if (!ok(linked)) throw new Error(`the link returned ${brief(linked)}`);
      if (await traceOf(first.id) !== before) problems.push('the link changed the invoice, its stock, its books or its money');
      const won = await leadOf(lead.id);
      if (stateOf(won) !== `won/won/1/${first.id}`) problems.push(`after the link the file is ${stateOf(won)}, expected won/won/1/${first.id}`);
      const [named] = await orm.select({ lead: documents.crmLeadId }).from(documents).where(eq(documents.id, first.id));
      if (named.lead !== lead.id) problems.push(`the invoice names file ${named.lead}, expected ${lead.id}`);
      const history = await orm.select().from(crmLeadStageHistory).where(eq(crmLeadStageHistory.leadId, lead.id));
      if (history.filter(h => h.fromStage === 'proposal' && h.toStage === 'won').length !== 1) problems.push(`the stage history reads ${JSON.stringify(history.map(h => [h.fromStage, h.toStage]))}, expected one proposal → won`);
      const notes = await orm.select().from(crmActivities).where(eq(crmActivities.leadId, lead.id));
      if (notes.length !== 1 || !String(notes[0].description).startsWith('فاکتور ثبت‌شدهٔ شمارهٔ') || String(notes[0].description).includes('پیش‌فاکتور')) problems.push(`the notes read ${JSON.stringify(notes.map(n => n.description))}, expected one that says a recorded invoice was linked`);
      const bell = await orm.select().from(notifications).where(eq(notifications.link, `/crm?leadId=${lead.id}`));
      if (!bell.some(n => n.userId === colleague.userId)) problems.push('no won notice in the bell of a colleague who holds crm.manage');
      const audit = (await orm.execute(sql`SELECT details::text AS d FROM activity_logs WHERE entity = 'فرصت فروش CRM' AND entity_id = ${String(lead.id)} AND details::text LIKE '%link_invoice%'`)).rows as Array<{ d: string }>;
      if (audit.length !== 1 || !audit[0].d.includes('"proformaId"')) problems.push(`the audit holds ${audit.length} rows of the link with its before and after, expected 1`);
      const ofInvoice = (await orm.execute(sql`SELECT details AS d FROM activity_logs WHERE action = 'UPDATE' AND entity <> 'فرصت فروش CRM' AND entity_id = ${String(first.id)} AND details::text LIKE '%link_invoice%'`)).rows as Array<{ d: { before?: { crmLeadId?: unknown }; after?: { crmLeadId?: unknown } } }>;
      if (ofInvoice.length !== 1 || ofInvoice[0].d.before?.crmLeadId !== null || ofInvoice[0].d.after?.crmLeadId !== lead.id) problems.push(`the invoice's own history reads ${JSON.stringify(ofInvoice)}, expected one row from no file to ${lead.id}`);

      // the void frees the file, and the other invoice can be linked
      const voided = await admin.del(`/api/documents/${first.id}`);
      const freed = await leadOf(lead.id);
      if (!ok(voided) || stateOf(freed) !== 'proposal/active/0/-') problems.push(`the void returned ${brief(voided)} and left ${stateOf(freed)}, expected proposal/active/0/-`);
      const voidRow = (await orm.execute(sql`SELECT description AS d FROM activity_logs WHERE action = 'DELETE' AND entity_id = ${String(first.id)}`)).rows as Array<{ d: string }>;
      if (voidRow.length !== 1 || !voidRow[0].d.includes(`#${lead.id}`)) problems.push(`the void's audit reads ${JSON.stringify(voidRow)}, expected the freed file named`);
      const again = await link(admin, lead.id, second.id);
      if (!ok(again) || stateOf(await leadOf(lead.id)) !== `won/won/1/${second.id}`) problems.push(`linking the other invoice returned ${brief(again)}`);
      // an online order that is cancelled voids its invoice through the service, not the documents route
      await DocumentService.deleteDocument(second.id, 'woocommerce');
      const byShop = await leadOf(lead.id);
      if (stateOf(byShop) !== 'proposal/active/0/-') problems.push(`a void outside the documents route left ${stateOf(byShop)}, expected proposal/active/0/-`);

      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'the link closes the file and leaves the invoice as it was; a void on any path frees the file';
    }));
  }

  const refusals = 'reg_lead_recorded_invoice_link_refusals_v12';
  if (shouldRun(refusals, 'crm', 'lead', 'documents', 'invoice')) {
    await runCase(results, refusals, 'v12 (request 24): a closed, lost, archived or customerless file, a file with a proforma or another invoice, the invoice of another customer, a voided or not final one, one another file has, an old version of the file and a user without crm.manage are refused with their reason and nothing is written; an invoice the form saved as final from the file closes that file', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const { admin, customer, other, issue, file } = await scene();
      const invoice = await issue(customer);
      const voided = await issue(customer);
      if (!ok(await admin.del(`/api/documents/${voided.id}`))) throw new Error('setup: the void failed');
      const open = await file('open file');
      const taken = await issue(customer, { crmLeadId: (await file('file named by its invoice')).id });
      const withProforma = await file('file with a proforma');
      await issue(customer, { status: 'proforma', crmLeadId: withProforma.id });
      const withInvoice = await file('file with an invoice of its own');
      const own = await issue(customer, { crmLeadId: withInvoice.id });

      const cases: Array<[string, number, number, string]> = [
        ['a won file', (await file('won', { stage: 'won', status: 'won' })).id, invoice.id, 'CRM_LEAD_CLOSED'],
        ['a lost file', (await file('lost', { stage: 'lost', status: 'lost' })).id, invoice.id, 'CRM_LEAD_LOST'],
        ['an archived file', (await file('archived', { status: 'archived' })).id, invoice.id, 'CRM_LEAD_CLOSED'],
        ['a file without a customer', (await file('no customer', { customerId: null })).id, invoice.id, 'CRM_LEAD_NO_CUSTOMER'],
        ['a file with a proforma', withProforma.id, invoice.id, 'CRM_LEAD_HAS_INVOICE'],
        ['a file with another invoice', withInvoice.id, invoice.id, 'CRM_LEAD_HAS_INVOICE'],
        ['another customer\'s invoice', open.id, (await issue(other)).id, 'CRM_LEAD_INVOICE_OTHER_CUSTOMER'],
        ['a voided invoice', open.id, voided.id, 'CRM_LEAD_INVOICE_NOT_FOUND'],
        ['an unknown invoice', open.id, 2_147_480_000, 'CRM_LEAD_INVOICE_NOT_FOUND'],
        ['a proforma', open.id, (await issue(customer, { status: 'proforma' })).id, 'CRM_LEAD_INVOICE_NOT_FINAL'],
        ['a draft', open.id, (await issue(customer, { status: 'draft' })).id, 'CRM_LEAD_INVOICE_NOT_FINAL'],
        ['a sales return', open.id, (await issue(customer, { docType: 'return', inOut: 'in' })).id, 'CRM_LEAD_INVOICE_NOT_FINAL'],
        ['an invoice another file has', open.id, taken.id, 'CRM_LEAD_INVOICE_TAKEN'],
      ];
      const links = async () => ((await orm.execute(sql`SELECT (SELECT string_agg(id || ':' || coalesce(crm_lead_id, 0), ',' ORDER BY id) FROM documents)
        || ' / ' || (SELECT string_agg(id || ':' || stage || status || has_proforma || coalesce(proforma_id, 0) || 'v' || version, ',' ORDER BY id) FROM crm_leads) AS s`)).rows[0] as { s: string }).s;
      const before = await links();
      for (const [what, leadId, docId, code] of cases) {
        const res = await link(admin, leadId, docId);
        if (res.status !== 422 || codeOf(res) !== code) problems.push(`${what} returned ${brief(res)}, expected 422 ${code}`);
      }
      const stale = await link(admin, open.id, invoice.id, open.version + 5);
      if (stale.status !== 409 || codeOf(stale) !== 'OCC_CONFLICT') problems.push(`an old version returned ${brief(stale)}, expected 409 OCC_CONFLICT`);
      const seller = await sandboxClientWith(['crm.view', 'documents.view', 'documents.create', 'documents.edit']);
      const denied = await link(seller, open.id, invoice.id);
      const unread = await seller.get(`/api/crm/leads/${open.id}/linkable-invoices`);
      if (denied.status !== 403 || unread.status !== 403) problems.push(`a user without crm.manage got ${denied.status} on the link and ${unread.status} on the list, expected 403`);
      if (await links() !== before) problems.push('a refused link wrote something');

      // the form saved this invoice as final from the file, which left the file open: it can be put on that same file
      const offered = ((await admin.get(`/api/crm/leads/${withInvoice.id}/linkable-invoices`)).body as LinkableInvoicePage).data.map(d => d.id);
      if (!offered.includes(own.id) || offered.includes(taken.id)) problems.push(`the file with its own invoice is offered ${JSON.stringify(offered)}, expected ${own.id} and not ${taken.id}`);
      const closed = await link(admin, withInvoice.id, own.id);
      if (!ok(closed) || (await leadOf(withInvoice.id)).stage !== 'won') problems.push(`the file's own invoice returned ${brief(closed)}, expected the file won`);

      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'every refusal has its reason and writes nothing; the file\'s own final invoice closes it';
    }));
  }

  const races = 'reg_lead_recorded_invoice_link_races_v12';
  if (shouldRun(races, 'crm', 'lead', 'documents', 'invoice', 'concurrency')) {
    await runCase(results, races, 'v12 (request 24): of two users who put one invoice on two files at once only one succeeds, and so of two invoices on one file; a void that waited while the invoice was linked is refused with a 409 and succeeds when tried again, so no file stays won on a voided invoice', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const { admin, customer, issue, file } = await scene();
      for (let round = 0; round < 3; round += 1) {
        const invoice = await issue(customer);
        const [a, b] = [await file(`a${round}`), await file(`b${round}`)];
        const both = await Promise.all([link(admin, a.id, invoice.id), link(admin, b.id, invoice.id)]);
        const refused = both.filter(r => !ok(r));
        const won = [await leadOf(a.id), await leadOf(b.id)].filter(l => l.stage === 'won');
        if (refused.length !== 1 || codeOf(refused[0]) !== 'CRM_LEAD_INVOICE_TAKEN' || won.length !== 1) problems.push(`one invoice on two files returned ${both.map(brief).join(' and ')} and left ${won.length} won, expected one`);
      }
      const [x, y] = [await issue(customer), await issue(customer)];
      const single = await file('one file');
      const two = await Promise.all([link(admin, single.id, x.id, single.version), link(admin, single.id, y.id, single.version)]);
      const named = await orm.select({ id: documents.id }).from(documents).where(and(eq(documents.crmLeadId, single.id), eq(documents.isDeleted, 0)));
      if (two.filter(ok).length !== 1 || named.length !== 1) problems.push(`two invoices on one file returned ${two.map(brief).join(' and ')} with ${named.length} linked, expected one`);

      // the void looks for the invoice's file, finds none and waits for the invoice, which the link holds
      const invoice = await issue(customer);
      const lead = await file('linked while the void waits');
      let waiting: Promise<{ status: number; body?: unknown }> | undefined;
      await orm.transaction(async (tx) => {
        await linkRecordedInvoice(tx, lead.id, { documentId: invoice.id, version: lead.version }, { id: null, name: 'race' }, async () => []);
        waiting = Promise.resolve(admin.del(`/api/documents/${invoice.id}`));
        for (let i = 0; i < 100; i += 1) {
          const blocked = await orm.execute(sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%documents%for update%'`);
          if (blocked.rows.length > 0) return;
          await new Promise(done => { setTimeout(done, 50); });
        }
        throw new Error('the void never waited for the linked invoice');
      });
      const refusedVoid = await waiting as Awaited<ReturnType<Admin['del']>>;
      if (refusedVoid.status !== 409 || codeOf(refusedVoid) !== 'DOCUMENT_LEAD_LINK_CHANGED' || (await leadOf(lead.id)).stage !== 'won') problems.push(`the void that waited returned ${brief(refusedVoid)}, expected 409 DOCUMENT_LEAD_LINK_CHANGED and the file still won`);
      const retried = await admin.del(`/api/documents/${invoice.id}`);
      if (!ok(retried) || stateOf(await leadOf(lead.id)) !== 'proposal/active/0/-') problems.push(`the void tried again returned ${brief(retried)} and left ${stateOf(await leadOf(lead.id))}`);

      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'one invoice goes on one file, one file takes one invoice, and a void never leaves a won file behind';
    }));
  }

  return results;
}
