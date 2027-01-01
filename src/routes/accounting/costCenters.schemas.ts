import { z } from 'zod';
import { BUDGET_MONTHS } from '../../lib/accounting/budget.js';
import { COST_CENTER_NAME_MAX } from '../../lib/accounting/costCenters.js';
import { MAX_PAGE_NUMBER } from '../../lib/pagination.js';
import { budgetYear } from './budget.schemas.js';

/** v12: the Zod schemas of the cost centres (`costCenters.routes.ts`) */

const pgId = z.number().int().positive().max(2147483647);
const draftsFlag = z.enum(['true', 'false']).optional();
const name = z.string().trim().min(1, 'نام مرکز هزینه را بنویسید').max(COST_CENTER_NAME_MAX, 'نام مرکز هزینه بیش از اندازه بلند است');

export const costCenterCreateSchema = z.object({ body: z.object({ name }).strict() });

export const costCenterUpdateSchema = z.object({
  params: z.object({ id: z.string().regex(/^\d{1,9}$/, 'شناسه مرکز هزینه باید عددی باشد') }),
  body: z.object({ name, isActive: z.boolean(), version: z.number().int().positive() }).strict(),
});

export const costCenterReportSchema = z.object({
  params: z.object({ year: budgetYear }),
  query: z.object({ includeDrafts: draftsFlag }).strict(),
});

const queryId = z.coerce.number().int().positive().max(2147483647);

export const costCenterRowsSchema = z.object({
  query: z.object({
    year: budgetYear,
    month: z.coerce.number().int().min(1).max(BUDGET_MONTHS).optional(),
    /** left out = the rows without a centre */
    centerId: queryId.optional(),
    accountId: queryId.optional(),
    includeDrafts: draftsFlag,
    page: z.coerce.number().int().positive().max(MAX_PAGE_NUMBER).optional(),
  }).strict(),
});

export const costCenterAssignSchema = z.object({
  body: z.object({
    rowIds: z.array(pgId).min(1, 'دست‌کم یک ردیف را انتخاب کنید').max(500),
    from: pgId.nullable(),
    to: pgId.nullable(),
  }).strict(),
});

export const importedCostCentersSchema = z.object({
  body: z.object({
    choices: z.array(z.object({ text: z.string().min(1).max(500), centerId: pgId }).strict()).min(1, 'برای دست‌کم یک نام مرکز انتخاب کنید').max(500),
  }).strict(),
});
