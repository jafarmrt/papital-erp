import { z } from 'zod';
import { storageDateParam } from '../../middleware/validate.js';

/** v12 (full review fixes, package 7): the account's balance in the program at the end of the last day of a bank statement */
export const reconcileBalanceQuerySchema = z.object({
  query: z.object({
    bankAccountId: z.coerce.number().int().positive('شناسه حساب بانکی الزامی است'),
    asOf: storageDateParam.refine((day): day is string => Boolean(day), 'روز پایان صورت‌حساب الزامی است'),
  }),
});

export const reconcileSchema = z.object({
  body: z.object({
    bankAccountId: z.coerce.number().int().positive('شناسه حساب بانکی الزامی است'),
    txIds: z.array(z.coerce.number().int().positive('شناسه تراکنش نامعتبر است')).max(2000).optional().default([]),
    // v10.0.254 (TD-971): چک‌های وصول‌شده همین حساب
    chequeIds: z.array(z.coerce.number().int().positive('شناسه چک نامعتبر است')).max(2000).optional().default([]),
    batch: z.string().optional().default(''),
    // v12: the statement line of each row, so the same line is known again in a later file
    lines: z.array(z.object({
      kind: z.enum(['treasury', 'cheque'], { message: 'نوع ردیف تطبیق نامعتبر است' }),
      id: z.coerce.number().int().positive('شناسه ردیف تطبیق نامعتبر است'),
      line: z.string().min(1).max(200, 'مشخصات ردیف صورت‌حساب بیش از اندازه بلند است'),
    })).max(4000).optional().default([]),
    reconciled: z.boolean({ message: 'وضعیت آشتی‌سنجی باید بولی باشد' }),
  }).refine(b => b.txIds.length + b.chequeIds.length > 0, { message: 'حداقل یک تراکنش یا چک باید انتخاب شود', path: ['txIds'] })
});
