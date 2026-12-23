import request from 'supertest';
import { eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { crmActivities, crmLeads } from '../../db/schema.js';
import { containsLikePattern } from '../../lib/sqlLike.js';
import { openedNow } from '../setup/openedRecord.js';

/**
 * بسته ۹ (مشتریان و CRM) — اعتبارسنجی ورودی پرونده فروش در مسیر واقعی Express؛ روی کد پیشین قرمز است.
 */

export async function runCrmLeadInputTests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_crm_lead_input_validation_td_427';
  if (!shouldRun(id, 'td427', 'crm', 'lead', 'validation', 'package9')) return results;

  const name = 'v9.0.18: a text probability or amount, a negative amount, a probability outside 0 to 100, an unknown currency and an invalid lead stage or status are validation errors (not 500 or a silent zero); Persian digits are accepted (TD-427)';
  const tStart = Date.now();
  const tag = `TD427-${String(Date.now()).slice(-6)}`;
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const app = await getTestApp();
    const admin = await getAdminSession();
    const send = (req: request.Test) => req.set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken);
    const create = (label: string, body: Record<string, unknown>) => send(request(app).post('/api/crm/leads')).send({ title: `${label} ${tag}`, ...body });
    const wrong: string[] = [];

    const invalid: Array<[string, Record<string, unknown>]> = [
      ['احتمال متنی', { probability: 'abc' }],
      ['مبلغ متنی', { estimatedValue: 'abc' }],
      ['مبلغ منفی', { estimatedValue: -5 }],
      ['احتمال ۲۵۰', { probability: 250 }],
      ['احتمال اعشاری', { probability: 12.5 }],
      ['ارز ناشناخته', { currency: 'XYZ' }],
      ['مرحله نامعتبر', { stage: 'foo' }],
    ];
    for (const [label, body] of invalid) {
      const res = await create(label, body);
      if (res.status !== 400 && res.status !== 422) wrong.push(`${label}: ${res.status}`);
    }
    const stored = await orm.select({ id: crmLeads.id }).from(crmLeads).where(like(crmLeads.title, containsLikePattern(tag)));
    if (stored.length > 0) wrong.push(`${stored.length} sales files with invalid input were saved`);

    // ورودی معتبر با ارقام فارسی و جداکننده هزارگان؛ احتمال ۰ همان ۰ می‌ماند؛ کد ارز بی‌حساسیت به بزرگی حروف
    const ok = await create('ورودی معتبر', { probability: '۷۵', estimatedValue: '۱٬۲۰۰٬۰۰۰', currency: 'usd', stage: 'qualified' });
    if (ok.status !== 201 || ok.body?.probability !== 75 || ok.body?.estimatedValue !== 1_200_000 || ok.body?.currency !== 'USD') {
      wrong.push(`valid input returned ${ok.status}: ${JSON.stringify({ p: ok.body?.probability, v: ok.body?.estimatedValue, c: ok.body?.currency })}`);
    }
    const zero = await create('احتمال صفر', { probability: 0 });
    if (zero.status !== 201 || zero.body?.probability !== 0) wrong.push(`probability 0 returned ${zero.status} and ${String(zero.body?.probability)} was saved`);

    // ویرایش هم همان قاعده را دارد و پرونده دست نمی‌خورد
    const leadId = Number(ok.body?.id);
    if (leadId) {
      for (const [label, body] of [['احتمال متنی', { probability: 'abc' }], ['وضعیت نامعتبر', { status: 'bar' }], ['مرحله نامعتبر', { stage: 'foo' }]] as Array<[string, Record<string, unknown>]>) {
        const res = await send(request(app).put(`/api/crm/leads/${leadId}`)).send(await openedNow(`/api/crm/leads/${leadId}`, body));
        if (res.status !== 400 && res.status !== 422) wrong.push(`edit with ${label}: ${res.status}`);
      }
      const [after] = await orm.select({ probability: crmLeads.probability, stage: crmLeads.stage, status: crmLeads.status }).from(crmLeads).where(eq(crmLeads.id, leadId));
      if (after.probability !== 75 || after.stage !== 'qualified' || after.status !== 'active') wrong.push(`an invalid edit changed the sales file: ${JSON.stringify(after)}`);
    }

    if (wrong.length > 0) throw new Error(wrong.join(', '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'seven invalid create inputs and three invalid edit inputs were refused and nothing was saved; Persian-digit "75", "1,200,000" and "usd" were saved correctly and probability 0 stayed 0',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? err.message : String(err),
    }));
  } finally {
    const leads = await orm.select({ id: crmLeads.id }).from(crmLeads).where(like(crmLeads.title, containsLikePattern(tag))).catch(() => []);
    const ids = leads.map(l => l.id);
    if (ids.length > 0) {
      await orm.delete(crmActivities).where(inArray(crmActivities.leadId, ids)).catch(() => undefined);
      await orm.update(crmLeads).set({ isDeleted: 1 }).where(inArray(crmLeads.id, ids)).catch(() => undefined);
    }
  }
  return results;
}
