/**
 * How the body of a request is read, decided from its address and headers alone, before a byte of it is taken:
 * - `none`: it has no body, it is a GET or HEAD (no such route reads one), or it is not for the API;
 * - `webhook`: the shop's order webhook, kept as raw bytes until its signature is checked;
 * - `small`: at most `PUBLIC_BODY_BYTES`, from anyone (sign-in and every ordinary form);
 * - `setup`: a larger body of the first setup (the company logo), only with the setup token in its header;
 * - `site_app`: a larger body for the Storefront API, only with the site app's key;
 * - `session`: any other larger body, only for a signed-in user.
 */
export type BodyReadPlan = 'none' | 'webhook' | 'small' | 'setup' | 'site_app' | 'session';

export const PUBLIC_BODY_BYTES = 64 * 1024;
export const WEBHOOK_BODY_LIMIT = '2mb';
/** the setup form's logo is at most 300 KB (`compressTo300KB`), 400 KB as a data URL */
export const SETUP_BODY_LIMIT = '1mb';

/** addresses that answer without a session and whose body is a few fields */
const SMALL_ONLY_PATHS = new Set(['/api/login', '/api/auth/login', '/api/logout', '/api/auth/logout', '/api/events/webhook-echo']);
const SETUP_PATH = '/api/setup';
const WEBHOOK_PATH = '/api/woocommerce/webhook/order';
const SITE_APP_PREFIX = '/api/storefront/v1/';

type HeaderBag = Record<string, string | string[] | undefined>;

/** the size the client declares; Infinity when it declares none or sends a compressed body, whose real size is not known */
export function declaredBodyBytes(headers: HeaderBag): number {
  const encoding = String(headers['content-encoding'] ?? 'identity').trim().toLowerCase();
  const length = headers['content-length'];
  if (headers['transfer-encoding'] !== undefined || (encoding !== '' && encoding !== 'identity')) return Infinity;
  if (length === undefined) return 0;
  const bytes = Number(length);
  return Number.isFinite(bytes) && bytes >= 0 ? bytes : Infinity;
}

export function bodyReadPlan(method: string, requestPath: string, headers: HeaderBag): BodyReadPlan {
  // Express matches a path in any letter case and with a trailing slash, so the plan does too
  const path = requestPath.toLowerCase().replace(/\/+$/, '');
  if (!path.startsWith('/api/') || method === 'GET' || method === 'HEAD') return 'none';
  // before the size: a signature may be over an empty body
  if (path === WEBHOOK_PATH) return 'webhook';
  const bytes = declaredBodyBytes(headers);
  if (bytes === 0) return 'none';
  if (SMALL_ONLY_PATHS.has(path) || bytes <= PUBLIC_BODY_BYTES) return 'small';
  if (path === SETUP_PATH) return 'setup';
  return path.startsWith(SITE_APP_PREFIX) ? 'site_app' : 'session';
}
