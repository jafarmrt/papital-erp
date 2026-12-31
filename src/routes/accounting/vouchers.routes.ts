/**
 * مسیرهای اسناد حسابداری: فهرست، صدور، ویرایش، حذف، برگشت، اصلاح، قطعی‌سازی و تغییر وضعیت (VoucherService، AGENTS.md §11).
 * authenticateToken در src/routes/accounting.routes.ts پیش از این روتر اعمال می‌شود.
 */
import { Router } from 'express';
import { authorizePermission, can } from '../../middleware/authorize.js';
import { CONTROL_ADJUSTMENT_PERMISSION } from '../../lib/accounting/controlAccounts.js';
import { RECORD_READ_PERMISSIONS } from '../../lib/recordReadPermissions.js';
import { AccountingService } from '../../services/accounting.service.js';
import { AccountMappingService } from '../../services/accounting/accountMapping.service.js';
import { logActivity, extractClientIp } from '../../lib/auditLogger.js';
import { validate, paramsIdSchema } from '../../middleware/validate.js';
import { idempotency } from '../../middleware/idempotency.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { previewDraftNumbering, runDraftNumbering } from '../../services/accounting/draftNumbering.service.js';
import { previewVoucherApproval } from '../../services/accounting/voucherApprovalPreview.js';
import { voucherAuditChanges, voucherAuditSnapshot } from '../../services/accounting/accountingAudit.js';
import { batchApproveMessage, batchFinalizeMessage } from '../../lib/accounting/voucherBatch.js';
import {
  type ValidatedQuery,
  vouchersQuerySchema,
  createVoucherSchema,
  updateVoucherSchema,
  reverseVoucherSchema,
  correctVoucherSchema,
  batchFinalizeVouchersSchema,
  batchApproveVouchersSchema,
  voucherApprovalPreviewSchema,
  draftNumberingSchema,
  setVoucherStatusSchema,
} from './accounting.schemas.js';

const router = Router();

// ==========================================
// 3. JOURNAL VOUCHERS (اسناد حسابداری)
// ==========================================

router.get('/accounting/vouchers', authorizePermission(...RECORD_READ_PERMISSIONS.journal_voucher), validate(vouchersQuerySchema), asyncHandler(async (req, res) => {
  const { page, limit, search, status, voucherType, startDate, endDate, currency } = (req.query as ValidatedQuery<typeof vouchersQuerySchema>) || {};
  const result = await AccountingService.getJournalVouchers({
    page: page ? Number(page) : undefined,
    limit: limit ? Number(limit) : undefined,
    search: search as string,
    status: status as string,
    voucherType: voucherType as string,
    startDate: startDate as string,
    endDate: endDate as string,
    currency,
  });
  res.json(result);
}));

// v12: what approving every draft of the list would do; it changes nothing
router.get('/accounting/vouchers/approval-preview', authorizePermission('accounting.vouchers_approve'), validate(voucherApprovalPreviewSchema), asyncHandler(async (req, res) => {
  res.json(await previewVoucherApproval((req.query as ValidatedQuery<typeof voucherApprovalPreviewSchema>) ?? {}, req.user?.id));
}));

// v12: the draft vouchers share out their own numbers by date; the preview changes nothing
router.get('/accounting/vouchers/draft-numbering', authorizePermission('accounting.vouchers_approve'), asyncHandler(async (_req, res) => {
  res.json(await previewDraftNumbering());
}));

router.post('/accounting/vouchers/draft-numbering', authorizePermission('accounting.vouchers_approve'), idempotency({ scope: 'accounting' }), validate(draftNumberingSchema), asyncHandler(async (req, res) => {
  res.json(await runDraftNumbering(req.body.fingerprint, {
    userId: req.user?.id, username: req.user?.username || 'system', userFullName: req.user?.fullName || '', ipAddress: extractClientIp(req),
  }));
}));

router.get('/accounting/vouchers/:id', authorizePermission(...RECORD_READ_PERMISSIONS.journal_voucher), validate(paramsIdSchema), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const voucher = await AccountingService.getJournalVoucherById(id);
  if (!voucher) throw new NotFoundError('سند حسابداری یافت نشد');
  res.json(voucher);
}));

