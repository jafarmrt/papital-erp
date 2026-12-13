// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isEchoSimulatorUrl } from '../../lib/ssrfGuard';
import { assertRuleWebhookTargetAllowed, ruleWebhookTargetToCheck } from '../../services/events/ruleWebhookTarget';

const PRODUCTION = { NODE_ENV: 'production', PORT: '3000' } as NodeJS.ProcessEnv;
const TEST = { NODE_ENV: 'test', PORT: '3000' } as NodeJS.ProcessEnv;
const ECHO = 'http://127.0.0.1:3000/api/events/webhook-echo';
const hook = (url: string, isActive = 1) => ({ actionType: 'webhook', actionConfigJson: { url }, isActive });

// site review fix 4ج: an echo-simulator rule is known by its address alone, in any environment, and an active webhook
// rule's address is checked when it is saved or switched on
describe('the echo-simulator address (site review fix 4c)', () => {
  it('names a loopback host or a bare path with the exact echo path, on any port', () => {
    for (const url of [ECHO, '/api/events/webhook-echo', 'http://localhost:4100/api/events/webhook-echo', 'http://[::1]:8080/api/events/webhook-echo', 'https://LOCALHOST/api/events/webhook-echo?x=1']) {
      expect(isEchoSimulatorUrl(url), url).toBe(true);
    }
  });

  it('never names another path, another host, a placeholder or no address', () => {
    for (const url of ['http://127.0.0.1:3000/hook', 'http://127.0.0.1:3000/api/events/webhook-echo/x', 'https://partner.example.com/api/events/webhook-echo',
      'http://{{payload.host}}/api/events/webhook-echo', 'http://127.0.0.1:3000/api/events/webhook-echo?{{payload.id}}', 'not a url', '', 'ftp://127.0.0.1/api/events/webhook-echo']) {
      expect(isEchoSimulatorUrl(url), url).toBe(false);
    }
    expect(isEchoSimulatorUrl(undefined)).toBe(false);
    expect(isEchoSimulatorUrl(42)).toBe(false);
  });
});

describe('the webhook rule address on save (site review fix 4c)', () => {
  it('reads the address as the engine does: a bare path on this server, a placeholder outside the host taken out', () => {
    expect(ruleWebhookTargetToCheck('/api/events/webhook-echo', { PORT: '4100' } as NodeJS.ProcessEnv)).toBe('http://127.0.0.1:4100/api/events/webhook-echo');
    expect(ruleWebhookTargetToCheck('https://partner.example.com/in/{{payload.id}}', TEST)).toBe('https://partner.example.com/in/x');
    expect(ruleWebhookTargetToCheck('https://{{payload.host}}/in', TEST)).toBeNull();
  });

  it('refuses the echo address of an active rule in production, and lets it through in test', async () => {
    await expect(assertRuleWebhookTargetAllowed(hook(ECHO), undefined, PRODUCTION)).rejects.toMatchObject({ statusCode: 422, code: 'UNSAFE_TARGET_URL' });
    await expect(assertRuleWebhookTargetAllowed(hook('/api/events/webhook-echo'), undefined, PRODUCTION)).rejects.toMatchObject({ code: 'UNSAFE_TARGET_URL' });
    await expect(assertRuleWebhookTargetAllowed(hook(ECHO), undefined, TEST)).resolves.toBeUndefined();
  });

  it('checks only what would send something new: a rule left off, an unchanged active rule and another action pass', async () => {
    const offEcho = hook(ECHO, 0);
    await expect(assertRuleWebhookTargetAllowed(offEcho, undefined, PRODUCTION)).resolves.toBeUndefined();
    // a rename of the rule switched off on boot
    await expect(assertRuleWebhookTargetAllowed({ ...offEcho }, offEcho, PRODUCTION)).resolves.toBeUndefined();
    // switching it on, or moving an active rule to the echo address, is refused
    await expect(assertRuleWebhookTargetAllowed(hook(ECHO, 1), offEcho, PRODUCTION)).rejects.toMatchObject({ code: 'UNSAFE_TARGET_URL' });
    await expect(assertRuleWebhookTargetAllowed(hook(ECHO, 1), hook('https://partner.example.com/in', 1), PRODUCTION)).rejects.toMatchObject({ code: 'UNSAFE_TARGET_URL' });
    // an active rule saved again at the same address is not checked again
    await expect(assertRuleWebhookTargetAllowed(hook(ECHO, 1), hook(ECHO, 1), PRODUCTION)).resolves.toBeUndefined();
    await expect(assertRuleWebhookTargetAllowed({ actionType: 'audit_log', actionConfigJson: { url: ECHO }, isActive: 1 }, undefined, PRODUCTION)).resolves.toBeUndefined();
    // a placeholder in the host is left to the send
    await expect(assertRuleWebhookTargetAllowed(hook('http://{{payload.host}}/api/events/webhook-echo'), undefined, PRODUCTION)).resolves.toBeUndefined();
  });
});
