import fs from 'fs';
import { and, eq, gt, inArray, like, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, crmLeads, storefrontForms, storefrontMessages } from '../../db/schema.js';
import { MESSAGE_RETENTION_MONTHS } from '../../lib/storefront/storefrontMessageRules.js';

/**
 * v12 phase 10 (owner's decision, 2026-11-29; docs/roadmap/V12_PHASE10_HANDOFF.md §2 item 1): the daily operational
 * purge removes the messages of «پیام‌های سایت» that arrived more than 12 months ago, a removed one too, and keeps the
 * younger ones; the sales lead an old message opened stays; each batch writes one audit row with only the count, never
 * a word a visitor wrote; `server.ts` registers the purge.
 */
export async function runStorefrontMessagePurgeV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_message_purge_v12_p10';
  if (!shouldRun(id, 'v12', 'phase10', 'storefront', 'messages', 'purge', 'retention')) return results;

  const name = 'v12 phase 10: the daily purge removes site messages older than 12 months (removed ones too), keeps younger ones and the sales lead an old one opened, and audits only the count';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const SECRET = `نوشتهٔ‌محرمانهٔ‌بازدیدکننده${tag}`;
  let leadId: number | null = null;
  try {
    const { purgeOldSiteMessages } = await import('../../services/storefront/storefrontMessagePurge.js');
    const [form] = await orm.insert(storefrontForms).values({ key: `purge-${tag}`, title: `فرم پاک شدن ${tag}` }).returning({ id: storefrontForms.id });
    const [lead] = await orm.insert(crmLeads).values({ title: `پروندهٔ پیام کهنه ${tag}`, source: 'وبسایت', notes: SECRET }).returning({ id: crmLeads.id });
    leadId = lead.id;
    const monthsAgo = (months: number, days = 0) => sql`now() - make_interval(months => ${months}, days => ${days})` as unknown as string;
    const rows: Array<{ word: string; createdAt: string; isDeleted?: number; leadId?: number; gone: boolean }> = [
      { word: 'old', createdAt: monthsAgo(MESSAGE_RETENTION_MONTHS, 1), gone: true },
      { word: 'oldRemoved', createdAt: monthsAgo(MESSAGE_RETENTION_MONTHS + 3), isDeleted: 1, gone: true },
      { word: 'oldWithLead', createdAt: monthsAgo(MESSAGE_RETENTION_MONTHS + 1), leadId: lead.id, gone: true },
      { word: 'almost', createdAt: monthsAgo(MESSAGE_RETENTION_MONTHS, -1), gone: false },
      { word: 'recentRemoved', createdAt: monthsAgo(2), isDeleted: 1, gone: false },
      { word: 'fresh', createdAt: monthsAgo(0), gone: false },
    ];
    await orm.insert(storefrontMessages).values(rows.map((r, i) => ({
      formId: form.id, formTitle: `فرم پاک شدن ${tag}`, answers: [{ label: 'نام', kind: 'shortText' as const, value: `${SECRET} ${r.word}` }],
      requestKey: `purge-${tag}-${String(i).padStart(8, '0')}`, requestHash: 'c'.repeat(64), createdAt: r.createdAt, isDeleted: r.isDeleted ?? 0, leadId: r.leadId ?? null,
    })));
    const [{ lastLog }] = await orm.select({ lastLog: sql<number>`coalesce(max(${activityLogs.id}), 0)::int` }).from(activityLogs);

    // two at a time, so the three old ones take two batches and two audit rows
    const removed = await purgeOldSiteMessages(MESSAGE_RETENTION_MONTHS, 2);
    const left = new Set((await orm.select({ answers: storefrontMessages.answers }).from(storefrontMessages).where(eq(storefrontMessages.formId, form.id)))
      .map(r => String((r.answers as Array<{ value: string }>)[0]?.value ?? '').split(' ').pop()));
    const misplaced = rows.filter(r => left.has(r.word) === r.gone).map(r => `${r.word} ${r.gone ? 'kept' : 'removed'}`);
    if (misplaced.length > 0) wrong.push(`the purge got these wrong: ${misplaced.join(', ')}`);
    if (removed < 3) wrong.push(`the purge reported ${removed} removed`);

    const [stillLead] = await orm.select({ id: crmLeads.id, notes: crmLeads.notes, isDeleted: crmLeads.isDeleted }).from(crmLeads).where(eq(crmLeads.id, lead.id));
    if (!stillLead || stillLead.isDeleted !== 0 || stillLead.notes !== SECRET) wrong.push(`the sales lead of an old message did not stay as it was: ${JSON.stringify(stillLead ?? null)}`);

    const logs = await orm.select().from(activityLogs).where(and(gt(activityLogs.id, lastLog), eq(activityLogs.entity, 'پیام سایت'), eq(activityLogs.action, 'PURGE')));
    const counted = logs.reduce((sum, log) => sum + Number((log.details as { removed?: unknown } | null)?.removed ?? 0), 0);
    if (logs.length < 2 || counted !== removed) wrong.push(`the audit rows of the purge: ${logs.length} rows counting ${counted} of ${removed}`);
    if (logs.some(log => JSON.stringify(log).includes(SECRET))) wrong.push('an audit row of the purge holds what a visitor wrote');

    const again = await purgeOldSiteMessages();
    const [{ logsAfter }] = await orm.select({ logsAfter: sql<number>`count(*)::int` }).from(activityLogs).where(and(gt(activityLogs.id, lastLog), eq(activityLogs.entity, 'پیام سایت'), eq(activityLogs.action, 'PURGE')));
    if (again !== 0 || logsAfter !== logs.length) wrong.push(`a second purge removed ${again} and wrote ${logsAfter - logs.length} audit rows`);

    const refused = await purgeOldSiteMessages(0).then(() => false, () => true);
    if (!refused) wrong.push('a purge of messages younger than a month was taken');

    const server = fs.readFileSync('server.ts', 'utf8');
    if (!/OperationalPurgeService\.register\('oldSiteMessages', \(\) => purgeOldSiteMessages\(\)\)/.test(server)) wrong.push('server.ts does not register the purge with the daily operational purge');

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart }));
  } catch (err) {
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart, error: err instanceof Error ? err.message : String(err) }));
  } finally {
    const mine = await orm.select({ id: storefrontForms.id }).from(storefrontForms).where(like(storefrontForms.key, `purge-${tag}`)).catch(() => []);
    if (mine.length > 0) await orm.delete(storefrontMessages).where(inArray(storefrontMessages.formId, mine.map(f => f.id))).catch(() => undefined);
    if (leadId !== null) await orm.delete(crmLeads).where(eq(crmLeads.id, leadId)).catch(() => undefined);
    await orm.delete(storefrontForms).where(like(storefrontForms.key, `purge-${tag}`)).catch(() => undefined);
  }
  return results;
}
