import { Router } from 'express';
import { sql, and, eq } from 'drizzle-orm';
import { orm } from '../db/drizzle.js';
import { systemNowUtcIso } from '../lib/businessClock.js';
import { customers } from '../db/schema.js';
import { authenticateToken } from '../middleware/auth.js';
import { authorizePermission } from '../middleware/authorize.js';
import { logActivity, computeAuditDiff } from '../lib/auditLogger.js';
import { z } from 'zod';
import { validate, paramsIdSchema, numericIdString, pickListIdsString, storageDateParam } from '../middleware/validate.js';
import { accountCardPageQuery } from './accounting/reports.schemas.js';
import type { ValidatedQuery } from './accounting/accounting.schemas.js';
import { customerBulkImportSchema } from './importRows.schemas.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { NotFoundError } from '../errors/customErrors.js';
import { parsePagination, parsePickListLimit } from '../lib/pagination.js';
import { CustomerService } from '../services/customer.service.js';
import { importCustomerRows } from '../services/customers/customerImport.js';
import { getCustomerAccountCard } from '../services/customers/customerAccountCard.js';
import { getCustomerSalesDocuments } from '../services/customers/customerDocuments.js';
import { READ_PERMISSIONS } from '../lib/recordReadPermissions.js';
import { partyRowsForUser } from '../services/customers/partyBankInfoAccess.js';
import { customerListConditions, listCustomerPicks } from '../services/customers/customerPickList.js';
import { customerTagNames, setCustomerTags, tagsByCustomer } from '../services/customers/customerTags.service.js';
import { CUSTOMER_DISCOUNT_PERCENT_LABEL, DISCOUNT_PERCENT_ERROR, readDiscountPercent } from '../lib/transactions/discountPercent.js';
import { PAYMENT_DAYS_ERROR, PAYMENT_DAYS_LABEL, PAYMENT_DAYS_MAX } from '../lib/customers/paymentDays.js';
import { customerGroupName, liveCustomerGroups } from '../services/customers/customerGroups.service.js';
import { CUSTOMER_GROUP_LABEL, readCustomerGroupFilter } from '../lib/customers/customerGroups.js';
import { CUSTOMER_TAGS_PER_PARTY_MAX } from '../lib/customers/customerTags.js';

const router = Router();
router.use(authenticateToken);

/**
 * TST-004 XSS Defense-in-Depth: strips active script payloads from free-text
 * customer fields before persistence. React escapes on render, but stored
 * payloads must never round-trip raw (API consumers / exports may not escape).
 */
function sanitizeCustomerText(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<\/?(script|iframe|object|embed|link)[^>]*>/gi, '')
    .replace(/javascript:/gi, '');
}

interface ContactPerson {
  id?: string;
  name?: string;
  role?: string;
  phone?: string;
  email?: string;
  isPrimary?: boolean;
}

function sanitizeCustomerPayload<T extends Record<string, unknown>>(body: T): T {
  const fields = ['name', 'contactName', 'address', 'notes', 'city', 'province', 'country', 'phone', 'website', 'email', 'instagram'];
  const sanitized: Record<string, unknown> = { ...body };
  for (const f of fields) {
    if (typeof sanitized[f] === 'string') sanitized[f] = sanitizeCustomerText(sanitized[f]);
  }
  if (Array.isArray(sanitized.contacts)) {
    sanitized.contacts = (sanitized.contacts as ContactPerson[]).map((c) => ({
      ...c,
      name: sanitizeCustomerText(c?.name) as string | undefined,
      role: sanitizeCustomerText(c?.role) as string | undefined,
    }));
  }
  return sanitized as T;
}

const contactPersonSchema = z.object({
  id: z.string().optional(),
  name: z.string().max(100).optional().default(''),
  role: z.string().max(100).optional().default(''),
  phone: z.string().max(200).optional().default(''),
  email: z.string().max(200).optional(),
  isPrimary: z.boolean().optional().default(false),
});

