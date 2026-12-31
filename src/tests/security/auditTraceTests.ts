import request from 'supertest';
import { TestCaseResult } from '../types.js';
import { runCase, type ShouldRun } from './workflowTestHarness.js';

/**
 * v10.0.198 (TD-963, OBS-R2-07): an audit row had no trace id, so the audit rows of one request could not be found
 * from the id its error answer and the log files carry, and the transfer delete inserted its audit row directly
 * with an empty `catch {}`, outside `logActivity`. Both fail on v10.0.21.
 */
export async function runAuditTraceTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  if (shouldRun('sec_audit_row_trace_id_td_963', 'security', 'td963', 'audit', 'package2')) {
    await runCase(results, {
      id: 'sec_audit_row_trace_id_td_963',
      name: 'v10.0.22: an audit row carries the trace id of its request; the transfer delete audits through logActivity in its transaction (TD-963)',
      details: 'OBS-R2-07: activity_logs had no trace id and the transfer delete wrote its audit row directly, swallowing errors; now DELETE /transfers/:code with X-Request-ID writes one audit row with that trace id and the transfer before the delete, and logActivity inside a request context stores the context id',
    }, async (h, wrong) => {
      const code = `T963-${h.tag}`;
      const traceId = `td963trace${h.tag}`;
      const created = await h.post('/api/transfers', { code, title: `ترنسفر ${h.tag}`, version: null });
      if (created.status >= 300) throw new Error(`creating the transfer returned ${created.status}`);

      const deleted = await request(h.app as Parameters<typeof request>[0]).delete(`/api/transfers/${code}`)
        .set('Cookie', h.admin.cookie).set('x-csrf-token', h.admin.csrfToken).set('X-Request-ID', traceId);
      if (deleted.status !== 200) throw new Error(`deleting the transfer returned ${deleted.status}`);
      const rows = await h.q(`SELECT trace_id, details FROM activity_logs WHERE entity = 'ترنسفر' AND action = 'DELETE' AND entity_id = $1`, [code]);
      if (rows.length !== 1) wrong.push(`transfer delete audit rows: ${rows.length}, not 1`);
      if (rows[0] && rows[0].trace_id !== traceId) wrong.push(`the transfer delete audit row has trace id «${String(rows[0].trace_id)}», not the request's «${traceId}»`);
      const before = (rows[0]?.details as { before?: { code?: unknown } } | undefined)?.before;
      if (rows[0] && before?.code !== code) wrong.push('the transfer delete audit row has no «before» snapshot');

      const { logActivity } = await import('../../lib/auditLogger.js');
      const { requestContextStorage } = await import('../../lib/requestContext.js');
      const contextId = `td963ctx${h.tag}`;
      const logged = await requestContextStorage.run({ requestId: contextId, correlationId: contextId, startTime: Date.now() }, () =>
        logActivity({ action: 'UPDATE', entity: 'ترنسفر', entityId: `${code}-ctx`, description: 'TD-963 context check', strict: true }));
      const [ctxRow] = await h.q('SELECT trace_id FROM activity_logs WHERE id = $1', [logged.id]);
      if (ctxRow?.trace_id !== contextId) wrong.push(`logActivity in a request context stored trace id «${String(ctxRow?.trace_id)}», not «${contextId}»`);
    });
  }

  if (shouldRun('sec_audit_row_device_v12', 'security', 'audit', 'device')) {
    await runCase(results, {
      id: 'sec_audit_row_device_v12',
      name: 'v12: an audit row holds the address and browser of its request, also when its writer passes no request',
      details: 'v12 evaluation 3c: only rows written with `req` had an address and only sign-ins had a browser; now logActivity reads both from the request context, leaves background rows and details of their own alone, and the user list tells accounts from other names',
    }, async (h, wrong) => {
      const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36';
      const code = `V12DEV-${h.tag}`;
      const created = await request(h.app as Parameters<typeof request>[0]).post('/api/transfers')
        .set('Cookie', h.admin.cookie).set('x-csrf-token', h.admin.csrfToken).set('User-Agent', agent)
        .send({ code, title: `device ${h.tag}`, version: null });
      if (created.status >= 300) throw new Error(`creating the transfer returned ${created.status}`);
      const [row] = await h.q(`SELECT ip_address, details FROM activity_logs WHERE entity_id = $1 ORDER BY id LIMIT 1`, [code]);
      if (!row) throw new Error('the transfer wrote no audit row');
      if (!row.ip_address) wrong.push('the audit row of a browser request has no address');
      if ((row.details as { userAgent?: unknown }).userAgent !== agent) wrong.push(`the audit row holds the browser ${JSON.stringify((row.details as { userAgent?: unknown }).userAgent)}`);

      const { logActivity } = await import('../../lib/auditLogger.js');
      const { requestContextStorage } = await import('../../lib/requestContext.js');
      const store = { requestId: `v12dev${h.tag}`, correlationId: `v12dev${h.tag}`, startTime: Date.now() };
      const write = async (client: { ip: string; userAgent: string } | undefined, extra: Record<string, unknown> = {}) => {
        const logged = await requestContextStorage.run({ ...store, client }, () =>
          logActivity({ username: `v12dev-${h.tag}`, action: 'UPDATE', entity: 'ترنسفر', entityId: `${code}-ctx`, description: 'device check', strict: true, ...extra }));
        const [saved] = await h.q('SELECT ip_address, details FROM activity_logs WHERE id = $1', [logged.id]);
        return JSON.stringify([saved.ip_address, saved.details]);
      };
      const client = { ip: '10.9.8.7', userAgent: agent };
      const expected: Array<[string, string, unknown]> = [
        ['a writer without a request', await write(client), ['10.9.8.7', { userAgent: agent }]],
        ['a writer that names both', await write(client, { ipAddress: '10.1.1.1', details: { userAgent: 'own' } }), ['10.1.1.1', { userAgent: 'own' }]],
        ['a list as details', await write(client, { details: [1, 2] }), ['10.9.8.7', [1, 2]]],
        ['background work', await write(undefined), ['', {}]],
      ];
      for (const [what, got, want] of expected) if (got !== JSON.stringify(want)) wrong.push(`${what}: ${got}, expected ${JSON.stringify(want)}`);

      // a row that names another user than the one of the request holds no device, and one that names the same user does
      const [owner] = await h.q('SELECT id FROM users WHERE is_deleted = 0 ORDER BY id LIMIT 1', []);
      const asUser = async (contextUser: number) => {
        const logged = await requestContextStorage.run({ ...store, client, userId: contextUser }, () =>
          logActivity({ userId: Number(owner.id), username: `v12dev-${h.tag}`, action: 'UPDATE', entity: 'ترنسفر', description: 'device owner check', strict: true }));
        return String((await h.q('SELECT ip_address FROM activity_logs WHERE id = $1', [logged.id]))[0].ip_address);
      };
      const own = await asUser(Number(owner.id)), others = await asUser(Number(owner.id) + 1_000_000);
      if (own !== client.ip || others !== '') wrong.push(`address of a user's own row «${own}», of a row that names someone else «${others}»`);

      const { ActivityLogQueryService } = await import('../../services/system/activityLogQuery.service.js');
      const { users } = await ActivityLogQueryService.getFilterOptions();
      const accounts = (await h.q('SELECT username, full_name FROM users WHERE is_deleted = 0', [])).map(u => ({ username: String(u.username), fullName: String(u.full_name).trim() }));
      const accountsOf = (name: string) => accounts.filter(u => u.username === name || u.fullName === name.trim()).map(u => u.username);
      const misread = users.filter(u => (u.account ? !accountsOf(u.username).includes(u.account) : accountsOf(u.username).length > 0)).map(u => `${u.username} -> ${u.account}`);
      if (misread.length > 0) wrong.push(`names read wrongly as account or not: ${misread.join(', ')}`);
      if (users.find(u => u.username === `v12dev-${h.tag}`)?.account !== '') wrong.push('a name without an account is counted as one');

      // a writer that stores the full name still leads to the account
      const [person] = await h.q('SELECT username, full_name FROM users WHERE is_deleted = 0 AND full_name <> username ORDER BY id LIMIT 1', []);
      await write(undefined, { username: String(person.full_name) });
      const byName = (await ActivityLogQueryService.getFilterOptions()).users.find(u => u.username === String(person.full_name).trim());
      if (!byName || !accountsOf(byName.username).includes(byName.account)) wrong.push(`the full name of an account leads to ${JSON.stringify(byName)}`);

      // an event replayed from someone's request: its rows name the user of the event, so they hold no device
      const { createDomainEvent } = await import('../../services/events/domainEvents.js');
      const { domainEventBus } = await import('../../services/events/domainEventBus.js');
      const probe = `V12DeviceProbe${h.tag}`;
      let replayed = '';
      domainEventBus.subscribe(probe, async () => {
        const logged = await logActivity({ username: `v12dev-${h.tag}`, action: 'UPDATE', entity: 'ترنسفر', description: 'replay check', strict: true });
        const [saved] = await h.q('SELECT ip_address, details, trace_id FROM activity_logs WHERE id = $1', [logged.id]);
        replayed = JSON.stringify([saved.ip_address, saved.details, saved.trace_id]);
      }, 'v12-device-probe');
      const event = createDomainEvent({ eventType: probe, aggregateType: 'Item', aggregateId: 1, payload: {} });
      const { failures } = await requestContextStorage.run({ ...store, client }, () => domainEventBus.dispatchTracked(event));
      if (failures.length > 0 || replayed !== JSON.stringify(['', {}, store.requestId])) wrong.push(`the row of a replayed event: ${replayed} ${JSON.stringify(failures)}`);
    });
  }

  return results;
}
