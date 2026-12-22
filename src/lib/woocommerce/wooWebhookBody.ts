import qs from 'qs';
import { AppError, INVALID_JSON_BODY } from '../../errors/customErrors.js';

/**
 * The body of the shop's order webhook. The app keeps it as the raw bytes it came in (`requestBodyReader`), because the
 * signature is over those bytes; its fields are read from them once the route has checked the signature. While no secret is
 * set, a short body is read only to tell a connection test from an order.
 */
export interface WooWebhookRequest {
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
}

type Fields = Record<string, unknown>;
const asFields = (value: unknown): Fields => (value && typeof value === 'object' ? value as Fields : {});

export function wooWebhookBytes(req: WooWebhookRequest): Buffer {
  return Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
}

/** `maxBytes` is for a call that came without a signature: a longer one is not read and counts as an order */
export function wooWebhookFields(req: WooWebhookRequest, maxBytes = Infinity): Fields {
  if (!Buffer.isBuffer(req.body)) return asFields(req.body);
  if (req.body.length === 0) return {};
  if (req.body.length > maxBytes) return { id: 'unread' };
  const text = req.body.toString('utf8').replace(/^\uFEFF/, '');
  const type = String(req.headers['content-type'] ?? '').toLowerCase();
  if (type.startsWith('application/x-www-form-urlencoded')) return asFields(qs.parse(text));
  if (type && !type.includes('json')) return {};
  try {
    return asFields(JSON.parse(text));
  } catch {
    throw new AppError(INVALID_JSON_BODY.message, INVALID_JSON_BODY.statusCode, INVALID_JSON_BODY.code);
  }
}
