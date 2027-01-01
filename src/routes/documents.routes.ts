import { Router, type Request } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { authorizePermission, can, userHasRoleOrPermission } from '../middleware/authorize.js';
import { permissionDefinition } from '../lib/permissions/permissionCatalog.js';
import { CRM_LEAD_LINK_PERMISSION, documentVoidPermission, INVOICE_VOID_PERMISSION, PROFORMA_CANCEL_PERMISSIONS, PRODUCTION_RECEIPT_PERMISSION, SALES_FINALIZE_PERMISSION, STOCK_DOCUMENT_VOID_PERMISSION } from '../lib/permissions/documentPermissions.js';
import { permissionRequiredMessage } from '../lib/permissions/permissionMessages.js';
import { findFinalDocumentIdByRef } from '../services/documents/documentRefLookup.js';
import { documentAuditDetails, documentAuditSnapshot, documentLineSummary } from '../services/documents/documentAudit.js';
import { proformaStockWarnings } from '../services/documents/documentSellableGate.js';
import { documentLineStock } from '../services/documents/documentSellableGate.js';
import { assertDocumentWorkflowClosed } from '../services/documents/documentOpenWorkflow.js';
import { recordedSalesType } from '../lib/documents/recordedSalesType.js';
import { DOCUMENT_TYPE_TITLES } from '../lib/documents/documentTypeTitles.js';
import { CONVERSION_OWN_WINDOW, CONVERSION_TYPE } from '../lib/documents/itemConversion.js';
import { isAutoRefNumber } from '../lib/documents/documentRefRules.js';
import { DOCUMENT_LIST_PAGE_SIZE } from '../lib/documents/documentListPage.js';
import { DOCUMENT_VERSION_REQUIRED } from '../lib/documents/documentVersion.js';
import { assertManualRefAllowed, assertNotProjectDelivery, assertRecordableDocument, createdDocumentStatus, permissionToCreateDocument, permissionToFinalizeDocument } from '../services/documents/documentRecordRule.js';
import { BACKDATE_PERMISSION } from '../services/inventory/stockMovementDate.js';
import { z } from 'zod';
import { validate, paramsIdSchema, numericIdString, pickListIdsString, storageDateParam, decimalInput, donatedItemIdsInput, enteredUnitFields } from '../middleware/validate.js';
import { idempotency } from '../middleware/idempotency.js';
import { DocumentService } from '../services/document.service.js';
import { WorkflowEngineService } from '../services/workflow/workflowEngineService.js';
import { needsApprovalWorkflow } from '../services/documents/documentApprovalScope.js';
import { NotFoundError, ForbiddenError, ValidationError } from '../errors/customErrors.js';
import { extractClientIp, logActivity } from '../lib/auditLogger.js';
import { orm } from '../db/drizzle.js';
import { lockLeadForNewProforma, markLeadProforma } from '../services/crm/leadProforma.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { parsePagination } from '../lib/pagination.js';
import { getStockCountSheetItems, getStockCountSheetPage } from '../services/inventory/stockCountSheet.js';
import { documentListSummary } from '../services/documents/documentListSummary.js';
import type { GetDocumentsFilter } from '../services/documents/types.js';
import { listOpenSettlementDocuments } from '../services/documents/openSettlementDocuments.js';
import { READ_PERMISSIONS } from '../lib/recordReadPermissions.js';
import { assertDocumentTypeReadable, assertMayEditDocumentAmounts, documentForReader, documentsForReader, readableDocumentTypes, unpaidReadableBy } from '../services/documents/documentReadScope.js';
import type { AuthUserPayload } from '../types.js';
import { idempotentTransaction } from '../middleware/idempotency.js';
import { recordVersionInput } from '../lib/recordVersion.js';
import { documentProjectInput, updateDocumentProject } from '../services/documents/documentProjectLink.js';
import { cancelOpenProforma, isOwnProforma } from '../services/documents/openProforma.js';
import { updateDocumentValidUntil, validUntilInput } from '../services/documents/proformaValidity.js';
import { setInvoiceAwaiting } from '../services/documents/invoiceApproval.service.js';
import { INVOICE_APPROVAL_TEXT_MAX } from '../lib/transactions/invoiceApproval.js';
import { documentDueDateInput, updateDocumentDueDate } from '../services/documents/documentDueDate.js';
import { updateDocumentPaperNumber } from '../services/documents/documentPaperNumber.js';
import { documentUnderList } from '../services/documents/documentUnderList.js';
import { documentSellerOptions, updateDocumentSeller } from '../services/documents/documentSeller.js';
import { NO_SELLER_FILTER } from '../lib/reports/saleSeller.js';

const router = Router();

/**
 * حوزه H (TD-307): نام ثبت‌کننده سند، کاردکس و سند حسابداری از نشست است نه از بدنه درخواست
 * (پیش‌تر فیلد `user` بدنه هر نامی را در documents.user و createdBy کاردکس می‌نوشت).
 */
function sessionUserLabel(user: AuthUserPayload | undefined): string {
  return user?.full_name || user?.username || 'سیستم';
}
router.use(authenticateToken);

const nonNegativeMoney = (label: string) => (val: unknown): boolean =>
  val === undefined || val === null || (Number.isFinite(Number(val)) && Number(val) >= 0);

/**
 * v9.0.240 (TD-784، یافته B08-15): عددهای ردیف سند با `decimalInput` خوانده می‌شوند (AGENTS §6، TD-385): ارقام فارسی و عربی و
 * جداکننده هزارگان پذیرفته می‌شوند و «0x10»، «1e3» یا متن خطای اعتبارسنجی است. پیش‌تر مقدار خام به `Number()` می‌رسید:
 * «0x10» شانزده و «1e3» هزار ثبت می‌شد و «۲» رد. قیمت فرستاده‌شده‌ی خالی خطاست، نه صفر؛ قیمتی که فرستاده نشود مثل پیش است.
 */
const sentPrice = (label: string) => decimalInput(label)
  .refine(v => v !== undefined, { message: `${label} خالی است؛ عدد آن را وارد کنید (برای کالای رایگان ۰)` })
  .optional();

/** v12: a percent discount, of a line or of the whole sales document (its bounds are checked in the service); null for none */
const discountPercentInput = z.union([z.number(), z.string().max(20), z.null()]).optional();

export const documentItemInputSchema = z.object({
  itemId: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/)]).transform(v => Number(v)),
  quantity: decimalInput('تعداد').optional(),
  unit_price: sentPrice('قیمت واحد'),
  unitPrice: sentPrice('قیمت واحد'),
  price: sentPrice('قیمت واحد'),
  discount: decimalInput('تخفیف').optional(),
  discountPercent: discountPercentInput,
  system_stock: decimalInput('موجودی دفتری').optional(),
  physical_stock: decimalInput('موجودی شمارش‌شده').optional(),
  location: z.string().max(100).optional(),
  targetLoc: z.string().max(100).optional(),
  unit: z.string().max(50).optional(),
  // v12: a zero-price line of a receipt or purchase is donated goods; without it the final document is refused
  donated: z.boolean().optional(),
  // v12 (request 7): the quantity (or the count) and the price are in this second unit of the item, at the ratio the form showed
  ...enteredUnitFields,
});

