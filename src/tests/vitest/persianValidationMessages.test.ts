/**
 * v9.0.78 (TD-529, B02-14): every 400 validation message is Persian and says what to change. Before, the default Zod
 * messages were English ("Invalid input: expected string, received undefined") and only the field name was translated.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Request, Response } from 'express';
import { validate } from '../../middleware/validate';
import { UNLABELLED_FIELD } from '../../lib/validationMessages';

async function messageFor(schema: z.ZodType, input: { body?: unknown; query?: unknown; params?: unknown }): Promise<{ status: number; message: string; issues: string[] }> {
  const req = { body: input.body ?? {}, query: input.query ?? {}, params: input.params ?? {} } as unknown as Request;
  return new Promise((resolve, reject) => {
    let status = 200;
    const res = {
      status(code: number) { status = code; return res; },
      json(body: { message: string; details: { issues: Array<{ message: string }> } }) {
        resolve({ status, message: body.message, issues: body.details.issues.map(i => i.message) });
        return res;
      },
    } as unknown as Response;
    validate(schema)(req, res, (err?: unknown) => (err ? reject(err) : resolve({ status: 200, message: '', issues: [] })));
  });
}

/** Latin letters left after removing raw field names shown in «» */
const latinOutsideFieldNames = (text: string) => text.replace(/«[^»]*»/g, '').match(/[A-Za-z]+/g) ?? [];

const login = z.object({ body: z.object({ username: z.string(), password: z.string() }) });
const user = z.object({ body: z.object({ username: z.string().trim().min(3), password: z.string().min(6), role: z.string() }) });
const mixed = z.object({
  body: z.object({
    quantity: z.number().int().positive(),
    price: z.number().max(1000),
    status: z.enum(['draft', 'final']),
    email: z.string().email(),
    items: z.array(z.object({ itemId: z.number() })).min(1),
    amount: z.union([z.number(), z.string()]),
    discountCode: z.string(),
    notes: z.string().max(5),
  }).strict(),
});

describe('TD-529 Persian validation messages', () => {
  it('an empty login says which fields to fill, in Persian', async () => {
    const r = await messageFor(login, { body: {} });
    expect(r.status).toBe(400);
    expect(r.issues).toEqual(['نام کاربری را وارد کنید', 'رمز عبور را وارد کنید']);
    expect(latinOutsideFieldNames(r.message)).toEqual([]);
  });

  it('wrong types and lengths name the fix with Persian digits', async () => {
    const r = await messageFor(user, { body: { username: 'ab', password: 12345678, role: 'accountant' } });
    expect(r.issues).toEqual(['نام کاربری باید دست‌کم ۳ نویسه باشد', 'رمز عبور باید متن باشد']);
    const short = await messageFor(user, { body: { username: 'abcd', password: '123', role: 'x' } });
    expect(short.issues).toEqual(['رمز عبور باید دست‌کم ۶ نویسه باشد']);
  });

  it('no message has Latin text, an unlabelled field included', async () => {
    const r = await messageFor(mixed, { body: {
      quantity: -1, price: 5000, status: 'open', email: 'not-mail', items: [], amount: true, discountCode: 5, notes: 'longer text', extra: 1,
    } });
    expect(r.status).toBe(400);
    expect(r.issues.length).toBeGreaterThanOrEqual(8);
    for (const m of r.issues) expect(latinOutsideFieldNames(m), m).toEqual([]);
    expect(latinOutsideFieldNames(r.message)).toEqual([]);
    expect(r.issues).toContain('مقدار / تعداد باید بیشتر از ۰ باشد');
    expect(r.issues).toContain('یکی از گزینه‌های مجاز را برای وضعیت انتخاب کنید');
    // v11 phase 6.3b: an unlabelled field no longer shows its raw key
    expect(r.issues).toContain(`${UNLABELLED_FIELD} باید متن باشد`);
    expect(r.message).not.toContain('discountCode');
  });

  it('the same message is shown once, and the item fields have their names', async () => {
    const unlabelled = z.object({ body: z.object({ fieldOne: z.string(), fieldTwo: z.string(), fieldThree: z.string() }) });
    const r = await messageFor(unlabelled, { body: {} });
    expect(r.message).toBe(`خطای اعتبارسنجی: ${UNLABELLED_FIELD} را وارد کنید`);
    expect(r.issues).toHaveLength(3);
    const item = z.object({ body: z.object({ color: z.string(), material: z.string(), size: z.string() }) });
    const named = await messageFor(item, { body: { color: null, material: null, size: null } });
    expect(named.message).toBe('خطای اعتبارسنجی: رنگ را وارد کنید | جنس را وارد کنید | اندازه را وارد کنید');
  });

  it('a message written by the schema itself is kept', async () => {
    const custom = z.object({ body: z.object({ password: z.string().min(8, 'رمز عبور باید حداقل ۸ کاراکتر باشد') }) });
    const r = await messageFor(custom, { body: { password: 'short' } });
    expect(r.issues).toEqual(['رمز عبور باید حداقل ۸ کاراکتر باشد']);
    expect(r.message).toBe('خطای اعتبارسنجی: رمز عبور باید حداقل ۸ کاراکتر باشد');
  });
});
