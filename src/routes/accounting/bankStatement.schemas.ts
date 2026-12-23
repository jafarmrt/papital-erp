import { z } from 'zod';
import { storageDateParam } from '../../middleware/validate.js';

/** v12 (full review fixes, package 7): the account's balance in the program at the end of the last day of a bank statement */
export const reconcileBalanceQuerySchema = z.object({
  query: z.object({
    bankAccountId: z.coerce.number().int().positive('شناسه حساب بانکی الزامی است'),
    asOf: storageDateParam.refine((day): day is string => Boolean(day), 'روز پایان صورت‌حساب الزامی است'),
  }),
});