const refineDocumentItems = (ctx: z.RefinementCtx, docLines: Array<Record<string, unknown>>, skipQuantityCheck: boolean): void => {
  for (let i = 0; i < docLines.length; i++) {
    const it = docLines[i] || {};
    if (!skipQuantityCheck) {
      const qty = Number(it.quantity);
      if (it.quantity === undefined || it.quantity === null || it.quantity === '' || !Number.isFinite(qty) || qty <= 0) {
        ctx.addIssue({ code: 'custom', path: ['items', i, 'quantity'], message: 'مقدار/تعداد باید عددی بزرگ‌تر از صفر باشد' });
      }
    }
    const unitPrice = it.unit_price ?? it.unitPrice ?? it.price;
    if (!nonNegativeMoney('unit_price')(unitPrice)) {
      ctx.addIssue({ code: 'custom', path: ['items', i, 'unit_price'], message: 'قیمت واحد نمی‌تواند منفی یا نامعتبر باشد' });
    }
    if (!nonNegativeMoney('discount')(it.discount)) {
      ctx.addIssue({ code: 'custom', path: ['items', i, 'discount'], message: 'تخفیف نمی‌تواند منفی یا نامعتبر باشد' });
    }
  }
};

// v7.0.32 (TD-197 / audit P1-7): مالیات ساختاریافته اسناد فروش — رشته فقط به‌صورت عدد نامنفی پذیرفته می‌شود
const vatPercentInput = z.union([
  z.number().min(0).max(100),
  z.string().regex(/^\d+(\.\d+)?$/, 'درصد مالیات بر ارزش افزوده نامعتبر است'),
  z.null()
]).optional();
const vatAmountInput = z.union([
  z.number().min(0),
  z.string().regex(/^\d+(\.\d+)?$/, 'مبلغ مالیات بر ارزش افزوده نامعتبر است'),
  z.null()
]).optional();
// v7.0.63 (TD-198): نرخ تسعیر سند غیرریالی (ریال به ازای یک واحد ارز)
const exchangeRateInput = z.union([
  z.number().positive('نرخ تسعیر باید بزرگ‌تر از صفر باشد'),
  z.string().regex(/^\d+(\.\d+)?$/, 'نرخ تسعیر نامعتبر است'),
  z.null()
]).optional();

/** v12 (full review fixes, package 11): the payment due day, Jalali or ISO (checked in the service), or null for none */
const dueDateInput = z.union([z.string().max(20), z.null()]);
/** v12: the paper invoice number of a sales document, or null for none (its length is checked in the service) */
const paperNumberInput = z.union([z.string().max(200), z.null()]);
/** v12: the seller of a sales document, one of the personnel, or null for none */
const sellerInput = z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/), z.null()]);

export const documentCreateSchema = z.object({
  body: z.object({
    // v9.0.238 (TD-770، تصمیم ت۲ الف): انتقال بین انبارها فقط از transfers.routes.ts (TD-489)
    docType: z.enum(['receipt', 'production_receipt', 'invoice', 'proforma', 'return', 'purchase_return', 'audit', 'remittance', 'waste'], {
      error: (issue) => issue.input === 'transfer'
        ? 'انتقال بین انبارها فقط از صفحه «انتقال بین انبارها» ثبت می‌شود'
        : issue.input === CONVERSION_TYPE ? CONVERSION_OWN_WINDOW : 'نوع سند نامعتبر است'
    }),
    refNumber: z.union([z.string().min(1, 'شماره مرجع الزامی است'), z.number().int().positive()]),
    date: z.string().min(1, 'تاریخ سند الزامی است'),
    items: z.array(documentItemInputSchema).min(1, 'حداقل یک کالا باید ثبت شود'),
    user: z.string().max(100).nullable().optional(),
    inOut: z.enum(['in', 'out']).nullable().optional(),
    buyer_name: z.string().max(255).nullable().optional(),
    buyerName: z.string().max(255).nullable().optional(),
    buyer_city: z.string().max(100).nullable().optional(),
    buyerCity: z.string().max(100).nullable().optional(),
    buyer_phone: z.string().max(50).nullable().optional(),
    buyerPhone: z.string().max(50).nullable().optional(),
    buyer_address: z.string().max(500).nullable().optional(),
    buyerAddress: z.string().max(500).nullable().optional(),
    status: z.enum(['draft', 'proforma', 'final']).nullable().optional(),
    currency: z.string().max(10).nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    location: z.string().max(100).nullable().optional(),
    crmLeadId: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/), z.null()]).optional(),
    // v9.0.336 (TD-778): طرف حساب سند فروش و خرید از انتخابگر (شناسه `customers`)
    partyId: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/), z.null()]).optional(),
    projectId: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/), z.null()]).optional(),
    dueDate: dueDateInput.optional(),
    paperNumber: paperNumberInput.optional(),
    discountPercent: discountPercentInput,
    sellerPersonnelId: sellerInput.optional(),
    validUntil: dueDateInput.optional(),
    // v10.1.37 (N-01, TD-1283): the remittance's recipient personnel (remittance only, checked in the service)
    recipientPersonnelId: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/), z.null()]).optional(),
    // v7.0.81 (TD-230): فاکتور فروش اصلی سند برگشت از فروش؛ v12: رسید یا فاکتور خرید برای برگشت از خرید
    returnOfDocumentId: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/), z.null()]).optional(),
    vatPercent: vatPercentInput,
    vatAmount: vatAmountInput,
    exchangeRate: exchangeRateInput,
    // v10.0.260 (TD-1136): هزینه ارسال و خدمات فاکتور فروش از فرم دستی (نامنفی بودن و نوع سند در سرویس)
    serviceChargeAmount: decimalInput('هزینه ارسال و خدمات').optional(),
    attachments: z.array(z.any()).optional()
  }).superRefine((body, ctx) => {
    // اسناد انبارگردانی از physical_stock استفاده می‌کنند و مقدار صفر در آن‌ها مجاز است
    refineDocumentItems(ctx, body.items as unknown as Array<Record<string, unknown>>, body.docType === 'audit');
  })
});

export const finalizeDocumentSchema = z.object({
  body: z.object({
    user: z.string().max(100).optional(),
    vatPercent: vatPercentInput,
    vatAmount: vatAmountInput,
    exchangeRate: exchangeRateInput,
    donatedItemIds: donatedItemIdsInput,
  }).optional(),
  params: z.object({
    id: numericIdString
  })
});

export const updateDocumentNotesSchema = z.object({
  body: z.object({
    version: recordVersionInput,
    notes: z.string().max(2000).optional()
  }),
  params: z.object({
    id: numericIdString
  })
});

/** v12 (full review fixes, package 11): a project of the pick list, or null to take the sales document off its project */
const projectIdInput = z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/), z.null()]);

export const updateDocumentProjectSchema = z.object({
  body: z.object({ version: recordVersionInput, projectId: projectIdInput }),
  params: z.object({ id: numericIdString })
});

export const updateDocumentDueDateSchema = z.object({
  body: z.object({ version: recordVersionInput, dueDate: dueDateInput }),
  params: z.object({ id: numericIdString })
});

export const updateDocumentPaperNumberSchema = z.object({
  body: z.object({ version: recordVersionInput, paperNumber: paperNumberInput }),
  params: z.object({ id: numericIdString })
});

export const updateDocumentSellerSchema = z.object({
  body: z.object({ version: recordVersionInput, sellerPersonnelId: sellerInput }),
  params: z.object({ id: numericIdString })
});

