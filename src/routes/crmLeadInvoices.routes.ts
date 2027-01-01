import { Router } from 'express';
import { z } from 'zod';
import { orm } from '../db/drizzle.js';
import { authenticateToken } from '../middleware/auth.js';
import { requirePermission } from '../middleware/authorize.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { numericIdString, paramsIdSchema, validate } from '../middleware/validate.js';
import { computeAuditDiff, logActivity } from '../lib/auditLogger.js';
import { parsePagination } from '../lib/pagination.js';
import { CRM_LEAD_LINK_PERMISSION } from '../lib/permissions/documentPermissions.js';
import { recordVersionInput } from '../lib/recordVersion.js';
import { leadAuditDetails } from '../services/crm/crmLeadAudit.js';
import { linkRecordedInvoice } from '../services/crm/leadInvoiceLink.js';
import { getLinkableInvoices } from '../services/customers/customerDocuments.js';
import { permissionHolderUserIdsWith } from '../services/auth/permissionHolders.js';

/**
 * Request 24 of the 1405 data entry: the recorded final invoices of a sales file's customer that no other file has, and the
 * link of one of them, which closes the file as won. Both need the permission of every document and sales file link.
 */
const router = Router();

const listSchema = paramsIdSchema.extend({
  query: z.object({ search: z.string().max(200).optional(), page: numericIdString.optional(), limit: numericIdString.optional() }).optional(),
});
const linkSchema = paramsIdSchema.extend({
  body: z.object({
    documentId: z.number({ error: 'فاکتور را انتخاب کنید.' }).int('فاکتور را انتخاب کنید.').positive('فاکتور را انتخاب کنید.'),
    version: recordVersionInput,
  }).strict(),
});

router.get('/crm/leads/:id/linkable-invoices', authenticateToken, requirePermission(CRM_LEAD_LINK_PERMISSION), validate(listSchema), asyncHandler(async (req, res) => {
  const { page, limit } = parsePagination(req.query as Record<string, unknown>, { page: 1, limit: 10 });
  res.json(await getLinkableInvoices(Number(req.params.id), { search: req.query.search as string | undefined, page, limit }));
}));

router.post('/crm/leads/:id/link-invoice', authenticateToken, requirePermission(CRM_LEAD_LINK_PERMISSION), validate(linkSchema), asyncHandler(async (req, res) => {
  const name = req.user?.full_name || req.user?.username || 'فروشنده';
  const linked = await orm.transaction(async (tx) => {
    const { before, after, invoice } = await linkRecordedInvoice(tx, Number(req.params.id), req.body, { id: req.user?.id, name }, permissionHolderUserIdsWith);
    await logActivity({
      req,
      tx,
      userFullName: name,
      action: 'UPDATE',
      entity: 'فرصت فروش CRM',
      entityId: String(after.id),
      description: `وصل کردن فاکتور ثبت‌شده شماره "${invoice.refNumber}" به پرونده فروش "${after.title}"`,
      details: { operation: 'link_invoice', documentId: invoice.id, refNumber: invoice.refNumber, ...leadAuditDetails(before, after) },
    });
    // the invoice changed too (its link and version), so its own history shows it
    const { seller } = invoice;
    const link = {
      before: { crmLeadId: invoice.crmLeadId, sellerPersonnelId: seller.before, version: invoice.version },
      after: { crmLeadId: after.id, sellerPersonnelId: seller.after, version: invoice.version + 1 },
    };
    await logActivity({
      req,
      tx,
      userFullName: name,
      action: 'UPDATE',
      entity: 'فاکتور فروش',
      entityId: String(invoice.id),
      description: `وصل شدن فاکتور شماره "${invoice.refNumber}" به پرونده فروش "${after.title}"`,
      details: { operation: 'link_invoice', leadId: after.id, ...link, changes: computeAuditDiff(link.before, link.after, ['version']).diff },
    });
    return { leadId: after.id, documentId: invoice.id, refNumber: invoice.refNumber, version: after.version };
  });
  res.json({ success: true, ...linked });
}));

export default router;