/** v10.1.15 (N-02 بخش ۱): راه‌های ارتباط؛ قالب را سرویس با قاعده مشترک می‌سنجد (۴۲۲) */
const contactChannelFields = {
  website: z.string().max(500).optional(),
  email: z.string().max(500).optional(),
  instagram: z.string().max(500).optional(),
  // v10.1.23 (N-02 بخش ۳): برچسب‌های طرف حساب؛ نفرستاده یعنی بی تغییر، [] یعنی بی برچسب
  tagIds: z.array(z.coerce.number().int('شناسه برچسب باید عدد صحیح باشد').positive('شناسه برچسب باید مثبت باشد'))
    .max(CUSTOMER_TAGS_PER_PARTY_MAX, 'یک طرف حساب حداکثر ۲۰ برچسب دارد').optional(),
};

const customersListTagParam = (raw: unknown): number | undefined => {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : undefined;
};

const bankInfoSchema = z.object({
  bankName: z.string().max(100).optional().default(''),
  accountNumber: z.string().max(100).optional().default(''),
  shaba: z.string().max(100).optional().default(''),
  cardNumber: z.string().max(100).optional().default(''),
}).optional().default({ bankName: '', accountNumber: '', shaba: '', cardNumber: '' });

/** v12: after how many days its sales invoices are to be paid; null for none, not sent for no change */
const paymentDaysInput = z.number(PAYMENT_DAYS_ERROR).int(PAYMENT_DAYS_ERROR).min(0, PAYMENT_DAYS_ERROR).max(PAYMENT_DAYS_MAX, PAYMENT_DAYS_ERROR).nullable().optional();

/** v12: the percent discount the invoice form proposes for it; null for none, not sent for no change */
const discountPercentInput = z.number(DISCOUNT_PERCENT_ERROR).refine(percent => readDiscountPercent(percent) !== 'invalid', DISCOUNT_PERCENT_ERROR).nullable().optional();

/** v12: the one group of the customer for the reports; null for none, not sent for no change */
const groupIdInput = z.number('گروه مشتری معتبر نیست').int('گروه مشتری معتبر نیست').positive('گروه مشتری معتبر نیست').max(2147483647, 'گروه مشتری معتبر نیست').nullable().optional();

/** What the audit keeps of a party: its columns, with the names of its tags and of its group */
const auditedParty = ({ groupId: _groupId, ...party }: typeof customers.$inferSelect, tags: string[], customerGroup: string) => ({ ...party, tags, customerGroup });

const customerSchema = z.object({
  name: z.string().min(1, 'نام طرف حساب الزامی است').max(150),
  contactName: z.string().max(100).optional().default(''),
  country: z.string().max(100).optional().default('ایران'),
  province: z.string().max(100).optional().default(''),
  city: z.string().max(100).optional().default(''),
  phone: z.string().max(500).optional().default(''),
  address: z.string().max(500).optional().default(''),
  notes: z.string().max(1000).optional().default(''),
  partyType: z.enum(['customer', 'supplier', 'both']).optional().default('customer'),
  party_type: z.enum(['customer', 'supplier', 'both']).optional(),
  supplierCategory: z.string().max(200).optional().default(''),
  supplier_category: z.string().max(200).optional(),
  bankInfo: bankInfoSchema,
  bank_info: bankInfoSchema,
  contacts: z.array(contactPersonSchema).optional().default([]),
  // v12 colleague sales: the colleague or partner this party stands for, and the running account its invoices go to
  personnelId: z.coerce.number().int().positive('همکار معتبر نیست').max(2147483647).nullable().optional(),
  runningAccount: z.enum(['', 'colleague', 'partner']).nullable().optional(),
  paymentDays: paymentDaysInput,
  discountPercent: discountPercentInput,
  groupId: groupIdInput,
  ...contactChannelFields,
});

const createCustomerValidation = z.object({
  body: customerSchema
});

/** نسخه رکوردی که فرم ویرایش از آن ساخته شده است (عدد صحیح مثبت؛ رشته عددی هم پذیرفته است) */
const recordVersion = z.coerce.number().int('نسخه رکورد باید عدد صحیح باشد').positive('نسخه رکورد باید مثبت باشد');

