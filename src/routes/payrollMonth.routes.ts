import { Router } from 'express';
import { z } from 'zod';
import { fin } from '../lib/financialDecimal.js';
import { PAYROLL_MONTH_MAX_ROWS } from '../lib/payroll/payrollMonthIssue.js';
import { PIECEWORK_PAYROLL_APPROVE_PERMISSION, PIECEWORK_PAYROLL_PERMISSION } from '../lib/permissions/pieceworkPermissions.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticateToken } from '../middleware/auth.js';
import { requirePermission } from '../middleware/authorize.js';
import { idempotency } from '../middleware/idempotency.js';
import { PG_INT_MAX, decimalInput, validate } from '../middleware/validate.js';
import { approveSelectedPayrolls } from '../services/piecework/payrollApproveSelected.js';
import { issuePayrollMonth, previewPayrollMonth } from '../services/piecework/payrollMonthIssue.js';

/** v12, request 22: a month's payslips issued together, and the selected draft payslips approved together. */
const router = Router();
router.use(authenticateToken);

const id = (label: string) => z.number({ message: `${label} باید عدد باشد` }).int().positive().max(PG_INT_MAX);
const nonNegativeAmount = (label: string) =>
  decimalInput(label).refine(v => v === undefined || !fin(v).isNegative(), `${label} نمی‌تواند منفی باشد`);
const seenNet = decimalInput('خالص فیش').refine((v): v is string => v !== undefined, 'خالص فیش فرستاده نشده است؛ صفحه را دوباره بارگذاری کنید.');

const monthFields = {
  year: z.number({ message: 'سال فیش الزامی است' }).int().min(1300, 'سال فیش معتبر نیست').max(1600, 'سال فیش معتبر نیست'),
  month: z.number({ message: 'ماه فیش الزامی است' }).int().min(1, 'ماه فیش ۱ تا ۱۲ است').max(12, 'ماه فیش ۱ تا ۱۲ است'),
};
const entryFields = {
  personnelId: id('شناسه پرسنل'),
  bonuses: nonNegativeAmount('پاداش').optional(),
  deductions: nonNegativeAmount('کسورات').optional(),
  deductionsDescription: z.string().max(500, 'شرح سایر کسورات حداکثر ۵۰۰ نویسه است').optional(),
  runningAccountDeduction: nonNegativeAmount('کسر از حساب جاری همکار').optional(),
};

const previewSchema = z.object({
  body: z.object({
    ...monthFields,
    entries: z.array(z.object({ ...entryFields, advanceDeduction: nonNegativeAmount('کسر مساعده').optional() }).strict()).max(5000),
  }).strict(),
});

const issueSchema = z.object({
  body: z.object({
    ...monthFields,
    rows: z.array(z.object({
      ...entryFields,
      // the issue never fills it by itself: the amount the user saw is the amount deducted
      advanceDeduction: nonNegativeAmount('کسر مساعده').refine((v): v is string => v !== undefined, 'کسر مساعده فرستاده نشده است.'),
      expectedNetPayable: seenNet,
    }).strict()).min(1, 'دست‌کم یک همکار را برای صدور فیش تیک بزنید.').max(PAYROLL_MONTH_MAX_ROWS, 'در هر بار حداکثر ۲۰۰ فیش صادر می‌شود.'),
  }).strict(),
});

const approveSchema = z.object({
  body: z.object({
    payslips: z.array(z.object({
      id: id('شناسه فیش'),
      version: z.number({ message: 'نسخهٔ فیش فرستاده نشده است؛ صفحه را دوباره بارگذاری کنید.' }).int().min(1).max(PG_INT_MAX),
      expectedNetPayable: seenNet,
    }).strict()).min(1, 'دست‌کم یک فیش پیش‌نویس را تیک بزنید.').max(PAYROLL_MONTH_MAX_ROWS, 'در هر بار حداکثر ۲۰۰ فیش تأیید می‌شود.'),
  }).strict(),
});

// a read that carries the amounts typed so far, so a POST; it writes nothing
router.post('/piecework/payrolls/month/preview', requirePermission(PIECEWORK_PAYROLL_PERMISSION), validate(previewSchema), asyncHandler(async (req, res) => {
  res.json(await previewPayrollMonth(req.body as z.infer<typeof previewSchema>['body']));
}));

router.post('/piecework/payrolls/month', requirePermission(PIECEWORK_PAYROLL_PERMISSION), idempotency({ scope: 'payroll' }), validate(issueSchema), asyncHandler(async (req, res) => {
  const body = req.body as z.infer<typeof issueSchema>['body'];
  res.status(201).json(await issuePayrollMonth({ ...body, userId: req.user?.id, username: req.user?.username || 'سیستم', req }));
}));

router.post('/piecework/payrolls/approve-selected', requirePermission(PIECEWORK_PAYROLL_APPROVE_PERMISSION), idempotency({ scope: 'payroll' }), validate(approveSchema), asyncHandler(async (req, res) => {
  const { payslips } = req.body as z.infer<typeof approveSchema>['body'];
  res.json(await approveSelectedPayrolls({ payslips, userId: req.user?.id, username: req.user?.username || 'سیستم', req }));
}));

export default router;
