import crypto from 'crypto';
import request from 'supertest';
import { TestCaseResult } from '../types.js';
import { runCase, type Harness, type ShouldRun } from './workflowTestHarness.js';
import { TEST_SETUP_TOKEN, setupTokenOf } from '../../services/auth/setupToken.js';

/**
 * Which bodies the API reads: up to 64 KB from anyone, more only for a signed-in user, the site app or the first setup
 * with its token. A body that is not JSON shows whether it was read: a reader answers 400 `INVALID_JSON_BODY`, a request
 * answered before that keeps its 401.
 */
const NOT_JSON_200_KB = `{"note": "${'x'.repeat(200 * 1024)}`;
const codeOf = (res: { body?: { code?: unknown } }) => String(res.body?.code ?? '');

/** runs with these settings in place and puts back what was there */
async function withSettings(h: Harness, values: Record<string, string>, run: () => Promise<void>): Promise<void> {
  const keys = Object.keys(values);
  const before = await h.q(`SELECT key, value FROM app_settings WHERE key = ANY($1)`, [keys]);
  try {
    for (const key of keys) {
      await h.q(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, values[key]]);
    }
    await run();
  } finally {
    await h.q(`DELETE FROM app_settings WHERE key = ANY($1)`, [keys]);
    for (const row of before) await h.q(`INSERT INTO app_settings (key, value) VALUES ($1, $2)`, [row.key, row.value]);
  }
}