/**
 * v10.0.33 (TD-975): بدنه ویرایش پیش‌فرض ندارد؛ فیلدی که فرستاده نشود `undefined` می‌ماند و سرویس مقدار کنونی را نگه
 * می‌دارد. پیش‌تر همان طرح ساخت با `.default('')` به کار می‌رفت، پس ویرایشی که فقط تلفن را می‌فرستاد نشانی، یادداشت،
 * نوع طرف حساب، اطلاعات بانکی و افراد رابط را خالی یا «مشتری» می‌کرد.
 */
const contactPersonPatchSchema = z.object({
  id: z.string().optional(),
  name: z.string().max(100).optional().default(''),
  role: z.string().max(100).optional().default(''),
  phone: z.string().max(200).optional().default(''),
  email: z.string().max(200).optional(),
  isPrimary: z.boolean().optional().default(false),
});
const bankInfoPatchSchema = z.object({
  bankName: z.string().max(100).optional(),
  accountNumber: z.string().max(100).optional(),
  shaba: z.string().max(100).optional(),
  cardNumber: z.string().max(100).optional(),
}).optional();
const customerPatchSchema = z.object({
  name: z.string().min(1, 'نام طرف حساب الزامی است').max(150).optional(),
  contactName: z.string().max(100).optional(),
  country: z.string().max(100).optional(),
  province: z.string().max(100).optional(),
  city: z.string().max(100).optional(),
  phone: z.string().max(500).optional(),
  address: z.string().max(500).optional(),
  notes: z.string().max(1000).optional(),
  partyType: z.enum(['customer', 'supplier', 'both']).optional(),
  party_type: z.enum(['customer', 'supplier', 'both']).optional(),
  supplierCategory: z.string().max(200).optional(),
  supplier_category: z.string().max(200).optional(),
  bankInfo: bankInfoPatchSchema,
  bank_info: bankInfoPatchSchema,
  contacts: z.array(contactPersonPatchSchema).optional(),
  // v12 colleague sales: the colleague or partner this party stands for, and the running account its invoices go to
  personnelId: z.coerce.number().int().positive('همکار معتبر نیست').max(2147483647).nullable().optional(),
  runningAccount: z.enum(['', 'colleague', 'partner']).nullable().optional(),
  paymentDays: paymentDaysInput,
  discountPercent: discountPercentInput,
  groupId: groupIdInput,
  ...contactChannelFields,
});

/**
 * v8.0.122 (TD-403): ویرایش طرف حساب نسخه رکوردی را که فرم از آن ساخته شده می‌فرستد و قفل خوش‌بینانه همیشه اجرا می‌شود.
 * پیش‌تر طرح Zod فیلد version را نداشت و حذفش می‌کرد، پس ویرایش دو کاربر هم‌زمان بی‌خطا روی هم نوشته می‌شد.
 */
const updateCustomerValidation = z.object({
  body: customerPatchSchema.extend({
    version: recordVersion.optional(),
    expectedVersion: recordVersion.optional(),
  }).refine(b => b.version !== undefined || b.expectedVersion !== undefined, {
    message: 'نسخه رکورد طرف حساب ارسال نشده است؛ صفحه را بازخوانی کنید و دوباره ویرایش کنید.',
    path: ['version'],
  }),
  params: z.object({
    id: numericIdString
  })
});

router.get('/customers', authorizePermission(...READ_PERMISSIONS.customers), asyncHandler(async (req, res) => {
  // V9-1.3: صفحه‌بندی NaN-safe با سقف
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, { page: 1, limit: 50 });
  const search = req.query.search as string;
  const partyTypeFilter = (req.query.partyType || req.query.type) as string;
  const isExport = req.query.export === 'true';

  const conditions = customerListConditions(search, partyTypeFilter, customersListTagParam(req.query.tagId), readCustomerGroupFilter(req.query.groupId));

  let query = orm.select().from(customers).where(conditions);
  query = query.orderBy(customers.name) as any;
  
  if (!isExport && limit > 0) {
    query = query.limit(limit).offset(offset) as any;
  }

  // v9.0.21 (TD-433، ت۶): اطلاعات بانکی فقط برای customers.view / customers.manage / accounting.*
  const rows = await partyRowsForUser(req.user, await query);
  // v10.1.23 (N-02 بخش ۳): برچسب‌های زنده هر سطر
  const tags = await tagsByCustomer(rows.map((r) => r.id), orm);
  const groupNames = new Map((await liveCustomerGroups(orm)).map(g => [g.id, g.name]));
  const allCustomers = rows.map((r) => ({ ...r, tags: tags.get(r.id) ?? [], groupName: groupNames.get(r.groupId ?? 0) ?? null }));

  if (isExport) {
    return res.json(allCustomers);
  }

  let countQuery = orm.select({ count: sql`count(*)`.mapWith(Number) }).from(customers).where(conditions);
  
  const totalCountResult = await countQuery;
  const total = totalCountResult[0].count;

  res.json({
    data: allCustomers,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit)
  });
}));