export const updateDocumentValidUntilSchema = z.object({
  body: z.object({ version: recordVersionInput, validUntil: dueDateInput }),
  params: z.object({ id: numericIdString })
});

/** v12 request 23: the state a final sales invoice is to have, waiting for its approval or approved, and why */
export const invoiceApprovalSchema = z.object({
  body: z.object({
    version: recordVersionInput,
    awaiting: z.boolean(),
    text: z.string().max(INVOICE_APPROVAL_TEXT_MAX).optional(),
  }),
  params: z.object({ id: numericIdString })
});

export const documentUpdateSchema = z.object({
  body: z.object({
    refNumber: z.union([z.string().min(1), z.number().int().positive()]).optional(),
    date: z.string().min(1).optional(),
    user: z.string().max(100).nullable().optional(),
    buyer_name: z.string().max(255).nullable().optional(),
    buyerName: z.string().max(255).nullable().optional(),
    buyer_city: z.string().max(100).nullable().optional(),
    buyerCity: z.string().max(100).nullable().optional(),
    buyer_phone: z.string().max(50).nullable().optional(),
    buyerPhone: z.string().max(50).nullable().optional(),
    buyer_address: z.string().max(500).nullable().optional(),
    buyerAddress: z.string().max(500).nullable().optional(),
    status: z.string().optional().refine(
      (v) => v === undefined || v === 'draft' || v === 'proforma',
      { message: 'گذار وضعیت سند به «نهایی» از مسیر ویرایش مجاز نیست؛ برای نهایی‌سازی از عملیات «نهایی‌سازی و تأیید» استفاده کنید.' }
    ),
    currency: z.string().max(10).nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    vatPercent: vatPercentInput,
    vatAmount: vatAmountInput,
    exchangeRate: exchangeRateInput,
    serviceChargeAmount: decimalInput('هزینه ارسال و خدمات').optional(),
    location: z.string().max(100).nullable().optional(),
    // v10.0.238 (TD-913): دلیل سفارش بیش از درخواست در ویرایش سفارش تدارکات (بی آن، ۴۲۲ OVER_ORDER_REASON_REQUIRED)
    overOrderReason: z.string().max(500).optional(),
    // V10-4.3: پذیرش لینک رسمی CRM در ویرایش سند
    crmLeadId: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/), z.null()]).optional(),
    // v9.0.336 (TD-778): طرف حساب سند فروش و خرید از انتخابگر (شناسه `customers`)
    partyId: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/), z.null()]).optional(),
    projectId: projectIdInput.optional(),
    dueDate: dueDateInput.optional(),
    paperNumber: paperNumberInput.optional(),
    discountPercent: discountPercentInput,
    sellerPersonnelId: sellerInput.optional(),
    validUntil: dueDateInput.optional(),
    expectedVersion: z.number().int().positive().optional(),
    version: z.number().int().positive().optional(),
    attachments: z.array(z.any()).optional(),
    items: z.array(documentItemInputSchema).min(1, 'حداقل یک کالا باید ثبت شود').optional()
  }).superRefine((body, ctx) => {
    if (body.items) {
      refineDocumentItems(ctx, body.items as unknown as Array<Record<string, unknown>>, false);
    }
    // v10.0.108 (TD-972، OBS-R1-96): ویرایش سند نسخه‌ای را که از آن ساخته شده می‌فرستد، مانند TD-403
    if (body.version === undefined && body.expectedVersion === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['version'], message: DOCUMENT_VERSION_REQUIRED });
    }
  }),
  params: z.object({
    id: numericIdString
  }).passthrough()
}).passthrough();

const DOCUMENT_LIST_TYPES = ['receipt', 'production_receipt', 'invoice', 'proforma', 'return', 'purchase_return', 'audit', 'transfer', 'conversion', 'remittance', 'waste'] as const;

export const paramsRefSchema = z.object({
  params: z.object({
    ref: z.string().min(1, 'شماره سند الزامی است')
  }),
  // v9.0.326 (TD-782): نوع سند الزامی و سال مالی اختیاری (خالی = همه سال‌ها)
  query: z.object({
    type: z.enum(DOCUMENT_LIST_TYPES, { error: 'نوع سند نامعتبر است' }),
    fiscalYear: z.coerce.number().int('سال مالی باید عدد صحیح باشد').min(1300, 'سال مالی نامعتبر است').max(1600, 'سال مالی نامعتبر است').optional(),
  }).passthrough(),
});

// v10.0.50 (TD-990، OBS-R1-93): فقط شناسه سند؛ جست‌وجوی شماره عطف با نوع و سال از `/documents/by-ref/:ref` است.
// پیش‌تر ورودی ناشناس با شماره عطف، بی پالایه نوع، سال و ابطال، جست‌وجو می‌شد
export const paramsDocIdSchema = z.object({
  params: z.object({
    id: z.string().regex(/^[1-9]\d*$/, 'شناسه سند باید عدد صحیح مثبت باشد؛ سند را با شماره عطف از جست‌وجوی شماره و نوع سند بیابید')
  })
});

export const nextRefQuerySchema = z.object({
  query: z.object({
    type: z.enum(DOCUMENT_LIST_TYPES, {
      message: 'نوع سند نامعتبر است'
    })
  }).passthrough()
}).passthrough();

/** v9.0.301 (TD-792): `types=invoice,proforma` فهرست را به چند نوع محدود می‌کند */
function documentListTypes(raw: unknown): string[] | undefined {
  if (typeof raw !== 'string') return undefined;
  const types = raw.split(',').map(t => t.trim()).filter(Boolean);
  return types.length > 0 ? types : undefined;
}

export const documentsQuerySchema = z.object({
  query: z.object({
    type: z.enum(DOCUMENT_LIST_TYPES).optional(),
    types: z.string().max(200).refine(
      raw => (documentListTypes(raw) ?? []).every(t => (DOCUMENT_LIST_TYPES as readonly string[]).includes(t)),
      { message: 'فهرست نوع سند (types) فقط نوع‌های تعریف‌شده سند را می‌پذیرد، جدا شده با ویرگول.' },
    ).optional(),
    status: z.enum(['draft', 'proforma', 'final']).optional(),
    // v10.0.103 (TD-1197): `statuses=proforma,draft` چند وضعیت با هم
    statuses: z.string().max(40).refine(
      raw => (documentListTypes(raw) ?? []).every(s => ['draft', 'proforma', 'final'].includes(s)),
      { message: 'فهرست وضعیت سند (statuses) فقط پیش‌نویس، پیش‌فاکتور و نهایی را می‌پذیرد، جدا شده با ویرگول.' },
    ).optional(),
    search: z.string().max(100).optional(),
    startDate: storageDateParam,
    endDate: storageDateParam,
    projectId: z.union([z.string(), z.number()]).optional(),
    sellerId: z.union([z.literal(NO_SELLER_FILTER), numericIdString]).optional(),
    overdue: z.enum(['true', 'false']).optional(),
    awaitingApproval: z.enum(['true', 'false']).optional(),
    page: z.union([z.string(), z.number()]).optional(),
    limit: z.union([z.string(), z.number()]).optional(),
    export: z.union([z.string(), z.boolean()]).optional()
  }).passthrough()
}).passthrough();