// v11 phase 6.1b (M3): the control accounts, so the voucher forms say which rows need the permission and a reason
router.get('/accounting/control-accounts', authorizePermission('accounting.vouchers'), asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await AccountMappingService.listControlAccounts() });
}));

router.post('/accounting/vouchers', authorizePermission('accounting.vouchers'), idempotency({ scope: 'accounting_voucher' }), validate(createVoucherSchema), asyncHandler(async (req, res) => {
  const { controlReason, ...fields } = req.body;
  const voucher = await AccountingService.createJournalVoucher({
    ...fields,
    userId: req.user?.id,
    username: req.user?.fullName || req.user?.username,
    manualEntry: true, // v9.0.190 (TD-551، ت۷): ارز و نرخ هر ردیف و تراز ریالی سند دستی
    // v11 phase 6.1b (M3): a row on a control account needs the permission and the reason
    controlAdjustment: { mayAdjust: await can(req.user, CONTROL_ADJUSTMENT_PERMISSION), reason: controlReason },
  });
  await logActivity({
    userId: req.user?.id,
    username: req.user?.username || 'system',
    userFullName: req.user?.fullName || '',
    action: 'CREATE',
    entity: 'journal_voucher',
    entityId: String(voucher.id),
    description: `صدور سند حسابداری شماره ${voucher.voucherNumber} (مبلغ: ${voucher.totalDebit.toLocaleString('fa-IR')})`,
    details: { voucherNumber: voucher.voucherNumber, totalDebit: voucher.totalDebit },
    ipAddress: req.ip || '',
  });
  res.status(201).json(voucher);
}));

router.put('/accounting/vouchers/:id', authorizePermission('accounting.vouchers'), idempotency({ scope: 'accounting_voucher' }), validate(updateVoucherSchema), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { version, controlReason, ...changes } = req.body;
  // v9.0.295 (TD-555، B03-13): پیش از ویرایش خوانده می‌شود؛ ویرایش با نسخه خوانده‌شده فقط همین حالت را تغییر می‌دهد (نسخه دیگر ۴۰۹)
  const before = await AccountingService.getJournalVoucherById(id);
  const voucher = await AccountingService.updateJournalVoucher(id, {
    ...changes, manualEntry: true, expectedVersion: version, userId: req.user?.id, // v9.0.190 (TD-551)
    controlAdjustment: { mayAdjust: await can(req.user, CONTROL_ADJUSTMENT_PERMISSION), reason: controlReason }, // v11 phase 6.1b (M3)
  });
  await logActivity({
    userId: req.user?.id,
    username: req.user?.username || 'system',
    userFullName: req.user?.fullName || '',
    action: 'UPDATE',
    entity: 'journal_voucher',
    entityId: String(id),
    description: `ویرایش سند حسابداری شماره ${voucher.voucherNumber}`,
    details: voucherAuditChanges(before, voucher),
    ipAddress: req.ip || '',
  });
  res.json(voucher);
}));

router.delete('/accounting/vouchers/:id', authorizePermission('accounting.vouchers'), idempotency({ scope: 'accounting' }), validate(paramsIdSchema), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const before = await AccountingService.getJournalVoucherById(id); // v9.0.295 (TD-555): ممیزی حذف کل سند را دارد
  const result = await AccountingService.deleteJournalVoucher(id, {
    mayAdjustControl: await can(req.user, CONTROL_ADJUSTMENT_PERMISSION),
    mayApprove: await can(req.user, 'accounting.vouchers_approve'), // v12 (full review fixes, package 2)
  });
  await logActivity({
    userId: req.user?.id,
    username: req.user?.username || 'system',
    userFullName: req.user?.fullName || '',
    action: 'DELETE',
    entity: 'journal_voucher',
    entityId: String(id),
    description: `حذف سند حسابداری شماره ${before.voucherNumber}`,
    details: { before: voucherAuditSnapshot(before) },
    ipAddress: req.ip || '',
  });
  res.json(result);
}));

