import { z } from 'zod';
import { decimalInput } from '../../middleware/validate.js';
import { CREDIT_PURCHASE_TEXT_MAX } from '../../lib/treasury/creditPurchase.js';
import { settlementParts } from '../../lib/treasury/settlementPartsSchema.js';

/** v12 request 20: a purchase on credit with no warehouse receipt, and goods of a supplier a colleague paid themselves */
const id = (message: string) => z.coerce.number().int().positive(message).max(2147483647);
const text = z.string().max(CREDIT_PURCHASE_TEXT_MAX).optional();
const amount = decimalInput('مبلغ خرید')
  .refine(v => v !== undefined, 'مبلغ خرید الزامی است')
  .refine(v => v === undefined || Number(v) > 0, 'مبلغ خرید باید بزرگ‌تر از صفر باشد');

export const creditPurchaseSchema = z.object({
  body: z.object({
    supplierId: id('تأمین‌کننده را از فهرست انتخاب کنید'),
    date: z.string().optional(),
    reference: text,
    accountId: id('حساب هزینه یا دارایی خرید را انتخاب کنید'),
    projectId: z.number().int().positive().max(2147483647).nullable().optional(),
    costCenterId: z.number().int().positive().max(2147483647).nullable().optional(),
    amount,
    description: text,
    attachments: z.array(z.any()).optional(),
  }).strict(),
});

export const creditPurchaseListSchema = z.object({
  query: z.object({
    supplierId: z.string().regex(/^\d+$/).optional(),
    limit: z.string().regex(/^\d{1,3}$/).optional(),
  }).strict(),
});

export const creditPurchaseVoidSchema = z.object({
  params: z.object({ id: z.string().regex(/^\d+$/, 'شناسه خرید باید عددی باشد') }),
  body: z.object({ reason: z.string().trim().min(1, 'دلیل ابطال را بنویسید').max(CREDIT_PURCHASE_TEXT_MAX) }).strict(),
});

export const colleaguePurchaseSchema = z.object({
  body: z.object({
    personnelId: id('همکاری را که پول خرید را داده انتخاب کنید'),
    supplierId: id('تأمین‌کننده را از فهرست انتخاب کنید'),
    date: z.string().optional(),
    amount,
    allocations: settlementParts,
    description: text,
    attachments: z.array(z.any()).optional(),
  }).strict(),
});
