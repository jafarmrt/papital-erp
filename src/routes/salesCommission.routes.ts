import { Router } from 'express';
import { z } from 'zod';
import { READ_PERMISSIONS } from '../lib/recordReadPermissions.js';
import { COMMISSION_MANAGE_PERMISSION, COMMISSION_VIEW_PERMISSION } from '../lib/salesCommission/commissionReport.js';
import { COMMISSION_TERMS_MAX } from '../lib/salesCommission/commissionTerms.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticateToken } from '../middleware/auth.js';
import { authorizePermission, requirePermission } from '../middleware/authorize.js';
import { idempotency } from '../middleware/idempotency.js';
import { decimalInput, numericIdString, validate } from '../middleware/validate.js';
import { commissionOfMonth, commissionOfSeller, commissionOfUser } from '../services/salesCommission/commissionReport.service.js';
import { readCommissionTerms, saveCommissionTerms } from '../services/salesCommission/commissionTerms.service.js';
import { previewPayslipCommission } from '../services/salesCommission/payslipCommission.js';

/**
 * v12 evaluation: the page «پورسانت فروش», the percent and target of each seller, and the commission a payslip would take.
 * A seller reads only their own month (`/sales-commission/mine`).
 */
const router = Router();
router.use(authenticateToken);

const monthQuery = z.object({
  year: z.string().regex(/^1[34]\d{2}$/, 'سال جلالی چهار رقم است'),
  month: z.string().regex(/^(0?[1-9]|1[0-2])$/, 'ماه جلالی ۱ تا ۱۲ است'),
}).passthrough();
const personParams = z.object({ personnelId: numericIdString });
const monthSchema = z.object({ query: monthQuery });
const sellerSchema = z.object({ params: personParams, query: monthQuery });
const personSchema = z.object({ params: personParams });
const required = (label: string) => decimalInput(label).transform(value => value ?? '0');

const termsSchema = z.object({
  params: personParams,
  body: z.object({
    terms: z.array(z.object({
      effectiveFrom: z.string().min(1, 'تاریخ شروع هر ردیف را وارد کنید.'),
      percent: required('درصد پورسانت'), monthlyTarget: required('هدف فروش ماهانه'), targetBonus: required('پاداش رسیدن به هدف'),
    }).strict()).max(COMMISSION_TERMS_MAX, 'تعداد ردیف‌ها بیش از اندازه است.'),
    version: z.string().min(1, 'نسخهٔ این فهرست فرستاده نشده است؛ صفحه را دوباره بارگذاری کنید.').max(40),
  }).strict(),
});

const previewSchema = z.object({
  query: z.object({
    personnelId: numericIdString, payrollId: numericIdString.optional(),
    startDate: z.string().min(1, 'تاریخ شروع الزامی است'), endDate: z.string().min(1, 'تاریخ پایان الزامی است'),
  }).passthrough(),
});

const yearMonth = (query: unknown): [number, number] => {
  const { year, month } = query as z.infer<typeof monthQuery>;
  return [Number(year), Number(month)];
};

router.get('/sales-commission', requirePermission(COMMISSION_VIEW_PERMISSION), validate(monthSchema), asyncHandler(async (req, res) => {
  res.json(await commissionOfMonth(...yearMonth(req.query)));
}));

router.get('/sales-commission/mine', validate(monthSchema), asyncHandler(async (req, res) => {
  res.json(await commissionOfUser(Number(req.user?.id), ...yearMonth(req.query)));
}));

router.get('/sales-commission/sellers/:personnelId', requirePermission(COMMISSION_VIEW_PERMISSION), validate(sellerSchema), asyncHandler(async (req, res) => {
  res.json(await commissionOfSeller(Number(req.params.personnelId), ...yearMonth(req.query)));
}));

router.get('/sales-commission/sellers/:personnelId/terms', requirePermission(COMMISSION_MANAGE_PERMISSION), validate(personSchema), asyncHandler(async (req, res) => {
  res.json(await readCommissionTerms(Number(req.params.personnelId)));
}));

router.put('/sales-commission/sellers/:personnelId/terms', requirePermission(COMMISSION_MANAGE_PERMISSION), idempotency({ scope: 'piecework' }), validate(termsSchema), asyncHandler(async (req, res) => {
  const { terms, version } = req.body as z.infer<typeof termsSchema>['body'];
  res.json(await saveCommissionTerms({ personnelId: Number(req.params.personnelId), terms, version, userId: req.user?.id, req }));
}));

router.get('/piecework/commission-preview', authorizePermission(...READ_PERMISSIONS.payrolls), validate(previewSchema), asyncHandler(async (req, res) => {
  const query = req.query as unknown as z.infer<typeof previewSchema>['query'];
  res.json(await previewPayslipCommission({
    personnelId: Number(query.personnelId), startDate: query.startDate, endDate: query.endDate, payrollId: query.payrollId === undefined ? undefined : Number(query.payrollId),
  }));
}));

export default router;