export async function runRequestBodyTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  if (shouldRun('sec_request_body_by_session', 'security', 'requestbody')) {
    await runCase(results, {
      id: 'sec_request_body_by_session',
      name: 'A body over 64 KB is read only for a signed-in user, the site app or the first setup with its token',
      details: 'Without a live session a 200 KB body on a save route, an attachment route and an unknown address is answered 401 unread (a closed session too), and with one but no CSRF header 403; sign-in answers 413; setup asks its token and the Storefront API its key first, and with it reads the body; the signed-in user still sends 200 KB, 6 MB on an attachment route, and gets 413 over 5 MB elsewhere',
    }, async (h, wrong) => {
      const app = h.app as never;
      const post = (url: string, body: string, headers: Record<string, string> = {}) =>
        request(app).post(url).set({ 'Content-Type': 'application/json', ...headers }).send(body);
      const expect = (label: string, res: request.Response, status: number, code = '') => {
        if (res.status !== status || (code && codeOf(res) !== code)) wrong.push(`${label}: ${res.status} ${codeOf(res)}, expected ${status} ${code}`);
      };

      for (const url of ['/api/drafts', '/api/documents', '/api/accounting/vouchers', '/api/no-such-address']) {
        expect(`${url} without a session`, await post(url, NOT_JSON_200_KB), 401);
      }
      expect('a token that is not ours', await post('/api/drafts', NOT_JSON_200_KB, { Authorization: 'Bearer a.b.c' }), 401);
      for (const url of ['/api/login', '/api/auth/login', '/api/logout']) {
        expect(url, await post(url, NOT_JSON_200_KB), 413, 'PAYLOAD_TOO_LARGE');
      }

      const setupToken = setupTokenOf(process.env.ERP_SETUP_TOKEN, 'test') ?? TEST_SETUP_TOKEN;
      expect('setup without its token', await post('/api/setup', NOT_JSON_200_KB), 401, 'UNAUTHORIZED');
      expect('setup with another token', await post('/api/setup', NOT_JSON_200_KB, { 'x-setup-token': `${setupToken}-other` }), 401, 'UNAUTHORIZED');
      expect('setup with its token', await post('/api/setup', NOT_JSON_200_KB, { 'x-setup-token': setupToken }), 400, 'INVALID_JSON_BODY');
      const logo = JSON.stringify({ logo: 'x'.repeat(2 * 1024 * 1024) });
      expect('setup over 1 MB', await post('/api/setup', logo, { 'x-setup-token': setupToken }), 413, 'PAYLOAD_TOO_LARGE');

      const siteKey = `sf_body_${h.tag}`;
      const siteOrder = (key: string) => post('/api/storefront/v1/orders', NOT_JSON_200_KB, { Authorization: `Bearer ${key}` });
      await withSettings(h, { sf_enabled: '1', sf_api_key_sha256: crypto.createHash('sha256').update(siteKey).digest('hex') }, async () => {
        expect('the Storefront API with another key', await siteOrder('not-the-key'), 401);
        expect('the Storefront API with its key', await siteOrder(siteKey), 400, 'INVALID_JSON_BODY');
        // the guard asked by the reader is not asked again by the router: each large request counts once in its limit
        const left = async () => Number((await post('/api/storefront/v1/no-such-route', JSON.stringify({ note: 'x'.repeat(200 * 1024) }), { Authorization: `Bearer ${siteKey}` })).headers['ratelimit-remaining']);
        const [first, second] = [await left(), await left()];
        if (first - second !== 1) wrong.push(`a large Storefront API request took ${first - second} of the limit, expected 1`);
      });
      await withSettings(h, { sf_enabled: '0' }, async () => {
        expect('the Storefront API while it is off', await siteOrder(siteKey), 404);
      });

      const member = await h.sessionWith(['documents.view']);
      const signedIn = { Cookie: member.cookie, 'x-csrf-token': member.csrfToken };
      expect('a signed-in body without the CSRF header, refused before it is read', await post('/api/drafts', NOT_JSON_200_KB, { Cookie: member.cookie }), 403);
      expect('a signed-in 200 KB body', await post('/api/drafts', NOT_JSON_200_KB, signedIn), 400, 'INVALID_JSON_BODY');
      const draft = await post('/api/drafts', JSON.stringify({ entityType: 'invoice', payload: { text: 'x'.repeat(200 * 1024) } }), signedIn);
      if (draft.status >= 300) wrong.push(`a signed-in user's 200 KB draft: ${draft.status} ${codeOf(draft)}`);
      const six = `{"a": "${'x'.repeat(6 * 1024 * 1024)}"}`;
      expect('6 MB on an attachment route (read, then refused by permission)', await post('/api/accounting/vouchers', six, signedIn), 403);
      expect('6 MB on another route', await post('/api/drafts', six, signedIn), 413, 'PAYLOAD_TOO_LARGE');

      const out = await h.post('/api/auth/logout', {}, member);
      if (out.status !== 200) throw new Error(`logout returned ${out.status}`);
      expect('a session that signed out', await post('/api/drafts', NOT_JSON_200_KB, signedIn), 401);
    });
  }

  if (shouldRun('sec_webhook_body_after_signature', 'security', 'requestbody', 'woocommerce')) {
    await runCase(results, {
      id: 'sec_webhook_body_after_signature',
      name: 'The shop webhook reads its fields only after the signature',
      details: 'With a webhook secret set, a broken body with a wrong signature is refused for its signature (401), the same body signed is 400 INVALID_JSON_BODY, and a signed 300 KB body without an order and a signed empty one are answered 200, and one over 2 MB is 413; with no secret set only a short ping is read',
    }, async (h, wrong) => {
      const { sealSettingValue } = await import('../../services/settings/settingSecrets.js');
      const secret = `body-order-${h.tag}`;
      const send = (body: string, signature: string) => request(h.app as never).post('/api/woocommerce/webhook/order')
        .set({ 'Content-Type': 'application/json', 'X-WC-Webhook-Topic': 'order.updated', 'X-WC-Webhook-Signature': signature }).send(body);
      const sign = (body: string) => crypto.createHmac('sha256', secret).update(body).digest('base64');
      await withSettings(h, { wc_webhook_secret: sealSettingValue('wc_webhook_secret', secret) }, async () => {
        const unsigned = await send('{"id": 5, ', sign('other'));
        if (unsigned.status !== 401 || codeOf(unsigned) !== 'WC_WEBHOOK_SIGNATURE_INVALID') wrong.push(`a wrong signature: ${unsigned.status} ${codeOf(unsigned)}`);
        const broken = await send('{"id": 5, ', sign('{"id": 5, '));
        if (broken.status !== 400 || codeOf(broken) !== 'INVALID_JSON_BODY') wrong.push(`a signed broken body: ${broken.status} ${codeOf(broken)}`);
        const long = JSON.stringify({ note: 'سفارش '.repeat(30_000) });
        const read = await send(long, sign(long));
        if (read.status !== 200 || read.body?.success !== true) wrong.push(`a signed long body: ${read.status} ${JSON.stringify(read.body)}`);
        const empty = await send('', sign(''));
        if (empty.status !== 200) wrong.push(`a signed empty body: ${empty.status} ${JSON.stringify(empty.body)}`);
        const huge = JSON.stringify({ note: 'x'.repeat(3 * 1024 * 1024) });
        const refused = await send(huge, sign(huge));
        if (refused.status !== 413 || codeOf(refused) !== 'PAYLOAD_TOO_LARGE') wrong.push(`a body over 2 MB: ${refused.status} ${codeOf(refused)}`);
      });
      await withSettings(h, { wc_webhook_secret: '' }, async () => {
        const ping = await send('{"webhook_id": 7}', '');
        if (ping.status !== 200 || ping.body?.status !== 'ping_received') wrong.push(`a ping with no secret set: ${ping.status} ${JSON.stringify(ping.body)}`);
        const long = await send(JSON.stringify({ webhook_id: 7, note: 'x'.repeat(100 * 1024) }), '');
        if (long.status !== 403 || codeOf(long) !== 'WC_WEBHOOK_SECRET_NOT_SET') wrong.push(`100 KB with no secret set: ${long.status} ${codeOf(long)}`);
      });
    });
  }
  return results;
}