export const auditItemsQuerySchema = z.object({
  query: z.object({
    location: z.string().max(100).optional(),
    // v12: one page of the sheet, or the counted items when the count ends; neither is the whole list
    page: numericIdString.optional(),
    search: z.string().max(200).optional(),
    category: z.string().max(200).optional(),
    ids: pickListIdsString.optional(),
  }).passthrough()
}).passthrough();

/** v11 phase 6.1t (M11): a recorded receipt or cheque by id, or the party, side and currency of one being recorded */
export const settlementOptionsQuerySchema = z.object({
  query: z.object({
    treasuryId: z.coerce.number().int().positive().optional(),
    chequeId: z.coerce.number().int().positive().optional(),
    direction: z.enum(['receipt', 'payment']).optional(),
    partyType: z.enum(['customer', 'supplier', 'personnel', 'other']).optional(),
    partyId: z.coerce.number().int().positive().optional(),
    partyName: z.string().max(200).optional(),
    currency: z.string().max(10).optional(),
  }).refine(q => Boolean(q.treasuryId) || Boolean(q.chequeId) || Boolean(q.direction && q.partyType && (q.partyId || q.partyName?.trim())), {
    message: 'دریافت، چک یا طرف حساب را مشخص کنید',
  })
});

// V9-1.2: نگاه غیرمخرب (Peek) — شماره بعدی را بدون افزایش شمارنده برمی‌گرداند تا
// بارگذاری فرم‌ها و فرم‌های رهاشده هرگز شماره سند نسوزانند.
router.get('/documents/next-ref', authorizePermission(...READ_PERMISSIONS.documentNextRef), validate(nextRefQuerySchema), asyncHandler(async (req, res) => {
  const nextRef = await DocumentService.peekNextRef(String(req.query.type));
  res.json({ nextRef });
}));

const docTypeTitles = DOCUMENT_TYPE_TITLES;

/** v9.0.125 (TD-541 / TD-771): کاربر مجوز این کار را دارد، وگرنه ۴۰۳ با نام فارسی مجوز */
/** v10.0.176 (TD-932، تصمیم ت۱۴): پیوند یا قطع پیوند سند با پرونده فروش فقط با مجوز مدیریت پرونده‌ها، پیش از هر نوشتن */
async function assertMayLinkLead(user: AuthUserPayload | undefined, crmLeadId: unknown): Promise<void> {
  const permission = CRM_LEAD_LINK_PERMISSION;
  if (crmLeadId === undefined || await can(user, permission)) return;
  throw new ForbiddenError(`پیوند سند با پرونده فروش مجوز «${permissionDefinition(permission)?.title ?? permission}» را می‌خواهد.`, { permission }, 'CRM_LEAD_LINK_FORBIDDEN');
}

async function assertMayRecordDocument(user: AuthUserPayload | undefined, permission: string, action: string): Promise<void> {
  if (await can(user, permission)) return;
  throw new ForbiddenError(`${action} مجوز «${permissionDefinition(permission)?.title ?? permission}» را می‌خواهد.`, { permission }, 'DOCUMENT_PERMISSION_REQUIRED');
}

// v9.0.125 (TD-541 / TD-771، تصمیم ت۱ بسته ۸): مجوز هر سند از جدول «نوع سند و وضعیت ← مجوز» (documentPermissions.ts)
// خوانده می‌شود. پیش‌تر هر نقشی جز چهار کد ثابت «کاربر فروش» بود: سند قطعی نمی‌زد و پیش‌نویسش پیش‌فاکتور می‌شد
router.post('/documents', authorizePermission('documents.create', 'documents.finalize', 'warehouse.in', 'warehouse.out', 'audit.apply', PRODUCTION_RECEIPT_PERMISSION), idempotency({ scope: 'documents' }), validate(documentCreateSchema), asyncHandler(async (req, res) => {
  const requestedType = String(req.body.docType);
  // v9.0.238 (TD-770): جهت گردش از نوع سند؛ `inOut` ناسازگار پیش از سنجش مجوز ۴۲۲ می‌گیرد
  assertRecordableDocument(requestedType, req.body.inOut);
  // v9.0.325 (TD-780، تصمیم ت۷ الف): رسید تولید پروژه فقط از «ورود به انبار» پروژه؛ بی پروژه از v10.1.6 (N-06) همین‌جا
  assertNotProjectDelivery(requestedType, req.body.projectId);
  // v9.0.327 (TD-783، تصمیم ت۹ الف): شماره فاکتور فروش و برگشت فقط از سری سرور
  assertManualRefAllowed(requestedType, req.body.refNumber);
  const recordStatus = createdDocumentStatus(requestedType, req.body.status);
  await assertMayRecordDocument(req.user, permissionToCreateDocument(req.body),
    `ثبت ${docTypeTitles[requestedType] ?? 'سند'}${recordStatus === 'final' ? ' به‌صورت قطعی' : ''}`);
  // پیش‌فاکتورِ کسی که سند فروش را قطعی نمی‌کند، مانند پیش، نوع «پیش‌فاکتور» می‌گیرد (شماره و تاریخش هنگام نهایی‌سازی
  // از سری فاکتور، TD-317 و TD-410). یکی شدن دو شکل پیش‌فاکتور کار B08-31 است؛ پیش‌نویس همیشه پیش‌نویس می‌ماند
  // v10.0.93 (TD-1190): the same rule the invoice form reads its number series with (`recordedSalesType`)
  if (requestedType === 'invoice' && recordStatus === 'proforma') {
    req.body.docType = recordedSalesType(requestedType, recordStatus, await can(req.user, SALES_FINALIZE_PERMISSION));
  }

  // V10-4.3: اتصال سند به پرونده CRM فقط با فیلد صریح crmLeadId — حذف اتکا به تگ متنی «CRM #n»
  let targetLeadId: number | null = null;
  if (req.body.crmLeadId !== undefined && req.body.crmLeadId !== null && String(req.body.crmLeadId).trim() !== '') {
    const parsed = Number(req.body.crmLeadId);
    if (!isNaN(parsed) && parsed > 0) {
      targetLeadId = parsed;
    } else {
      throw new ValidationError(`شناسه پرونده فروش (crmLeadId) نامعتبر است: ${req.body.crmLeadId}`);
    }
  }

  if (targetLeadId) await assertMayLinkLead(req.user, targetLeadId);
  const isProforma = req.body.status === 'proforma' || req.body.docType === 'proforma';

  // V6 Sub-phase 2.4 (TD-139): اعتبارسنجی سقف رزرو کالا اکنون به شکل متمرکز و اتمیک با قفل سطری درون DocumentService.createDocument انجام می‌گیرد.

  // v7.0.102 (TD-233): رزرو پروژه حواله خروج داخل همان تراکنش ثبت سند کم می‌شود (پیش‌تر بعد از ثبت، بیرون از تراکنش و با بلعیدن خطا)
  // v8.0.4 (TD-257): سند انبار با تاریخ پیش از آخرین گردش کالا فقط با مجوز «ثبت سند انبار با تاریخ گذشته»
  const allowBackdate = await userHasRoleOrPermission(req.user, BACKDATE_PERMISSION);
  // v9.0.13 (TD-424): «یک پیش‌فاکتور برای هر پرونده» زیر قفل ردیف پرونده و پیوند و علامت پرونده در همان تراکنش سند
  // (پیش‌تر بررسی بی قفل پیش از تراکنش و علامت‌گذاری پس از commit؛ پیش‌فاکتورهای هم‌زمان همه ثبت می‌شدند)
  const { docId: newDocId, projectReservation, stored, stockWarnings } = await idempotentTransaction(async (tx) => {
    const lead = isProforma && targetLeadId ? await lockLeadForNewProforma(tx, targetLeadId) : null;
    // V10-4.3 / v9.0.323 (TD-776): پیوند رسمی سند به پرونده فروش همراه درج سند در سرویس (نه نوشتن جدا از route)
    const created = await DocumentService.createDocumentWithDetails({ ...req.body, crmLeadId: targetLeadId, user: sessionUserLabel(req.user), externalTx: tx }, { userId: req.user?.id, allowBackdate });
    if (lead) await markLeadProforma(tx, lead, created.docId, req.user?.full_name || 'سیستم');
    // v9.0.39 (TD-446، ت۴): فقط سند فروش پیش‌نویس یا پیش‌فاکتور، در همین تراکنش، وارد گردش کار تأیید می‌شود و خطای شروع
    // ثبت سند را رد می‌کند. پیش‌تر هر سند، حتی رسید و فاکتور قطعی، پس از commit و با خطای بلعیده فرایند می‌گرفت
    if (await needsApprovalWorkflow(tx, created.docId)) {
      await WorkflowEngineService.maybeStartWorkflow({
        entityType: 'document',
        entityId: created.docId,
        userId: req.user?.id,
        userName: req.user?.full_name || req.user?.username || 'فروشنده',
        tx,
      });
    }
    // v9.0.327 (TD-783) / v9.0.337 (TD-785): ردیف ممیزی ثبت درون همین تراکنش و با سند ذخیره‌شده (نوع، شماره، وضعیت، طرف
    // حساب و ردیف‌ها از پایگاه‌داده)؛ پیش‌تر پس از commit و با بدنه درخواست به جای «پس از»
    const after = await documentAuditSnapshot(tx, created.docId);
    const title = docTypeTitles[after?.docType ?? req.body.docType] || 'سند انبار';
    const summary = documentLineSummary(after);
    await logActivity({
      req,
      tx,
      action: 'CREATE',
      entity: title,
      entityId: created.docId,
      description: `ثبت ${title} جدید به شماره "${after?.refNumber ?? ''}" (${summary.totalLines} قلم کالا${summary.hasDiscounts ? ' همراه با تخفیف ویژه' : ''})`,
      details: {
        after,
        ...(isAutoRefNumber(req.body.refNumber) ? {} : { requestedRefNumber: req.body.refNumber }),
        ...summary,
      },
    });
    // v10.0.86 (TD-1138، ت۱۴ «هشدار»): کمبود قابل فروش پیش‌فاکتور فروش ذخیره را رد نمی‌کند و فقط به فرم می‌رسد
    return { ...created, stored: after, stockWarnings: await proformaStockWarnings(tx, created.docId) };
  });

  res.json({ success: true, docId: newDocId, refNumber: stored?.refNumber ?? null, projectReservation, stockWarnings });
}));