router.post('/accounting/vouchers/:id/reverse', authorizePermission('accounting.vouchers'), idempotency({ scope: 'accounting_voucher' }), validate(reverseVoucherSchema), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { date, reason } = req.body;
  const reversalVoucher = await AccountingService.reverseVoucher({
    voucherId: id,
    date,
    reason,
    userId: req.user?.id,
    username: req.user?.fullName || req.user?.username,
    manualEntry: true, // v9.0.294 (TD-552، ت۸): سند منشأدار فقط با ابطال منشأ برمی‌گردد
    mayAdjustControl: await can(req.user, CONTROL_ADJUSTMENT_PERMISSION), // v11 phase 6.1b (M3)
    mayApprove: await can(req.user, 'accounting.vouchers_approve'), // v12: بی این مجوز، سند برگشت پیش‌نویس می‌ماند
  });
  const isDraft = reversalVoucher.status === 'draft';

  await logActivity({
    userId: req.user?.id,
    username: req.user?.username || 'system',
    userFullName: req.user?.fullName || '',
    action: 'CREATE',
    entity: 'journal_voucher',
    entityId: String(reversalVoucher.id),
    description: `صدور سند معکوس${isDraft ? ' پیش‌نویس' : ''} شماره #${reversalVoucher.voucherNumber} برای سند شماره #${id}${reason ? ` (علت: ${reason})` : ''}`,
    details: { originalVoucherId: id, reversalVoucherId: reversalVoucher.id, reason },
    ipAddress: req.ip || '',
  });

  res.status(201).json({
    message: isDraft
      ? `سند برگشتی شماره #${reversalVoucher.voucherNumber} پیش‌نویس ثبت شد؛ پس از تأیید کاربر دیگر در دفاتر می‌آید و تا آن زمان سند اصلی سر جایش است.`
      : `سند معکوس شماره #${reversalVoucher.voucherNumber} با موفقیت صادر گردید.`,
    voucher: reversalVoucher
  });
}));

router.post('/accounting/vouchers/:id/correct', authorizePermission('accounting.vouchers'), idempotency({ scope: 'accounting_voucher' }), validate(correctVoucherSchema), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { date, reason, newItems, newDescription } = req.body;
  const result = await AccountingService.correctVoucher({
    voucherId: id,
    date,
    reason,
    newItems,
    newDescription,
    userId: req.user?.id,
    username: req.user?.fullName || req.user?.username,
    mayAdjustControl: await can(req.user, CONTROL_ADJUSTMENT_PERMISSION), // v11 phase 6.1b (M3)
  });

  await logActivity({
    userId: req.user?.id,
    username: req.user?.username || 'system',
    userFullName: req.user?.fullName || '',
    action: 'UPDATE',
    entity: 'journal_voucher',
    entityId: String(id),
    description: `اصلاح سند شماره #${id} با صدور سند عکس #${result.reversalVoucher.voucherNumber} و سند جدید #${result.correctedVoucher.voucherNumber} (علت: ${reason})`,
    details: {
      originalVoucherId: id,
      reversalVoucherId: result.reversalVoucher.id,
      correctedVoucherId: result.correctedVoucher.id,
      reason
    },
    ipAddress: req.ip || '',
  });

  res.status(201).json(result);
}));

// repostVoucherSchema + POST /accounting/vouchers/:id/repost — حذف شدند (v4.0.29):
// هیچ فراخوانی frontend ندارند. OBS-R1-49: the dead service method `repostVoucher` was removed as well; a posted voucher is
// corrected with `correctVoucher` or reversed with `reverseVoucher`.

// Finalize Voucher Route (قطعی‌سازی و تبدیل به دائم)
router.post('/accounting/vouchers/:id/finalize', authorizePermission('accounting.vouchers_approve'), idempotency({ scope: 'accounting_voucher' }), validate(paramsIdSchema), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const finalized = await AccountingService.finalizeJournalVoucher(
    id,
    req.user?.id,
    req.user?.fullName || req.user?.username
  );

  await logActivity({
    userId: req.user?.id,
    username: req.user?.username || 'system',
    userFullName: req.user?.fullName || '',
    action: 'UPDATE',
    entity: 'journal_voucher',
    entityId: String(id),
    description: `قطعی‌سازی و تبدیل سند شماره #${finalized.voucherNumber} به سند دائم`,
    details: { id, status: 'permanent' },
    ipAddress: req.ip || '',
  });

  res.json({ message: `سند شماره #${finalized.voucherNumber} با موفقیت قطعی و دائم شد.`, voucher: finalized });
}));