const customerPickListValidation = z.object({
  query: z.object({
    search: z.string().max(200).optional(),
    partyType: z.enum(['all', 'customer', 'supplier', 'both']).optional(),
    limit: z.union([z.string(), z.number()]).optional(),
    // v11 phase 6.1ch (C13): the rows of chosen or stored parties a form's cut list lacks
    ids: pickListIdsString.optional(),
  }).optional(),
});

// v9.0.137 (TD-887، تصمیم ت۱۰ الف): فهرست انتخاب طرف حساب‌ها برای فرم‌های بخش‌های دیگر؛ فهرست کامل بالا فقط با customers.view
router.get('/customers/options', authorizePermission(...READ_PERMISSIONS.customerOptions), validate(customerPickListValidation), asyncHandler(async (req, res) => {
  const { search, partyType, limit, ids } = req.query as { search?: string; partyType?: string; limit?: string; ids?: number[] };
  res.json({ success: true, data: await listCustomerPicks(req.user, { search, partyType, limit: parsePickListLimit(limit), ids }) });
}));

// GET /api/customers/export-excel - Structured Excel export rows
router.get('/customers/export-excel', authorizePermission(...READ_PERMISSIONS.customersExport), asyncHandler(async (req, res) => {
  const partyTypeFilter = (req.query.partyType || req.query.type) as string;
  // v11 phase 6.1ch (C13, review): the list's own kind rule, so a party without a kind is exported with the customers
  const list = await orm.select().from(customers).where(customerListConditions(undefined, partyTypeFilter)).orderBy(customers.id);

  const groupNames = new Map((await liveCustomerGroups(orm)).map(g => [g.id, g.name]));
  const exportRows = list.map(c => {
    const pType = c.partyType === 'supplier' ? 'تامین‌کننده' : (c.partyType === 'both' ? 'هر دو' : 'مشتری');
    const bank = (c.bankInfo as any) || {};
    return {
      'شناسه': c.id,
      // v8.0.122 (TD-403): درون‌ریزی دوباره همین فایل فقط رکوردی را به‌روز می‌کند که از این نسخه تغییر نکرده باشد
      'نسخه': c.version,
      'نام طرف حساب': c.name || '',
      'شخص رابط': c.contactName || '',
      'شماره تماس': c.phone || '',
      'نوع طرف حساب': pType,
      'دسته تامین': c.supplierCategory || '',
      [CUSTOMER_GROUP_LABEL]: groupNames.get(c.groupId ?? 0) ?? '',
      [PAYMENT_DAYS_LABEL]: c.paymentDays ?? '',
      [CUSTOMER_DISCOUNT_PERCENT_LABEL]: c.discountPercent ?? '',
      'کشور': c.country || 'ایران',
      'استان': c.province || '',
      'شهر': c.city || '',
      'آدرس کامل': c.address || '',
      'نام بانک': bank.bankName || '',
      'شماره حساب': bank.accountNumber || '',
      'شماره کارت': bank.cardNumber || '',
      'شماره شبا': bank.shaba || '',
      'وب‌سایت': c.website || '',
      'ایمیل': c.email || '',
      'اینستاگرام': c.instagram || '',
      'یادداشت': c.notes || ''
    };
  });

  res.json({ rows: exportRows, total: exportRows.length });
}));

const customerAccountCardValidation = z.object({
  params: z.object({ id: numericIdString }),
  query: z.object({
    startDate: storageDateParam,
    endDate: storageDateParam,
    currency: z.string().max(10).optional(),
    ...accountCardPageQuery,
  }).optional(),
});

