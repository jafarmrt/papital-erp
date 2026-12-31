import { and, eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { activityLogs, crmActivities, crmLeads, customers } from '../../db/schema.js';
import { TestCaseResult } from '../types.js';
import { assertNoProblems, type ShouldRun, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { brief } from './receiptsOnInvoicesV11Tests.js';

/**
 * v12 evaluation: the life of the proforma of a sales file: what the file's history says when the form only opens, a file
 * that is lost with its proforma still holding stock, and what the file shows of its document. Real Express routes on
 * PostgreSQL, each scenario in its own schema; each case is red on the code before it.
 */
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

  return results;
}