/** The documents a list request names, whatever its page; a type the reader may not see is refused (v9.0.140, TD-890) */
async function requestedDocuments(req: Request): Promise<GetDocumentsFilter> {
  const type = req.query.type as string;
  const types = documentListTypes(req.query.types);
  const readable = await readableDocumentTypes(req.user, READ_PERMISSIONS.documents);
  if (!types || type) assertDocumentTypeReadable(readable, type);
  for (const t of types ?? []) assertDocumentTypeReadable(readable, t);
  return {
    type,
    types,
    status: req.query.status as string,
    statuses: documentListTypes(req.query.statuses),
    search: req.query.search as string,
    startDate: req.query.startDate as string,
    endDate: req.query.endDate as string,
    // V3.1.46 (TD-070): فیلتر پروژه‌محور اسناد
    projectId: req.query.projectId as string | undefined,
    sellerId: req.query.sellerId as string | undefined,
    overdue: req.query.overdue === 'true',
    where: req.query.overdue === 'true' ? await unpaidReadableBy(req.user) : undefined,
    awaitingApproval: req.query.awaitingApproval === 'true',
  };
}

// v9.0.140 (TD-890، ت۱۰ الف): فهرست کامل با مجوز بخش اسناد؛ مجوز انبارگردانی فقط فهرست سندهای شمارش و انتقال
router.get('/documents', authorizePermission(...READ_PERMISSIONS.documents, ...READ_PERMISSIONS.stockCountDocuments), validate(documentsQuerySchema), asyncHandler(async (req, res) => {
  const filter = await requestedDocuments(req);
  // V9-1.3: صفحه‌بندی NaN-safe با سقف — جلوگیری از dump کل جدول با limit نامعتبر/عظیم
  // v9.0.339 (TD-787، یافته B08-18): فهرست همیشه صفحه‌بندی می‌شود (پیش‌فرض صفحه ۱ با ۵۰ سند، `limit=0` هم همان) و کل
  // فهرست فقط با `export=true`؛ پیش‌تر درخواست بی `page` و `limit` همه اسناد را با ردیف‌ها و تسویه‌هایشان برمی‌گرداند
  const isExport = String(req.query.export) === 'true';
  const parsed = parsePagination(req.query as Record<string, unknown>, { page: 1, limit: DOCUMENT_LIST_PAGE_SIZE });
  const page = parsed.page;
  const limit = parsed.limit > 0 ? parsed.limit : DOCUMENT_LIST_PAGE_SIZE;

  const result = await DocumentService.getDocuments({
    ...filter,
    page: isExport ? undefined : page,
    limit: isExport ? undefined : limit,
    isExport
  });

  res.json(Array.isArray(result) ? await documentsForReader(req.user, result) : { ...result, data: await documentsForReader(req.user, result.data) });
}));

// v12 evaluation: the cards above the list, for every document of its filter (the page and its size do not count)
router.get('/documents/summary', authorizePermission(...READ_PERMISSIONS.documents, ...READ_PERMISSIONS.stockCountDocuments), validate(documentsQuerySchema), asyncHandler(async (req, res) => {
  res.json(await documentListSummary(await requestedDocuments(req), { costs: await can(req.user, ...READ_PERMISSIONS.documentCosts) }));
}));

// v12 evaluation: the sellers the filter of the list and of the sales report choose from; only the names already on the documents
router.get('/documents/sellers', authorizePermission(...READ_PERMISSIONS.documentSellers), asyncHandler(async (_req, res) => {
  res.json(await documentSellerOptions(orm));
}));

router.get('/documents/by-ref/:ref', authorizePermission(...READ_PERMISSIONS.documentRecord, ...READ_PERMISSIONS.stockCountDocuments), validate(paramsRefSchema), asyncHandler(async (req, res) => {
  const type = String(req.query.type);
  const readable = await readableDocumentTypes(req.user, READ_PERMISSIONS.documentRecord);
  assertDocumentTypeReadable(readable, type);
  // v9.0.326 (TD-782): یک کوئری روی شاخص (نوع، سال، شماره) و فقط سند قطعی فعال؛ چند سال با یک شماره ۴۰۹ با فهرست سال‌ها.
  // پیش‌تر همه اسناد نوع بار می‌شد و سند سال جاری همیشه برنده بود
  const fiscalYear = req.query.fiscalYear === undefined ? null : Number(req.query.fiscalYear);
  const docId = await findFinalDocumentIdByRef({ ref: String(req.params.ref), type, fiscalYear, typeTitle: docTypeTitles[type] ?? 'سند' });
  const doc = await DocumentService.getDocumentById(docId);
  if (!doc) throw new NotFoundError('سند یافت نشد');
  assertDocumentTypeReadable(readable, doc?.type);
  res.json(await documentForReader(req.user, doc));
}));

