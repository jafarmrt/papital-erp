// @vitest-environment node
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { PUBLIC_BODY_BYTES, bodyReadPlan, declaredBodyBytes } from '../../lib/requestBodyPlan';
import { wooWebhookBytes, wooWebhookFields } from '../../lib/woocommerce/wooWebhookBody';

vi.mock('../../middleware/auth', () => ({ requestSession: vi.fn() }));
const { requestBodyReader } = await import('../../middleware/requestBody');

const sized = (bytes: number, extra: Record<string, string> = {}) => ({ 'content-length': String(bytes), ...extra });
const BIG = PUBLIC_BODY_BYTES + 1;

describe('request_body_plan', () => {
  it('reads up to 64 KB from anyone and more only with a session', () => {
    expect(bodyReadPlan('POST', '/api/documents', sized(PUBLIC_BODY_BYTES))).toBe('small');
    expect(bodyReadPlan('PUT', '/api/documents/7', sized(BIG))).toBe('session');
    expect(bodyReadPlan('POST', '/API/Documents/', sized(BIG))).toBe('session');
    expect(bodyReadPlan('POST', '/api/media/assets', sized(30_000_000))).toBe('session');
  });

  it('keeps sign-in and sign-out small whatever their size', () => {
    for (const path of ['/api/login', '/api/auth/login', '/api/Auth/Login/', '/api/logout']) {
      expect(bodyReadPlan('POST', path, sized(BIG))).toBe('small');
    }
  });

  it('takes a larger setup body, the company logo, only with the setup token', () => {
    expect(bodyReadPlan('POST', '/api/setup', sized(PUBLIC_BODY_BYTES))).toBe('small');
    expect(bodyReadPlan('POST', '/api/setup/', sized(BIG))).toBe('setup');
    expect(bodyReadPlan('POST', '/api/setup/status', sized(BIG))).toBe('session');
  });

  it('asks the site app key for a larger Storefront API body and leaves the webhook to its route', () => {
    expect(bodyReadPlan('POST', '/api/storefront/v1/orders/1405-1/receipts', sized(BIG))).toBe('site_app');
    expect(bodyReadPlan('POST', '/api/storefront/products/7', sized(BIG))).toBe('session');
    expect(bodyReadPlan('POST', '/api/woocommerce/webhook/order', sized(BIG))).toBe('webhook');
    expect(bodyReadPlan('POST', '/api/woocommerce/webhook/order/', sized(10))).toBe('webhook');
    // a signature may be over an empty body, so it stays with the webhook
    expect(bodyReadPlan('POST', '/api/woocommerce/webhook/order', sized(0))).toBe('webhook');
  });

  it('reads nothing without a body or outside the API', () => {
    expect(bodyReadPlan('POST', '/api/documents', {})).toBe('none');
    expect(bodyReadPlan('POST', '/api/documents', sized(0))).toBe('none');
    expect(bodyReadPlan('POST', '/', sized(BIG))).toBe('none');
    expect(bodyReadPlan('POST', '/apiary', sized(BIG))).toBe('none');
  });

  it('reads no body of a GET or HEAD, whatever its headers say', () => {
    for (const method of ['GET', 'HEAD']) {
      expect(bodyReadPlan(method, '/api/public-settings', { 'transfer-encoding': 'chunked' })).toBe('none');
      expect(bodyReadPlan(method, '/api/woocommerce/webhook/order', { 'transfer-encoding': 'chunked' })).toBe('none');
      expect(bodyReadPlan(method, '/api/health/live', sized(BIG, { 'content-encoding': 'gzip' }))).toBe('none');
    }
  });

  it('takes a size that is not declared, or of a compressed body, as large', () => {
    expect(declaredBodyBytes({ 'transfer-encoding': 'chunked' })).toBe(Infinity);
    expect(declaredBodyBytes(sized(100, { 'content-encoding': 'gzip' }))).toBe(Infinity);
    expect(declaredBodyBytes(sized(100, { 'content-encoding': 'identity' }))).toBe(100);
    expect(bodyReadPlan('POST', '/api/documents', { 'transfer-encoding': 'chunked' })).toBe('session');
    expect(bodyReadPlan('POST', '/api/login', { 'transfer-encoding': 'chunked' })).toBe('small');
  });
});

describe('request_body_reader', () => {
  it('ends a request whose client left during the key check instead of passing it on without a body', async () => {
    const req = { path: '/api/storefront/v1/orders', method: 'POST', headers: sized(BIG), destroyed: false };
    const reader = requestBodyReader({
      siteAppGuard: (_req, _res, next) => { req.destroyed = true; next(); },
      standardLimit: '5mb', attachmentLimit: '14mb', takesAttachments: () => false,
    });
    const next = vi.fn();
    await reader(req as unknown as Request, {} as Response, next as NextFunction);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toMatchObject({ type: 'request.aborted' });
  });
});

describe('woo_webhook_body', () => {
  const json = { 'content-type': 'application/json' };

  it('reads JSON and form fields from the raw bytes', () => {
    expect(wooWebhookFields({ body: Buffer.from('{"id":5,"number":"5"}'), headers: json })).toEqual({ id: 5, number: '5' });
    expect(wooWebhookFields({ body: Buffer.from('webhook_id=12'), headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' } })).toEqual({ webhook_id: '12' });
    expect(wooWebhookFields({ body: Buffer.alloc(0), headers: json })).toEqual({});
    expect(wooWebhookFields({ body: undefined, headers: json })).toEqual({});
    expect(wooWebhookFields({ body: Buffer.from('\uFEFF{"id":5}'), headers: json })).toEqual({ id: 5 });
    expect(wooWebhookFields({ body: Buffer.from('{"id":5}'), headers: {} })).toEqual({ id: 5 });
  });

  it('takes no field from a body of another type', () => {
    expect(wooWebhookFields({ body: Buffer.from('hello'), headers: { 'content-type': 'text/plain' } })).toEqual({});
  });

  it('counts a long body that came unsigned as an order without reading it, and refuses broken JSON', () => {
    expect(wooWebhookFields({ body: Buffer.from('{"webhook_id":1}'.padEnd(200)), headers: json }, 100)).toEqual({ id: 'unread' });
    expect(() => wooWebhookFields({ body: Buffer.from('{"id":'), headers: json })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'INVALID_JSON_BODY' }));
  });

  it('signs the bytes as they came', () => {
    const raw = Buffer.from('{ "id": 5 }');
    expect(wooWebhookBytes({ body: raw, headers: json })).toBe(raw);
  });
});
