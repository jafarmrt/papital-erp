import { and, eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { crmActivities, crmLeads, notifications, personnel } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { money } from '../../lib/money.js';
import type { CrmStats } from '../../lib/crm/leadCurrencyTotals.js';
import { getDefaultWarehouseCode } from '../../services/inventory/warehouseResolver.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith } from './fiscalClosingTests.js';
import { brief, codeOf, ok } from './receiptsOnInvoicesV11Tests.js';
import { send, type World } from './salesCorrectionTestKit.js';

/**
 * v12 evaluation, the sales page: the cards follow the page's search conditions, a won file is worth its invoice, the chance
 * follows the stage, the phone comes from the party, and a new file carries its next follow-up. Real Express routes on
 * PostgreSQL, each scenario in its own schema. Red before this change.
 */

type Admin = Awaited<ReturnType<typeof sandboxAdminClient>>;
type Reader = Pick<Admin, 'get'>;
interface LeadAnswer { id: number; version: number; stage: string; probability: number; phone: string; contactPhones?: string; nextFollowUpDate?: string | null; saleAmount?: number | null; saleCurrency?: string | null; estimatedValue: number }

/** both numbers of the party, with the Persian comma */
const PARTY_NUMBERS = ['09120000001', '02100000002'].join('\u060c ');
const shiftDay = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const statsOf = async (client: Reader, query = ''): Promise<CrmStats> => (await client.get(`/api/crm/stats${query}`)).body as CrmStats;
const fileOf = async (client: Reader, id: number): Promise<LeadAnswer & { document?: { payable: number } | null }> => (await client.get(`/api/crm/leads/${id}`)).body;
const rowOf = async (client: Reader, id: number): Promise<LeadAnswer | undefined> => {
  const body = (await client.get('/api/crm/leads')).body as LeadAnswer[] | { data: LeadAnswer[] };
  return (Array.isArray(body) ? body : body.data).find(l => l.id === id);
};
const worth = (totals: CrmStats['wonByCurrency'] | undefined) => (totals ?? []).map(t => `${t.currency} ${t.count} x ${t.value}`).join(', ') || 'nothing';

export async function runSalesPageFilesV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const check = (problems: string[], label: string, got: unknown, want: unknown) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${label}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
  };
  const verdict = (problems: string[], details: string) => {
    if (problems.length > 0) throw new Error(problems.join(' | '));
    return details;
  };

  const filterId = 'reg_crm_stats_follow_page_filters_v12';
  if (shouldRun(filterId, 'crm', 'stats', 'followup')) {
    await runCase(results, filterId, 'v12: the cards above the sales files count only the files under the page filters, and the due follow-ups of those files; the number of the own follow-up tab takes no filter', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const today = await businessTodayIsoDate();
      const [first, second] = await orm.insert(personnel).values([{ fullName: 'first seller' }, { fullName: 'second seller' }]).returning({ id: personnel.id });
      const customer = await createTestCustomer({ partyType: 'customer' });
      const files = await orm.insert(crmLeads).values([
        { title: 'ring', stage: 'lead', status: 'active', currency: 'IRR', estimatedValue: money('1000000.00'), assignedPersonnelId: first.id, customerId: customer.id },
        { title: 'necklace', stage: 'proposal', status: 'active', currency: 'USD', estimatedValue: money('250.50'), assignedPersonnelId: second.id },
        { title: 'bracelet', stage: 'won', status: 'won', currency: 'IRR', estimatedValue: money('700000.00'), assignedPersonnelId: second.id },
      ]).returning({ id: crmLeads.id });
      const due = (leadId: number | null, title: string) => ({ leadId, type: 'call', title, loggedBy: 'x', assignedTo: 'x', nextFollowUpDate: today, nextFollowUpDateIso: today, nextFollowUpTask: 'call', isFollowUpCompleted: 0 });
      await orm.insert(crmActivities).values([due(files[0].id, 'a'), due(files[1].id, 'b'), due(files[1].id, 'c'), due(null, 'd')]);

      const all = await statsOf(admin);
      check(problems, 'without a filter', [all.filtered, all.activeLeadsCount, all.wonLeadsCount, all.pendingFollowupsCount], [false, 2, 1, 4]);
      const seller = await statsOf(admin, `?assignedPersonnelId=${first.id}`);
      check(problems, 'first seller', [seller.filtered, seller.activeLeadsCount, worth(seller.pipelineByCurrency), seller.wonLeadsCount, seller.pendingFollowupsCount], [true, 1, 'IRR 1 x 1000000', 0, 1]);
      const other = await statsOf(admin, `?assignedPersonnelId=${second.id}`);
      check(problems, 'second seller', [other.activeLeadsCount, worth(other.pipelineByCurrency), worth(other.wonByCurrency), other.pendingFollowupsCount], [1, 'USD 1 x 250.5', 'IRR 1 x 700000', 2]);
      const stage = await statsOf(admin, '?stage=won');
      check(problems, 'won stage', [stage.activeLeadsCount, stage.wonLeadsCount, stage.pendingFollowupsCount, Object.keys(stage.stageCounts)], [0, 1, 0, ['won']]);
      const search = await statsOf(admin, '?search=ring');
      check(problems, 'search', [search.activeLeadsCount, search.pendingFollowupsCount], [1, 1]);
      const party = await statsOf(admin, `?customerId=${customer.id}`);
      check(problems, 'party', [party.activeLeadsCount, party.wonLeadsCount], [1, 0]);
      check(problems, 'the own tab under a filter', seller.openFollowupsCount, all.openFollowupsCount);
      const refused = await admin.get('/api/crm/stats?tagId=abc');
      check(problems, 'a tag that is no tag', refused.status, 400);
      return verdict(problems, 'Seller, stage, search and party filters reach the cards and their due follow-ups');
    }));
  }

  const saleId = 'reg_crm_won_file_worth_its_invoice_v12';
  if (shouldRun(saleId, 'crm', 'lead', 'stats', 'documents', 'invoice')) {
    await runCase(results, saleId, 'v12: a won file shows what its final invoice says (lines, VAT, service charge, a later correction) in the invoice currency, in the list, the file and the cards; who may not read a document sees the estimate, and the void of the invoice brings the estimate back', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const seller = await sandboxClientWith(['crm.view', 'crm.manage']);
      const today = await businessTodayIsoDate();
      const main = String(await getDefaultWarehouseCode(orm));
      const item = await createTestItem({ type: 'product', stocks: { [main]: 100 }, weightedAverageCost: 1_000 });
      const customer = await createTestCustomer({ partyType: 'customer' });
      const [lead] = await orm.insert(crmLeads).values({ title: 'set', customerId: customer.id, customerName: customer.name, stage: 'qualified', status: 'active', currency: 'IRR', estimatedValue: money('50000.00') }).returning();
      const sell = async (fileRow: { id: number; version: number }) => {
        const issued = await admin.post('/api/documents', {
          docType: 'invoice', status: 'final', refNumber: 'auto', date: today, location: main, buyer_name: customer.name, partyId: customer.id, inOut: 'out',
          vatPercent: 10, serviceChargeAmount: 5_000, items: [{ itemId: item.id, quantity: 2, unit_price: 100_000 }],
        });
        const id = Number(issued.body?.docId);
        if (!ok(issued) || !id) throw new Error(`the invoice was not issued: ${brief(issued)}`);
        const linked = await admin.post(`/api/crm/leads/${fileRow.id}/link-invoice`, { documentId: id, version: fileRow.version });
        if (!ok(linked)) throw new Error(`the invoice was not linked: ${brief(linked)}`);
        return id;
      };
      const docId = await sell(lead);

      const file = await fileOf(admin, lead.id);
      // 2 x 100,000 = 200,000, and 10 percent, and 5,000
      check(problems, 'the won file', [file.stage, file.probability, file.saleAmount, file.saleCurrency, file.document?.payable, file.estimatedValue], ['won', 100, 225_000, 'IRR', 225_000, 50_000]);
      const sale = Number(file.saleAmount);
      check(problems, 'the list row', (await rowOf(admin, lead.id))?.saleAmount, sale);
      check(problems, 'the cards', [worth((await statsOf(admin)).wonByCurrency), worth((await statsOf(admin)).stageCounts.won?.byCurrency)], [`IRR 1 x ${sale}`, `IRR 1 x ${sale}`]);
      const hidden = await fileOf(seller, lead.id);
      check(problems, 'without a document permission', [hidden.saleAmount, hidden.saleCurrency, (await rowOf(seller, lead.id))?.saleAmount, worth((await statsOf(seller)).wonByCurrency)], [null, null, null, 'IRR 1 x 50000']);

      const corrected = await send(admin, { today } as World, docId, [{ unitPrice: 90_000 }]);
      if (!ok(corrected)) problems.push(`the price was not corrected: ${brief(corrected)}`);
      const after = await fileOf(admin, lead.id);
      check(problems, 'after the correction', [after.saleAmount, worth((await statsOf(admin)).wonByCurrency)], [after.document?.payable, `IRR 1 x ${after.document?.payable}`]);

      // 2 x 90,000, and 10 percent, and 5,000
      check(problems, 'the corrected sale', after.saleAmount, 203_000);

      const [voided] = await orm.insert(crmLeads).values({ title: 'void', customerId: customer.id, customerName: customer.name, stage: 'proposal', status: 'active', probability: 60, currency: 'IRR', estimatedValue: money('70000.00') }).returning();
      const removed = await admin.del(`/api/documents/${await sell(voided)}`);
      if (!ok(removed)) problems.push(`the invoice was not voided: ${brief(removed)}`);
      const free = await fileOf(admin, voided.id);
      check(problems, 'after the void', [free.stage, free.probability, free.saleAmount, free.estimatedValue], ['proposal', 60, null, 70_000]);
      const plain = await admin.post('/api/crm/leads', { title: 'open', stage: 'lead', estimatedValue: 10 });
      check(problems, 'an open file', [(await fileOf(admin, plain.body.id)).saleAmount], [null]);
      return verdict(problems, `Sale ${sale}, then ${after.saleAmount} after the correction; the estimate for a reader without documents`);
    }));
  }

  const voidId = 'reg_crm_chance_follows_stage_v12';
  if (shouldRun(voidId, 'crm', 'lead', 'documents')) {
    await runCase(results, voidId, 'v12: the chance of a sales file is that of its stage at each move, also when its proforma moves it; a number the seller typed stays while the file is open, and a closed file is always 100 or 0', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const today = await businessTodayIsoDate();
      const main = String(await getDefaultWarehouseCode(orm));
      const item = await createTestItem({ type: 'product', stocks: { [main]: 100 }, weightedAverageCost: 1_000 });
      const customer = await createTestCustomer({ partyType: 'customer' });
      const create = async (extra: Record<string, unknown> = {}) => {
        const res = await admin.post('/api/crm/leads', { title: 'file', customerId: customer.id, customerName: customer.name, ...extra });
        if (!ok(res)) throw new Error(`no file: ${brief(res)}`);
        return res.body as LeadAnswer;
      };
      const edit = async (id: number, body: Record<string, unknown>) => {
        const [row] = await orm.select({ version: crmLeads.version }).from(crmLeads).where(eq(crmLeads.id, id));
        const res = await admin.put(`/api/crm/leads/${id}`, { ...body, version: row.version });
        if (!ok(res)) throw new Error(`no edit: ${brief(res)}`);
        return Number(res.body.probability);
      };
      const chance = async (id: number) => (await orm.select({ p: crmLeads.probability }).from(crmLeads).where(eq(crmLeads.id, id)))[0].p;

      const plain = await create();
      check(problems, 'a new file and its moves', [plain.probability, await edit(plain.id, { stage: 'qualified' }), await edit(plain.id, { stage: 'proposal' }), await edit(plain.id, { title: 'other title' })], [10, 30, 60, 60]);
      check(problems, 'lost, and open again', [await edit(plain.id, { stage: 'lost', lostReason: 'price' }), await chance(plain.id), await edit(plain.id, { stage: 'lead' })], [0, 0, 10]);
      const typed = await create({ probability: 45, stage: 'qualified' });
      check(problems, 'a typed number', [typed.probability, await edit(typed.id, { stage: 'proposal' }), await edit(typed.id, { stage: 'lead', probability: 5 })], [45, 45, 5]);
      const [old] = await orm.insert(crmLeads).values({ title: 'old', stage: 'lead', status: 'active', probability: 50 }).returning({ id: crmLeads.id });
      check(problems, 'an older file that still says 50', [(await fileOf(admin, old.id)).probability, await edit(old.id, { stage: 'qualified' })], [50, 30]);
      const [oldWon] = await orm.insert(crmLeads).values({ title: 'old won', stage: 'won', status: 'won', probability: 50 }).returning({ id: crmLeads.id });
      check(problems, 'an older won file', (await fileOf(admin, oldWon.id)).probability, 100);

      const sold = await create();
      const proforma = await admin.post('/api/documents', {
        docType: 'invoice', status: 'proforma', refNumber: 'auto', date: today, location: main, buyer_name: customer.name, partyId: customer.id, inOut: 'out', crmLeadId: sold.id,
        items: [{ itemId: item.id, quantity: 1, unit_price: 1_000 }],
      });
      if (!ok(proforma)) throw new Error(`no proforma: ${brief(proforma)}`);
      check(problems, 'after its proforma', [(await fileOf(admin, sold.id)).stage, await chance(sold.id)], ['proposal', 60]);
      check(problems, 'won by hand', await edit(sold.id, { stage: 'won' }), 100);
      return verdict(problems, 'New 10, qualified 30, proposal 60, won 100, lost 0; a typed 45 stays; 50 of before follows');
    }));
  }

  const phoneId = 'reg_crm_lead_party_phone_v12';
  if (shouldRun(phoneId, 'crm', 'lead', 'customers')) {
    await runCase(results, phoneId, 'v12: a sales file without a phone of its own shows every number of its party, in the list and in the file; its own phone wins, and an edit does not write the party number on it', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const party = await createTestCustomer({ partyType: 'customer', phone: '09120000001', contacts: [{ id: 'c1', name: 'a', role: '', phone: '02100000002' }] });
      const [bare, own, alone] = await orm.insert(crmLeads).values([
        { title: 'bare', stage: 'lead', status: 'active', customerId: party.id, phone: '' },
        { title: 'own', stage: 'lead', status: 'active', customerId: party.id, phone: '09120000009' },
        { title: 'alone', stage: 'lead', status: 'active', phone: '' },
      ]).returning({ id: crmLeads.id });
      const shown = await fileOf(admin, bare.id);
      check(problems, 'the file', [shown.contactPhones, shown.phone], [PARTY_NUMBERS, '']);
      check(problems, 'the list', [(await rowOf(admin, bare.id))?.contactPhones, (await rowOf(admin, own.id))?.contactPhones, (await rowOf(admin, alone.id))?.contactPhones], [PARTY_NUMBERS, '09120000009', '']);
      await admin.put(`/api/crm/leads/${bare.id}`, { notes: 'x', version: shown.version });
      const [stored] = await orm.select({ phone: crmLeads.phone }).from(crmLeads).where(eq(crmLeads.id, bare.id));
      check(problems, 'stored after an edit', stored.phone ?? '', '');
      return verdict(problems, 'Two numbers of the party for the bare file, its own for the other');
    }));
  }

  const followupId = 'reg_crm_new_lead_next_followup_v12';
  if (shouldRun(followupId, 'crm', 'lead', 'followup', 'notifications')) {
    await runCase(results, followupId, 'v12: a new sales file may carry its next follow-up, kept as an open activity of its seller with a notice; a task without a day, or on a file made lost, is refused before anything is written', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const colleague = await sandboxClientWith(['crm.view', 'crm.manage']);
      const today = await businessTodayIsoDate();
      const day = shiftDay(today, 3);
      const [seller] = await orm.insert(personnel).values({ fullName: 'seller', userId: colleague.userId }).returning({ id: personnel.id });
      const made = await admin.post('/api/crm/leads', { title: 'with follow-up', assignedPersonnelId: seller.id, nextFollowUpDate: day, nextFollowUpTask: 'call again' });
      if (!ok(made)) throw new Error(`no file: ${brief(made)}`);
      const acts = await orm.select().from(crmActivities).where(and(eq(crmActivities.leadId, made.body.id), eq(crmActivities.type, 'task')));
      check(problems, 'the activity', acts.map(a => [a.nextFollowUpDateIso, a.nextFollowUpTask, a.assignedPersonnelId, a.isFollowUpCompleted]), [[day, 'call again', seller.id, 0]]);
      check(problems, 'the list row', (await rowOf(admin, made.body.id))?.nextFollowUpDate, day);
      check(problems, 'the seller tab', (await statsOf(colleague)).openFollowupsCount, 1);
      const notices = await orm.select({ id: notifications.id }).from(notifications).where(eq(notifications.userId, colleague.userId));
      if (notices.length !== 1) problems.push(`${notices.length} notices for the seller, not 1`);

      const count = async () => (await orm.select({ id: crmLeads.id }).from(crmLeads)).length;
      const before = await count();
      const dayless = await admin.post('/api/crm/leads', { title: 'no day', nextFollowUpTask: 'call' });
      check(problems, 'a task without a day', [dayless.status, codeOf(dayless)], [422, 'CRM_LEAD_FOLLOWUP']);
      const lost = await admin.post('/api/crm/leads', { title: 'lost', stage: 'lost', lostReason: 'price', nextFollowUpDate: day });
      check(problems, 'a file made lost', [lost.status, codeOf(lost)], [422, 'CRM_LEAD_FOLLOWUP']);
      check(problems, 'files after the refusals', await count(), before);
      const none = await admin.post('/api/crm/leads', { title: 'none', nextFollowUpDate: '', nextFollowUpTask: '' });
      check(problems, 'a file without one', [none.status, (await rowOf(admin, none.body.id))?.nextFollowUpDate], [201, null]);
      return verdict(problems, 'One open activity for the seller with its notice; two refusals wrote nothing');
    }));
  }

  return results;
}