router.get('/documents/audit-items', authorizePermission(...READ_PERMISSIONS.stockCountSheet), validate(auditItemsQuerySchema), asyncHandler(async (req, res) => {
  // v9.0.55 (TD-480): موقعیت با کد یا نام انبار (خالی = انبار پیش‌فرض)؛ موقعیت ناشناخته ۴۲۲. پیش‌تر موجودی با کلید خام
  // خوانده می‌شد و نام انبار (که برگه می‌فرستاد) ستون موجودی را برای همه کالاها ۰ می‌کرد
  const q = req.query as unknown as z.infer<typeof auditItemsQuerySchema>['query'];
  const filter = { search: q.search, category: q.category || undefined, ids: q.ids };
  res.json(q.page ? await getStockCountSheetPage(orm, q.location, { ...filter, page: Number(q.page) }) : await getStockCountSheetItems(orm, q.location, filter));
}));

// v11 phase 6.1t (M11 / U2, decision ت۵۲-۵): the documents a receipt, payment or cheque can settle, oldest first
router.get('/documents/settlement-options', authorizePermission('accounting.treasury', 'accounting.cheques'), validate(settlementOptionsQuerySchema), asyncHandler(async (req, res) => {
  const q = req.query as unknown as z.infer<typeof settlementOptionsQuerySchema>['query'];
  // a recorded source is read by the holders of its own book
  if (q.treasuryId && !(await userHasRoleOrPermission(req.user, 'accounting.treasury'))) throw new ForbiddenError('دسترسی به خزانه ندارید.');
  if (q.chequeId && !(await userHasRoleOrPermission(req.user, 'accounting.cheques'))) throw new ForbiddenError('دسترسی به دفتر چک ندارید.');
  const data = q.treasuryId
    ? await listOpenSettlementDocuments({ source: { treasuryId: q.treasuryId } })
    : q.chequeId
      ? await listOpenSettlementDocuments({ source: { chequeId: q.chequeId } })
      : await listOpenSettlementDocuments({
        direction: q.direction ?? 'receipt',
        partyType: q.partyType ?? 'customer',
        partyId: q.partyId ?? null,
        partyName: q.partyName ?? '',
        currency: q.currency || 'IRR',
      });
  // the reader's own document scope applies, as on `GET /documents` (review of M11): a holder of the books without the
  // documents section sees no invoice here
  const readable = await readableDocumentTypes(req.user, READ_PERMISSIONS.documentRecord);
  res.json({ success: true, data: readable === null ? data : data.filter(d => readable.includes(d.type)) });
}));

router.get('/documents/:id', authorizePermission(...READ_PERMISSIONS.documentRecord, ...READ_PERMISSIONS.stockCountDocuments), validate(paramsDocIdSchema), asyncHandler(async (req, res) => {
  const readable = await readableDocumentTypes(req.user, READ_PERMISSIONS.documentRecord);
  const doc = await DocumentService.getDocumentById(Number(req.params.id));
  if (!doc) throw new NotFoundError(`سند با شناسه ${req.params.id} یافت نشد`);
  assertDocumentTypeReadable(readable, doc.type);
  // v9.0.335 (TD-781): ردیف‌های خزانه فقط برای خوانندگان خزانه
  res.json(await documentForReader(req.user, doc));
}));

// v10.0.151 (TD-1175): انبار مبدأ، موجودی و قابل فروش هر ردیف خروجی برای پنجره تأیید انبار؛ همان خوانندگان سند
router.get('/documents/:id/line-stock', authorizePermission(...READ_PERMISSIONS.documentRecord, ...READ_PERMISSIONS.stockCountDocuments), validate(paramsDocIdSchema), asyncHandler(async (req, res) => {
  const readable = await readableDocumentTypes(req.user, READ_PERMISSIONS.documentRecord);
  const doc = await DocumentService.getDocumentById(Number(req.params.id));
  if (!doc) throw new NotFoundError(`سند با شناسه ${req.params.id} یافت نشد`);
  assertDocumentTypeReadable(readable, doc.type);
  res.json({ data: await documentLineStock(orm, Number(req.params.id)) });
}));

// v12 evaluation: the lines under the list price of the document's day; a notice only, nothing waits for it
router.get('/documents/:id/under-list-price', authorizePermission(...READ_PERMISSIONS.documentUnderList), validate(paramsDocIdSchema), asyncHandler(async (req, res) => {
  const readable = await readableDocumentTypes(req.user, READ_PERMISSIONS.documentRecord);
  const doc = await DocumentService.getDocumentById(Number(req.params.id));
  if (!doc) throw new NotFoundError(`سند با شناسه ${req.params.id} یافت نشد`);
  assertDocumentTypeReadable(readable, doc.type);
  res.json(await documentUnderList(orm, Number(req.params.id)));
}));

// v9.0.125 (TD-541 / TD-771): نهایی‌سازی همان مجوز ثبت قطعی همان نوع سند را می‌خواهد (پیش‌تر «ویرایش فاکتورها» بس بود و
// فروشنده پیش‌فاکتوری را که خودش قطعی نمی‌توانست ثبت کند از این مسیر قطعی می‌کرد)
router.put('/documents/:id/finalize', authorizePermission('documents.finalize', 'warehouse.in', 'warehouse.out'), idempotency({ scope: 'documents' }), validate(finalizeDocumentSchema), asyncHandler(async (req, res) => {
  const docId = Number(req.params.id);
  const { vatAmount, vatPercent, exchangeRate, donatedItemIds } = req.body || {};
  const user = sessionUserLabel(req.user);
  const beforeDoc = await DocumentService.getDocumentById(docId);
  if (!beforeDoc) {
    throw new NotFoundError('سند مورد نظر یافت نشد.');
  }
  // نوع سند پس از ثبت عوض نمی‌شود، پس مجوز پیش از تراکنش سنجیده می‌شود
  const storedType = String(beforeDoc.type ?? '');
  await assertMayRecordDocument(req.user, permissionToFinalizeDocument(storedType), `قطعی کردن ${docTypeTitles[storedType] ?? 'سند'}`);

  const parsedVatAmount = vatAmount !== undefined && vatAmount !== null ? Number(vatAmount) : undefined;
  const parsedVatPercent = vatPercent !== undefined && vatPercent !== null ? Number(vatPercent) : undefined;

  const allowBackdate = await userHasRoleOrPermission(req.user, BACKDATE_PERMISSION);
  // v11 phase 6.1p (C2, ت۵۲-۴): a document in its approval workflow is finalized only from the inbox (409
  // DOCUMENT_IN_WORKFLOW). Before (v9.0.39, TD-446), finalizing here closed the running instance and skipped its steps.
  // A document already final stays an idempotent 200 (finalizeDocument changes nothing).
  const documentLabel = `${docTypeTitles[beforeDoc.status === 'proforma' ? 'proforma' : storedType] ?? 'سند'} «${beforeDoc.refNumber || docId}»`;
  await idempotentTransaction(async (tx) => {
    if (beforeDoc.status !== 'final') await assertDocumentWorkflowClosed(tx, docId, documentLabel);
    const change = await DocumentService.finalizeDocument(docId, user, tx, {
      vatAmount: !isNaN(Number(parsedVatAmount)) ? parsedVatAmount : undefined,
      vatPercent: !isNaN(Number(parsedVatPercent)) ? parsedVatPercent : undefined,
      exchangeRate: exchangeRate !== undefined && exchangeRate !== null ? Number(exchangeRate) : undefined,
      // v8.0.4 (TD-257): نهایی‌سازی پیش‌نویسِ با تاریخ پیش از آخرین گردش کالا فقط با مجوز
      allowBackdate,
      donatedItemIds,
      actorId: req.user?.id,
    });
    // V10-2.2 (TD-020): سند دوبل حسابداری به صورت اتمیک درون تراکنش DocumentService.finalizeDocument صادر/به‌روزرسانی می‌شود
    // v9.0.337 (TD-785): ردیف ممیزی درون همین تراکنش با سند پیش و پس از نهایی‌سازی؛ سندی که از پیش قطعی بود ردیفی نمی‌گیرد
    if (change) {
      await logActivity({
        req,
        tx,
        action: 'UPDATE',
        entity: 'اسناد انبار',
        entityId: docId,
        description: `نهایی‌سازی و تأیید قطعی سند شماره "${change.after?.refNumber || change.before?.refNumber || docId}" (${change.after?.docType || storedType})`,
        details: documentAuditDetails(change.before, change.after),
      });
    }
  });

  res.json({ success: true });
}));