// v9.0.4 (TD-416): کارت حساب و مانده طرف حساب با شناسه او (صفحه طرف حساب‌ها و پرونده مشتری)
router.get('/customers/:id/account-card', authorizePermission(...READ_PERMISSIONS.partyAccountCard), validate(customerAccountCardValidation), asyncHandler(async (req, res) => {
  const { startDate, endDate, currency, page, limit, export: exportAll } = (req.query as ValidatedQuery<typeof customerAccountCardValidation>) || {};
  const data = await getCustomerAccountCard(Number(req.params.id), { startDate, endDate, currency, page, limit, exportAll: exportAll === 'true' });
  // v11 phase 6.1ch (M13): one page of the card, sent once
  res.json(data);
}));

const customerDocumentsValidation = z.object({
  params: z.object({ id: numericIdString }),
  query: z.object({ page: z.union([z.string(), z.number()]).optional(), limit: z.union([z.string(), z.number()]).optional() }).optional(),
});

// v9.0.6 (TD-417): اسناد فروش پرونده مشتری با نام خریدار برابر، نه جست‌وجوی متنی (همان مجوزهای فهرست اسناد)
router.get('/customers/:id/documents', authorizePermission(...READ_PERMISSIONS.partyDocuments), validate(customerDocumentsValidation), asyncHandler(async (req, res) => {
  const { page, limit } = parsePagination(req.query as Record<string, unknown>, { page: 1, limit: 50 });
  res.json(await getCustomerSalesDocuments(Number(req.params.id), page, limit));
}));

// v10.2 package 7 (OBS-R2-24): one party's full record by its id (the edit form and the dossier opened from another
// page), with its tags and its bank details by the TD-433 rule; a pick-list row carries no notes or version to edit with
router.get('/customers/:id', authorizePermission(...READ_PERMISSIONS.customers), validate(paramsIdSchema), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const found = await orm.select().from(customers).where(and(eq(customers.id, id), eq(customers.isDeleted, 0)));
  if (found.length === 0) throw new NotFoundError('طرف حساب یافت نشد', { id }, 'CUSTOMER_NOT_FOUND');
  const [row] = await partyRowsForUser(req.user, found);
  const tags = await tagsByCustomer([id], orm);
  res.json({ ...row, tags: tags.get(id) ?? [], groupName: await customerGroupName(orm, row.groupId) || null });
}));

// POST /api/customers/bulk-import - Bulk import and update counterparties from Excel
router.post('/customers/bulk-import', authorizePermission('customers.manage'), validate(customerBulkImportSchema), asyncHandler(async (req, res) => {
  const { rows, updateIfExists = true } = req.body;
  res.json(await importCustomerRows(rows, { updateIfExists, req }, orm));
}));

router.post('/customers', authorizePermission('customers.manage'), validate(createCustomerValidation), asyncHandler(async (req, res) => {
  req.body = sanitizeCustomerPayload(req.body);
  const { name, country, province, city, address, notes, contacts } = req.body;
  const { contactName, phone } = req.body;
  // v10.0.33 (TD-975): فیلد نفرستاده undefined می‌ماند تا سرویس مقدار کنونی را نگه دارد
  const partyType = req.body.partyType ?? req.body.party_type;
  const supplierCategory = req.body.supplierCategory ?? req.body.supplier_category;
  const bankInfo = req.body.bankInfo ?? req.body.bank_info;

  const tagIds: number[] | undefined = req.body.tagIds;
  // v10.1.23 (N-02 بخش ۳): طرف حساب، برچسب‌هایش و ردیف ممیزی در یک تراکنش
  const created = await orm.transaction(async (tx) => {
    const row = await CustomerService.createCustomer({
      name,
      contactName,
      country,
      province,
      city,
      phone,
      address,
      notes,
      partyType,
      supplierCategory,
      bankInfo,
      contacts,
      website: req.body.website,
      email: req.body.email,
      instagram: req.body.instagram,
      personnelId: req.body.personnelId,
      runningAccount: req.body.runningAccount,
      paymentDays: req.body.paymentDays,
      discountPercent: req.body.discountPercent,
      groupId: req.body.groupId,
    }, tx);
    const tagNames = tagIds === undefined ? [] : (await setCustomerTags(tx, row.id, tagIds, req.user?.id ?? null)).after;

    await logActivity({
      req,
      tx,
      action: 'CREATE',
      entity: partyType === 'supplier' ? 'تامین‌کننده' : 'طرف حساب',
      entityId: row.id,
      description: `تعریف طرف حساب جدید (${partyType === 'supplier' ? 'تامین‌کننده' : partyType === 'both' ? 'مشتری و تامین‌کننده' : 'مشتری'}) "${row.name}" (تلفن: ${row.phone || 'ثبت نشده'})`,
      details: {
        after: auditedParty(row, tagNames, await customerGroupName(tx, row.groupId))
      }
    });
    return row;
  });

  res.json(created);
}));

