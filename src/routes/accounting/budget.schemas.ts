import { z } from 'zod';
import { BUDGET_MONTHS } from '../../lib/accounting/budget.js';
import { fin } from '../../lib/financialDecimal.js';
import { decimalInput } from '../../middleware/validate.js';

/** v12: the Zod schemas of the budget (`budget.routes.ts`) */

const MAX_AMOUNT = '99999999999999';
/** rows × months of a whole form, with room for a long chart of accounts */
const MAX_CELLS = 6000;

export const budgetYear = z.string().regex(/^1[34]\d{2}$/, 'سال درست نیست');

export const budgetReportSchema = z.object({
  params: z.object({ year: budgetYear }),
  query: z.object({ includeDrafts: z.enum(['true', 'false']).optional() }).strict(),
});

const amount = z.union([z.null(), decimalInput('مبلغ بودجه')]).transform(value => value ?? null)
  .refine(value => value === null || !fin(value).isNegative(), 'مبلغ بودجه منفی نمی‌شود')
  .refine(value => value === null || fin(value).lessThanOrEqual(MAX_AMOUNT), 'مبلغ بودجه بیش از اندازه بزرگ است')
  .refine(value => value === null || fin(value).round(0).equals(value), 'مبلغ بودجه به ریال است و اعشار ندارد');

const budgetCell = z.object({
  kind: z.enum(['sales', 'expense', 'purchase']),
  accountId: z.number().int().positive().nullable(),
  month: z.number().int().min(1).max(BUDGET_MONTHS),
  amount,
}).strict().refine(cell => (cell.kind === 'expense') === (cell.accountId !== null), 'ردیف هزینه حساب می‌خواهد و ردیف‌های دیگر نه');

export const budgetSaveSchema = z.object({
  params: z.object({ year: budgetYear }),
  body: z.object({
    version: z.number().int().min(0),
    cells: z.array(budgetCell).min(1, 'هیچ مبلغی عوض نشده است').max(MAX_CELLS),
  }).strict(),
});
