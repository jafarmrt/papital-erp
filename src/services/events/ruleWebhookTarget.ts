import { assertSafeExternalUrl } from '../../lib/ssrfGuard.js';

/**
 * Site review fix 4ج (the 2026-12-05 plan, owner's decision 2026-12-13): a webhook rule's address is checked when it is
 * saved, as a webhook subscription's is (`createSubscription`), not only when it sends. Only for a webhook rule that ends
 * up active, and only when something new would send: a new rule, a changed address or action type, or a rule switched on.
 * So an echo-simulator rule switched off on boot can still be renamed or deleted, but is refused when switched on again
 * in production. The address is read as the engine reads it: a bare path goes to this server's own port. A `{{…}}`
 * placeholder in the host part leaves the check to the send; one only in the path or query is checked with the
 * placeholder taken out. Refusal: 422 `UNSAFE_TARGET_URL` with the guard's Persian message; in test and development the
 * echo path passes as today.
 */
export interface RuleWebhookTargetState {
  actionType: string;
  actionConfigJson: unknown;
  isActive: number | boolean | null | undefined;
}

const urlOf = (config: unknown): unknown =>
  config && typeof config === 'object' && !Array.isArray(config) ? (config as Record<string, unknown>).url : undefined;

const isOn = (active: RuleWebhookTargetState['isActive']) => active === true || Number(active) === 1;

/** the address to check (bare path made absolute, placeholders outside the host taken out), or null to leave to the send */
export function ruleWebhookTargetToCheck(raw: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const value = raw.trim();
  if (value.startsWith('/')) return `http://127.0.0.1:${env.PORT || 3000}${value.replace(/\{\{[^}]*\}\}/g, 'x')}`;
  const host = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(value)?.[1] ?? value;
  if (host.includes('{{')) return null;
  return value.replace(/\{\{[^}]*\}\}/g, 'x');
}

/** `env` only for a test that stands for production (the echo exception reads `NODE_ENV` and `PORT`) */
export async function assertRuleWebhookTargetAllowed(next: RuleWebhookTargetState, previous?: RuleWebhookTargetState, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (next.actionType !== 'webhook' || !isOn(next.isActive)) return;
  const url = urlOf(next.actionConfigJson);
  if (typeof url !== 'string' || url.trim() === '') return;
  const unchanged = previous !== undefined && isOn(previous.isActive) && previous.actionType === 'webhook'
    && urlOf(previous.actionConfigJson) === url;
  if (unchanged) return;
  const target = ruleWebhookTargetToCheck(url, env);
  if (target === null) return;
  await assertSafeExternalUrl(target, { allowLocalEcho: true, env });
}