router.put('/documents/:id', authorizePermission('documents.edit'), idempotency({ scope: 'documents' }), validate(documentUpdateSchema), asyncHandler(async (req, res) => {
  const docId = Number(req.params.id);
  await assertMayLinkLead(req.user, req.body.crmLeadId);
  await assertMayEditDocumentAmounts(req.user, docId);
  // v9.0.323 (TD-776): پیوند پرونده فروش (`crmLeadId`، null = قطع) درون تراکنش ویرایش و زیر قفل پرونده؛ پیش‌تر پس از commit
  // ویرایش، بی قفل و بی قاعده «یک پیش‌فاکتور برای هر پرونده» نوشته می‌شد
  // v9.0.337 (TD-785): ویرایش و ردیف ممیزی‌اش در یک تراکنش، با سند پیش (زیر قفل ردیف) و پس از ویرایش از پایگاه‌داده؛
  // پیش‌تر پس از commit و بی «پیش از»، با نام و یادداشت بدنه درخواست
  const stockWarnings = await idempotentTransaction(async (tx) => {
    const change = await DocumentService.updateDocument(docId, { ...req.body, user: sessionUserLabel(req.user), actorId: req.user?.id }, tx);
    await logActivity({
      req,
      tx,
      action: 'UPDATE',
      entity: 'اسناد انبار / پیش‌فاکتور',
      entityId: docId,
      description: `ویرایش پیش‌فاکتور/سند شماره "${change.after?.refNumber ?? docId}"`,
      details: documentAuditDetails(change.before, change.after),
    });
    // v10.0.86 (TD-1138، ت۱۴): همان هشدار کمبود ثبت
    return proformaStockWarnings(tx, docId);
  });

  res.json({ success: true, docId, stockWarnings });
}));

router.put('/documents/:id/notes', authorizePermission('documents.edit'), idempotency({ scope: 'documents' }), validate(updateDocumentNotesSchema), asyncHandler(async (req, res) => {
  const docId = Number(req.params.id);
  const { notes, version } = req.body;
  // v9.0.337 (TD-785): یادداشت (حتی سند قطعی) فقط همراه ردیف ممیزی پیش و پس در همان تراکنش عوض می‌شود
  await idempotentTransaction(async (tx) => {
    const change = await DocumentService.updateDocumentNotes(docId, notes, tx, version);
    await logActivity({
      req,
      tx,
      action: 'UPDATE',
      entity: 'اسناد انبار',
      entityId: docId,
      description: `ویرایش یادداشت سند شماره "${change.after?.refNumber ?? docId}"`,
      details: documentAuditDetails(change.before, change.after),
    });
  });
  res.json({ success: true });
}));

// v12 (full review fixes, package 11): a recorded invoice or proforma is put on a production project or taken off it; no
// amount, stock or voucher changes, so a final one takes it too
router.put('/documents/:id/project', authorizePermission('documents.edit'), idempotency({ scope: 'documents' }), validate(updateDocumentProjectSchema), asyncHandler(async (req, res) => {
  const docId = Number(req.params.id);
  const { version } = req.body;
  const projectId = documentProjectInput(req.body.projectId) ?? null;
  const after = await idempotentTransaction(async (tx) => {
    const change = await updateDocumentProject(tx, docId, projectId, version);
    if (change.after && change.before?.projectId !== change.after.projectId) {
      await logActivity({
        req,
        tx,
        action: 'UPDATE',
        entity: 'اسناد انبار / پیش‌فاکتور',
        entityId: docId,
        description: change.after.projectId ? `وصل کردن سند شماره "${change.after.refNumber}" به پروژه` : `جدا کردن سند شماره "${change.after.refNumber}" از پروژه`,
        details: documentAuditDetails(change.before, change.after),
      });
    }
    return change.after;
  });
  res.json({ success: true, projectId: after?.projectId ?? null, version: after?.version ?? null });
}));

// v12 (full review fixes, package 11): the payment due day of a recorded sales or purchase document is set, moved or taken off;
// no amount, stock or voucher changes, so a final one takes it too
router.put('/documents/:id/due-date', authorizePermission('documents.edit'), idempotency({ scope: 'documents' }), validate(updateDocumentDueDateSchema), asyncHandler(async (req, res) => {
  const docId = Number(req.params.id);
  const dueDate = documentDueDateInput(req.body.dueDate) ?? null;
  const after = await idempotentTransaction(async (tx) => {
    const change = await updateDocumentDueDate(tx, docId, dueDate, req.body.version);
    if (change.after && change.before?.dueDate !== change.after.dueDate) {
      await logActivity({
        req,
        tx,
        action: 'UPDATE',
        entity: 'اسناد انبار / پیش‌فاکتور',
        entityId: docId,
        description: change.after.dueDate ? `ثبت مهلت پرداخت سند شماره "${change.after.refNumber}"` : `برداشتن مهلت پرداخت سند شماره "${change.after.refNumber}"`,
        details: documentAuditDetails(change.before, change.after),
      });
    }
    return change.after;
  });
  res.json({ success: true, dueDate: after?.dueDate ?? null, version: after?.version ?? null });
}));

// v12: the paper invoice number of a recorded sales document is written, changed or taken off; a final one takes it too
router.put('/documents/:id/paper-number', authorizePermission('documents.edit'), idempotency({ scope: 'documents' }), validate(updateDocumentPaperNumberSchema), asyncHandler(async (req, res) => {
  const docId = Number(req.params.id);
  const after = await idempotentTransaction(async (tx) => {
    const change = await updateDocumentPaperNumber(tx, docId, req.body.paperNumber, req.body.version);
    if (change.after && change.before?.paperNumber !== change.after.paperNumber) {
      await logActivity({
        req,
        tx,
        action: 'UPDATE',
        entity: 'اسناد انبار / پیش‌فاکتور',
        entityId: docId,
        description: change.after.paperNumber ? `ثبت شماره فاکتور کاغذی سند شماره "${change.after.refNumber}"` : `برداشتن شماره فاکتور کاغذی سند شماره "${change.after.refNumber}"`,
        details: documentAuditDetails(change.before, change.after),
      });
    }
    return change.after;
  });
  res.json({ success: true, paperNumber: after?.paperNumber ?? null, version: after?.version ?? null });
}));

