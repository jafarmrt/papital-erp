import { and, asc, eq, inArray } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, deadLetterEvents, eventActionRules } from '../../db/schema.js';
import { isEchoSimulatorUrl } from '../../lib/ssrfGuard.js';

type ShouldRun = (id: string, ...extra: string[]) => boolean;

const PRODUCTION = { NODE_ENV: 'production', PORT: '3000' } as NodeJS.ProcessEnv;
const ECHO = 'http://127.0.0.1:3000/api/events/webhook-echo';
const ruleEntity = (id: number) => `قانون واکنش خودکار #${id}`;

/**
 * Site review fix 4ج (the 2026-12-05 plan, owner's decision 2026-12-13): outside test and development the boot switches an
 * echo-simulator webhook rule off (never deletes or edits it) and dismisses the unresolved dead letters of every such rule,
 * with one audit row per rule, and a second run changes nothing; and an active webhook rule's address is checked when it
 * is created, edited or switched on. On v12.6.1 such a rule kept failing in production, each sales invoice landed in
 * «صف خطا» after five tries and the monitor sent a Telegram alert.
 */
export async function runEchoSimulatorRuleRetireTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const runCase = async (id: string, name: string, body: () => Promise<string>) => {
    const tStart = Date.now();
    try {
      const details = await body();
      results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart, details }));
    } catch (err) {
      results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart, error: err instanceof Error ? err.message : String(err) }));
    }
  };

  const retireId = 'reg_echo_simulator_rule_retired_on_boot_site_fix_4c';
  if (shouldRun(retireId, 'site_fix_4c', 'echo', 'webhook', 'rule', 'dlq', 'boot')) {
    await runCase(retireId, 'site review fix 4c: in production the boot switches echo-simulator webhook rules off, dismisses their open dead letters with one audit row per rule, leaves every other rule and row, and a second run changes nothing; in test it touches nothing', async () => {
      const { retireEchoSimulatorRules, ECHO_RULE_DISMISS_NOTE } = await import('../../services/events/echoSimulatorRuleRetire.js');
      const tag = `F4C${Date.now()}`;
      // the test database seeds its own echo rule (test environment): keep the state of every echo rule already there
      const before = (await orm.select().from(eventActionRules).where(eq(eventActionRules.actionType, 'webhook')))
        .filter(r => isEchoSimulatorUrl((r.actionConfigJson as Record<string, unknown> | null)?.url));
      const beforeDead = before.length === 0 ? [] : await orm.select().from(deadLetterEvents).where(eq(deadLetterEvents.source, 'action_engine'));
      const rule = (name: string, url: string, isActive: number) => ({ name: `${tag} ${name}`, eventType: 'InvoiceApproved', actionType: 'webhook', actionConfigJson: { url, method: 'POST' }, isActive });
      const inserted = await orm.insert(eventActionRules).values([
        rule('echo active', ECHO, 1),
        rule('echo localhost other port', 'http://localhost:4999/api/events/webhook-echo', 1),
        rule('echo bare path off', '/api/events/webhook-echo', 0),
        rule('partner', 'https://partner-f4c.example.com/in', 1),
        rule('loopback other path', 'http://127.0.0.1:3000/hook', 1),
        rule('placeholder', 'http://{{payload.host}}/api/events/webhook-echo', 1),
      ]).returning({ id: eventActionRules.id });
      const [echoActive, echoOther, echoOff, partner, otherPath, placeholder] = inserted.map(r => r.id);
      const dead = (n: string, targetId: number, extra: Partial<typeof deadLetterEvents.$inferInsert> = {}, kind = 'rule_action') => ({
        originalEventId: `${tag}-${n}`, eventType: 'InvoiceApproved', aggregateType: 'Invoice', aggregateId: '1', source: 'action_engine',
        metadata: { deliveryKind: kind, deliveryTargetId: targetId, deliveryJobId: 1 }, failureReason: 'refused', ...extra,
      });
      const deadRows = await orm.insert(deadLetterEvents).values([
        dead('a', echoActive),
        dead('b', echoActive),
        dead('off', echoOff),
        dead('partner', partner),
        dead('replayed', echoActive, { status: 'replayed', resolutionNotes: 'by hand' }),
        dead('webhook-kind', echoActive, {}, 'webhook'),
      ]).returning({ id: deadLetterEvents.id });
      const [deadA, deadB, deadOff, deadPartner, deadReplayed, deadOtherKind] = deadRows.map(r => r.id);
      const ruleState = async () => new Map((await orm.select({ id: eventActionRules.id, isActive: eventActionRules.isActive, cfg: eventActionRules.actionConfigJson, name: eventActionRules.name })
        .from(eventActionRules).where(inArray(eventActionRules.id, inserted.map(r => r.id)))).map(r => [r.id, r]));
      const deadState = async () => new Map((await orm.select().from(deadLetterEvents).where(inArray(deadLetterEvents.id, deadRows.map(r => r.id)))).map(r => [r.id, r]));
      const audits = async (id: number) => orm.select({ details: activityLogs.details, description: activityLogs.description }).from(activityLogs)
        .where(and(eq(activityLogs.entity, ruleEntity(id)), eq(activityLogs.entityId, String(id)))).orderBy(asc(activityLogs.id));
      try {
        const wrong: string[] = [];
        // in test (and development) nothing is touched
        const inTest = await retireEchoSimulatorRules({ NODE_ENV: 'test' } as NodeJS.ProcessEnv);
        if (inTest.rules !== 0 || inTest.deadLetters !== 0 || (await ruleState()).get(echoActive)?.isActive !== 1) wrong.push(`in test the repair changed ${JSON.stringify(inTest)}`);

        const first = await retireEchoSimulatorRules(PRODUCTION);
        const rules = await ruleState();
        const rows = await deadState();
        for (const id of [echoActive, echoOther]) if (rules.get(id)?.isActive !== 0) wrong.push(`echo rule #${id} is still active`);
        for (const id of [partner, otherPath, placeholder]) if (rules.get(id)?.isActive !== 1) wrong.push(`rule #${id} that is no echo rule was switched off`);
        if ((rules.get(echoActive)?.cfg as Record<string, unknown>)?.url !== ECHO || !rules.get(echoActive)?.name.endsWith('echo active')) wrong.push('the echo rule\'s address or name was edited');
        for (const id of [deadA, deadB, deadOff]) {
          const row = rows.get(id);
          if (row?.status !== 'dismissed' || row.resolutionNotes !== ECHO_RULE_DISMISS_NOTE || !row.resolvedAt || row.resolvedBy !== null) wrong.push(`dead letter #${id} is ${row?.status} (${row?.resolutionNotes})`);
        }
        if (rows.get(deadPartner)?.status !== 'quarantined') wrong.push(`the partner rule's dead letter is ${rows.get(deadPartner)?.status}`);
        if (rows.get(deadReplayed)?.status !== 'replayed' || rows.get(deadReplayed)?.resolutionNotes !== 'by hand') wrong.push('the replayed dead letter was rewritten');
        if (rows.get(deadOtherKind)?.status !== 'quarantined') wrong.push('a dead letter of another delivery kind was dismissed');
        // counts include the test database's own echo rules (put back below)
        if (first.rules < 2 || first.deadLetters < 3) wrong.push(`the first run reported ${JSON.stringify(first)}`);

        const activeAudits = await audits(echoActive);
        const activeDetails = activeAudits[0]?.details as { before?: { isActive?: number }; after?: { isActive?: number }; dismissedDeadLetterIds?: number[] } | undefined;
        if (activeAudits.length !== 1 || activeDetails?.before?.isActive !== 1 || activeDetails?.after?.isActive !== 0 || [...(activeDetails?.dismissedDeadLetterIds ?? [])].sort().join() !== [deadA, deadB].sort().join()) {
          wrong.push(`the active echo rule has ${activeAudits.length} audit rows: ${JSON.stringify(activeAudits)}`);
        }
        const offAudits = await audits(echoOff);
        if (rules.get(echoOff)?.isActive !== 0 || offAudits.length !== 1 || JSON.stringify((offAudits[0]?.details as { dismissedDeadLetterIds?: number[] })?.dismissedDeadLetterIds) !== JSON.stringify([deadOff])) {
          wrong.push(`the switched-off echo rule: ${JSON.stringify(offAudits)}`);
        }
        if ((await audits(partner)).length !== 0) wrong.push('the partner rule got an audit row');

        const second = await retireEchoSimulatorRules(PRODUCTION);
        if (second.rules !== 0 || second.deadLetters !== 0) wrong.push(`a second run changed ${JSON.stringify(second)}`);
        if ((await audits(echoActive)).length !== 1 || (await audits(echoOff)).length !== 1) wrong.push('a second run wrote audit rows');

        if (wrong.length > 0) throw new Error(wrong.join('; '));
        return 'echo rules off (address and name kept), three open dead letters dismissed with the note, partner / other path / placeholder / replayed / other kind untouched, one audit row per rule, second run 0/0, test env 0/0';
      } finally {
        const ids = inserted.map(r => r.id);
        await orm.delete(activityLogs).where(inArray(activityLogs.entity, ids.map(ruleEntity))).catch(() => undefined);
        await orm.delete(deadLetterEvents).where(inArray(deadLetterEvents.id, deadRows.map(r => r.id))).catch(() => undefined);
        await orm.delete(eventActionRules).where(inArray(eventActionRules.id, ids)).catch(() => undefined);
        // the test database's own echo rules and their dead letters as they were
        for (const r of before) {
          await orm.update(eventActionRules).set({ isActive: r.isActive, updatedAt: r.updatedAt }).where(eq(eventActionRules.id, r.id)).catch(() => undefined);
          await orm.delete(activityLogs).where(and(eq(activityLogs.entity, ruleEntity(r.id)), eq(activityLogs.username, 'سیستم'))).catch(() => undefined);
        }
        for (const d of beforeDead) {
          await orm.update(deadLetterEvents).set({ status: d.status, resolvedAt: d.resolvedAt, resolvedBy: d.resolvedBy, resolutionNotes: d.resolutionNotes }).where(eq(deadLetterEvents.id, d.id)).catch(() => undefined);
        }
      }
    });
  }

  const saveId = 'reg_rule_webhook_address_checked_on_save_site_fix_4c';
  if (shouldRun(saveId, 'site_fix_4c', 'echo', 'webhook', 'rule', 'ssrf', 'save')) {
    await runCase(saveId, 'site review fix 4c: an active webhook rule whose address the SSRF guard refuses is refused on create, on edit and when switched on (422 UNSAFE_TARGET_URL), while the same rule left off is saved and renamed, and the echo path is accepted in test', async () => {
      const { createHarness } = await import('../security/workflowTestHarness.js');
      const h = await createHarness();
      const ids: number[] = [];
      try {
        const manager = await h.sessionWith(['events.view', 'events.manage']);
        const wrong: string[] = [];
        const inside = 'http://127.0.0.1:3000/hook';
        const body = (name: string, url: string, isActive: number) => ({ name: `F4C ${h.tag} ${name}`, eventType: 'InvoiceApproved', actionType: 'webhook', isActive, actionConfigJson: { url, method: 'POST' } });
        const codeOf = (res: { body?: { code?: string } }) => res.body?.code;
        const created = await h.post('/api/events/action-rules', body('active inside', inside, 1), manager);
        if (created.status !== 422 || codeOf(created) !== 'UNSAFE_TARGET_URL') wrong.push(`create active inside: ${created.status} ${codeOf(created)}`);
        const off = await h.post('/api/events/action-rules', body('off inside', inside, 0), manager);
        const offId = Number(off.body?.id ?? off.body?.data?.id);
        if (offId) ids.push(offId);
        if (![200, 201].includes(off.status) || !offId) wrong.push(`create inactive inside: ${off.status}`);
        const renamed = await h.put(`/api/events/action-rules/${offId}`, { name: `F4C ${h.tag} renamed` }, manager);
        if (renamed.status !== 200) wrong.push(`rename of the rule left off: ${renamed.status} ${codeOf(renamed)}`);
        const toggled = await h.post(`/api/events/action-rules/${offId}/toggle`, { active: true }, manager);
        if (toggled.status !== 422 || codeOf(toggled) !== 'UNSAFE_TARGET_URL') wrong.push(`toggle on: ${toggled.status} ${codeOf(toggled)}`);
        const activated = await h.put(`/api/events/action-rules/${offId}`, { isActive: 1 }, manager);
        if (activated.status !== 422 || codeOf(activated) !== 'UNSAFE_TARGET_URL') wrong.push(`edit to active: ${activated.status} ${codeOf(activated)}`);
        const [stored] = await orm.select({ isActive: eventActionRules.isActive }).from(eventActionRules).where(eq(eventActionRules.id, offId));
        if (stored?.isActive !== 0) wrong.push(`the refused rule is now ${stored?.isActive}`);
        // moving an active rule's address inside is refused too
        const partner = await h.post('/api/events/action-rules', body('partner', 'https://partner-f4c.example.com/in', 1), manager);
        const partnerId = Number(partner.body?.id ?? partner.body?.data?.id);
        if (partnerId) ids.push(partnerId);
        if (![200, 201].includes(partner.status)) wrong.push(`create active partner: ${partner.status} ${codeOf(partner)}`);
        const moved = await h.put(`/api/events/action-rules/${partnerId}`, { actionConfigJson: { url: inside, method: 'POST' } }, manager);
        if (moved.status !== 422 || codeOf(moved) !== 'UNSAFE_TARGET_URL') wrong.push(`move active rule inside: ${moved.status} ${codeOf(moved)}`);
        // in test the echo simulator stays reachable, as today
        const echo = await h.post('/api/events/action-rules', body('echo', ECHO, 1), manager);
        const echoId = Number(echo.body?.id ?? echo.body?.data?.id);
        if (echoId) ids.push(echoId);
        if (![200, 201].includes(echo.status)) wrong.push(`create active echo in test: ${echo.status} ${codeOf(echo)}`);
        if (wrong.length > 0) throw new Error(wrong.join('; '));
        return 'active inside refused on create, edit and toggle; left off saved and renamed; partner moved inside refused; echo accepted in test';
      } finally {
        if (ids.length) {
          await orm.delete(activityLogs).where(inArray(activityLogs.entity, ids.map(ruleEntity))).catch(() => undefined);
          await orm.delete(eventActionRules).where(inArray(eventActionRules.id, ids)).catch(() => undefined);
        }
        await h.cleanup();
      }
    });
  }
  return results;
}