router.put('/customers/:id', authorizePermission('customers.manage'), validate(updateCustomerValidation), asyncHandler(async (req, res) => {
  req.body = sanitizeCustomerPayload(req.body);
  const customerId = Number(req.params.id);
  const { name, country, province, city, address, notes, contacts } = req.body;
  const { contactName, phone } = req.body;
  // v10.0.33 (TD-975): فیلد نفرستاده undefined می‌ماند تا سرویس مقدار کنونی را نگه دارد
  const partyType = req.body.partyType ?? req.body.party_type;
  const supplierCategory = req.body.supplierCategory ?? req.body.supplier_category;
  const bankInfo = req.body.bankInfo ?? req.body.bank_info;

  const tagIds: number[] | undefined = req.body.tagIds;
  // v10.1.23 (N-02 بخش ۳): ویرایش، برچسب‌ها و ردیف ممیزی در یک تراکنش
  await orm.transaction(async (tx) => {
    const { previous: prevCust, current: currentCust } = await CustomerService.updateCustomer(customerId, {
      name,
      contactName,
      country,
      province,
      city,
      phone,
      address,
      notes,
      partyType,
      supplierCategory,
      bankInfo,
      contacts,
      website: req.body.website,
      email: req.body.email,
      instagram: req.body.instagram,
      personnelId: req.body.personnelId,
      runningAccount: req.body.runningAccount,
      paymentDays: req.body.paymentDays,
      discountPercent: req.body.discountPercent,
      groupId: req.body.groupId,
      version: req.body.version,
      expectedVersion: req.body.expectedVersion
    }, tx);
    // برچسب‌ها پس از قفل ردیف طرف حساب (درون updateCustomer) خوانده و نوشته می‌شوند
    const { before: beforeTags, after: afterTags } = tagIds === undefined
      ? await customerTagNames(tx, customerId).then((names) => ({ before: names, after: names }))
      : await setCustomerTags(tx, customerId, tagIds, req.user?.id ?? null);

    const before = auditedParty(prevCust, beforeTags, await customerGroupName(tx, prevCust.groupId));
    const after = auditedParty(currentCust, afterTags, await customerGroupName(tx, currentCust.groupId));
    const { diff, hasChanges } = computeAuditDiff(before, after);

    await logActivity({
      req,
      tx,
      action: 'UPDATE',
      entity: currentCust.partyType === 'supplier' ? 'تامین‌کننده' : 'طرف حساب',
      entityId: customerId,
      description: `ویرایش اطلاعات طرف حساب "${currentCust.name}"`,
      details: {
        before,
        after,
        changes: diff,
        hasChanges
      }
    });
  });

  res.json({ success: true });
}));

router.delete('/customers/:id', authorizePermission('customers.delete'), validate(paramsIdSchema), asyncHandler(async (req, res) => {
  const customerId = Number(req.params.id);
  const delCust = await CustomerService.deleteCustomer(customerId);

  await logActivity({
    req,
    action: 'DELETE',
    entity: 'مشتری',
    entityId: customerId,
    description: `حذف مشتری "${delCust.name}" (تلفن: ${delCust.phone || '—'})`,
    details: {
      before: delCust,
      deletedAt: systemNowUtcIso()
    }
  });

  res.json({ success: true });
}));

export default router;