router.post('/accounting/vouchers/batch-finalize', authorizePermission('accounting.vouchers_approve'), idempotency({ scope: 'accounting' }), validate(batchFinalizeVouchersSchema), asyncHandler(async (req, res) => {
  const { ids } = req.body;
  const result = await AccountingService.finalizeJournalVouchers(
    ids,
    req.user?.id,
    req.user?.fullName || req.user?.username
  );

  await logActivity({
    userId: req.user?.id,
    username: req.user?.username || 'system',
    userFullName: req.user?.fullName || '',
    action: 'UPDATE',
    entity: 'journal_voucher',
    entityId: ids.join(','),
    description: `قطعی‌سازی گروهی ${result.finalizedCount} سند حسابداری`,
    // v9.0.296 (TD-556): شناسه‌های قطعی‌شده و ردشده‌ها جدا؛ پیش‌تر همه شناسه‌های فرستاده‌شده «قطعی‌شده» ثبت می‌شد
    details: { requestedIds: ids, finalizedIds: result.ids, refused: result.refused },
    ipAddress: req.ip || '',
  });

  res.json({ message: batchFinalizeMessage(result), ...result });
}));

router.post('/accounting/vouchers/batch-approve', authorizePermission('accounting.vouchers_approve'), idempotency({ scope: 'accounting' }), validate(batchApproveVouchersSchema), asyncHandler(async (req, res) => {
  const { ids, versions } = req.body as { ids: number[]; versions?: number[] };
  const result = await AccountingService.approveJournalVouchers(
    ids,
    req.user?.id,
    req.user?.fullName || req.user?.username,
    versions && new Map(ids.map((id, i) => [id, versions[i]])),
  );

  await logActivity({
    userId: req.user?.id,
    username: req.user?.username || 'system',
    userFullName: req.user?.fullName || '',
    action: 'UPDATE',
    entity: 'journal_voucher',
    entityId: ids.join(','),
    description: `تایید حسابداری گروهی ${result.approvedCount} سند پیش‌نویس`,
    // v10.0.21 (TD-965): سندهایی که ثبت‌کننده‌شان تأیید نمی‌کند جدا و با دلیل
    details: { ids, count: result.approvedCount, refused: result.refused },
    ipAddress: extractClientIp(req),
  });

  res.json({ message: batchApproveMessage(result), ...result });
}));

router.put('/accounting/vouchers/:id/status', authorizePermission('accounting.vouchers_approve'), idempotency({ scope: 'accounting' }), validate(setVoucherStatusSchema), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { status, reason } = req.body;

  const existing = await AccountingService.getJournalVoucherById(id);
  if (!existing) throw new NotFoundError('سند حسابداری یافت نشد');

  const updated = await AccountingService.setVoucherStatus(id, status, req.user?.id);

  const statusLabels: Record<string, string> = {
    draft: 'پیش‌نویس (یادداشت اولیه)',
    approved: 'تایید شده (حسابرسی‌شده)',
    permanent: 'دائم و قطعی (قفل دفاتر)'
  };

  const prevText = statusLabels[existing.status] || existing.status;
  const newText = statusLabels[status] || status;
  const reasonText = reason?.trim() ? ` (علت: ${reason.trim()})` : '';

  await logActivity({
    userId: req.user?.id,
    username: req.user?.username || 'system',
    userFullName: req.user?.fullName || '',
    action: 'UPDATE',
    entity: 'journal_voucher',
    entityId: String(id),
    description: `تغییر وضعیت سند حسابداری شماره #${updated.voucherNumber} از «${prevText}» به «${newText}»${reasonText}`,
    details: { id, previousStatus: existing.status, newStatus: status, reason },
    ipAddress: req.ip || '',
  });

  res.json(updated);
}));

// Auto-voucher manual triggers (POST /accounting/vouchers/auto/invoice/:id و
// POST /accounting/vouchers/auto/payroll/:id) — حذف شدند (v4.0.29): هیچ فراخوانی
// frontend ندارند؛ صدور سند خودکار درون تراکنش سرویس‌ها انجام می‌شود.

export default router;