// v12: the seller of a recorded sales document is named, changed or taken off; a final one takes it too
router.put('/documents/:id/seller', authorizePermission('documents.edit'), idempotency({ scope: 'documents' }), validate(updateDocumentSellerSchema), asyncHandler(async (req, res) => {
  const docId = Number(req.params.id);
  const after = await idempotentTransaction(async (tx) => {
    const change = await updateDocumentSeller(tx, docId, req.body.sellerPersonnelId, req.body.version);
    if (change.after && change.before?.sellerPersonnelId !== change.after.sellerPersonnelId) {
      await logActivity({
        req,
        tx,
        action: 'UPDATE',
        entity: 'اسناد انبار / پیش‌فاکتور',
        entityId: docId,
        description: change.after.sellerPersonnelId ? `ثبت فروشندهٔ سند شماره "${change.after.refNumber}"` : `برداشتن فروشندهٔ سند شماره "${change.after.refNumber}"`,
        details: documentAuditDetails(change.before, change.after),
      });
    }
    return change.after;
  });
  res.json({ success: true, sellerPersonnelId: after?.sellerPersonnelId ?? null, version: after?.version ?? null });
}));

// v12 evaluation: the last day an open proforma holds its goods is set, moved or taken off, also while it is in review
router.put('/documents/:id/valid-until', authorizePermission('documents.edit'), idempotency({ scope: 'documents' }), validate(updateDocumentValidUntilSchema), asyncHandler(async (req, res) => {
  const docId = Number(req.params.id);
  const validUntil = validUntilInput(req.body.validUntil) ?? null;
  const { after, warnings } = await idempotentTransaction(async (tx) => {
    const change = await updateDocumentValidUntil(tx, docId, validUntil, req.body.version);
    if (change.after && change.before?.validUntil !== change.after.validUntil) {
      await logActivity({
        req,
        tx,
        action: 'UPDATE',
        entity: 'اسناد انبار / پیش‌فاکتور',
        entityId: docId,
        description: change.after.validUntil ? `ثبت «معتبر تا» برای پیش‌فاکتور شماره "${change.after.refNumber}"` : `برداشتن «معتبر تا» از پیش‌فاکتور شماره "${change.after.refNumber}"`,
        details: documentAuditDetails(change.before, change.after),
      });
    }
    return change;
  });
  res.json({ success: true, validUntil: after?.validUntil ?? null, version: after?.version ?? null, ...(warnings.length > 0 ? { warnings } : {}) });
}));

const cancelProformaSchema = paramsIdSchema.extend({ body: z.object({ version: recordVersionInput }).strict() });

// v12 evaluation: a seller cancels an open proforma of their own; another colleague's needs «حذف فاکتور»
router.post('/documents/:id/cancel-proforma', authorizePermission(...PROFORMA_CANCEL_PERMISSIONS), idempotency({ scope: 'documents' }), validate(cancelProformaSchema), asyncHandler(async (req, res) => {
  const docId = Number(req.params.id);
  const mayCancelAny = await can(req.user, INVOICE_VOID_PERMISSION);
  const { refNumber } = await idempotentTransaction(async (tx) => {
    if (!mayCancelAny && !(await isOwnProforma(tx, docId, req.user?.id))) {
      throw new ForbiddenError(`این پیش‌فاکتور را همکار دیگری ثبت کرده است. ${permissionRequiredMessage([INVOICE_VOID_PERMISSION])}`, { permissions: [INVOICE_VOID_PERMISSION] }, 'PROFORMA_CANCEL_NOT_OWN');
    }
    return cancelOpenProforma(tx, docId, {
      userId: req.user?.id, username: req.user?.username, userFullName: req.user?.full_name, ipAddress: extractClientIp(req),
    }, 'لغو پیش‌فاکتور باز', { version: req.body.version });
  });
  res.json({ success: true, refNumber });
}));

// v12 request 23: marks a final sales invoice «منتظر تأیید» or approves it; its amounts, stock and voucher stay as they are
router.put('/documents/:id/approval', authorizePermission(SALES_FINALIZE_PERMISSION), idempotency({ scope: 'documents' }), validate(invoiceApprovalSchema), asyncHandler(async (req, res) => {
  const { version, awaiting, text } = req.body;
  const actor = { req, userId: req.user?.id, username: req.user?.username, userFullName: req.user?.full_name };
  res.json({ success: true, ...await idempotentTransaction(tx => setInvoiceAwaiting(tx, Number(req.params.id), { awaiting, text }, actor, version)) });
}));

// V10-5.1: enforce documents.delete — مطابق ماتریس سید‌شده (admin همیشه عبور می‌کند). v11 phase 6.1j (S7): an invoice,
// proforma or return asks «حذف فاکتور», a stock document «باطل کردن سند انبار» (`documentVoidPermission`)
router.delete('/documents/:id', authorizePermission(INVOICE_VOID_PERMISSION, STOCK_DOCUMENT_VOID_PERMISSION), idempotency({ scope: 'documents' }), validate(paramsIdSchema), asyncHandler(async (req, res) => {
  const docId = Number(req.params.id);
  const beforeDoc = await DocumentService.getDocumentById(docId);
  if (!beforeDoc) {
    throw new NotFoundError('سند یافت نشد.');
  }
  const voidPermission = documentVoidPermission(String(beforeDoc.type));
  if (!(await can(req.user, voidPermission))) {
    throw new ForbiddenError(permissionRequiredMessage([voidPermission]), { permissions: [voidPermission] }, 'DOCUMENT_VOID_NOT_ALLOWED');
  }

  // فیلد قدیمی `name` در payload توکن‌های فعلی وجود ندارد؛ برای حفظ رفتار fallback نگه داشته شده است
  const sessionUser: (AuthUserPayload & { name?: string }) | undefined = req.user;
  const currentUser = sessionUser?.username || sessionUser?.name || 'system';
  // v9.0.12 (TD-423): پرونده فروش سند در همان تراکنش ابطال، پیش از قفل کالاها و سند، آزاد می‌شود و «فروش موفق» برمی‌گردد
  // (در خود سرویس ابطال تا ابطال فاکتور سفارش آنلاین هم همان کار را بکند)
  // v9.0.337 (TD-785): تنها ردیف ممیزی ابطال را سرویس درون همین تراکنش با سند پیش از ابطال می‌نویسد (پیش‌تر ردیف دومی
  // پس از commit از این مسیر)؛ آزاد شدن پرونده فروش به شرح همان ردیف می‌رود
  await idempotentTransaction(async (tx) => {
    await DocumentService.deleteDocument(docId, currentUser, tx, {
      actor: { userId: req.user?.id, username: req.user?.username, userFullName: req.user?.full_name, ipAddress: extractClientIp(req) },
    });
  });

  res.json({ success: true });
}));

export default router;
