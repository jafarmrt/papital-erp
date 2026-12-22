import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authorizePermission, can } from '../middleware/authorize.js';
import { ITEM_IMPORT_PERMISSION_KEYS, type ItemImportPermissions } from '../lib/items/itemImportPermissions.js';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { ItemsService } from '../services/items.service.js';
import { logActivity, extractClientIp } from '../lib/auditLogger.js';
import { logger } from '../middleware/logger.js';
import { READ_PERMISSIONS } from '../lib/recordReadPermissions.js';
import { buildItemExcelTemplate } from '../services/items/itemExcelTemplate.js';
import { previewItemsFromExcel } from '../services/items/itemExcelImport.js';
import { idempotency } from '../middleware/idempotency.js';

const router = Router();
router.use(authenticateToken);

const importFile = {
  rows: z.array(z.record(z.string(), z.unknown())).min(1, 'فهرست ردیف‌های فایل اکسل خالی است'),
  typeFilter: z.string().optional(),
  /** v12 full review, package 5: the stock of existing items changes only when the user asked for it */
  applyStock: z.boolean({ message: 'تیک «موجودی کالاهای موجود» خوانده نشد' }).optional(),
  /** the sheet's own number of each row, which the messages name; an empty row of the sheet is not sent */
  rowNumbers: z.array(z.number().int().positive()).optional(),
};

const ROW_NUMBERS_UNREAD = 'شمارهٔ ردیف‌های فایل با ردیف‌ها نمی‌خواند؛ صفحه را تازه کنید و فایل را دوباره بیاورید.';
const numbersFitRows = (b: { rows: unknown[]; rowNumbers?: number[] }) => b.rowNumbers === undefined || b.rowNumbers.length === b.rows.length;

export const unifiedImportPreviewSchema = z.object({
  body: z.object(importFile).refine(numbersFitRows, { message: ROW_NUMBERS_UNREAD, path: ['rowNumbers'] }),
});

const PREVIEW_NEEDED = 'پیش از ثبت باید پیش‌نمایش همین فایل دیده شود؛ صفحه را تازه کنید و فایل را دوباره بیاورید.';
export const unifiedImportSchema = z.object({
  body: z.object({
    ...importFile,
    /** the fingerprint the preview gave each row, in row order: a row that would now do something else is refused */
    previewed: z.array(z.string(), { message: PREVIEW_NEEDED }),
  }).refine(b => b.previewed.length === b.rows.length, { message: PREVIEW_NEEDED, path: ['previewed'] })
    .refine(numbersFitRows, { message: ROW_NUMBERS_UNREAD, path: ['rowNumbers'] }),
});

// v9.0.208 (O8): الگوی ورود اکسل کالا از سرور، بی خواندن کالاها و بی ردیف ممیزی خروجی
router.get('/items/excel-template', authorizePermission(...READ_PERMISSIONS.items), asyncHandler(async (_req, res) => {
  res.json(await buildItemExcelTemplate());
}));

// GET /items/unified-export
router.get('/items/unified-export', authorizePermission('products.view'), asyncHandler(async (req, res) => {
  try {
    const typeFilter = req.query.type as string;
    const result = await ItemsService.processUnifiedExport(typeFilter);
    await logActivity({
      userId: req.user?.id,
      username: req.user?.username || 'user',
      userFullName: req.user?.fullName || '',
      action: 'EXPORT',
      entity: 'کالاها_و_محصولات',
      description: `استخراج خروجی اکسل کالاها و خدمات (فیلتر: ${typeFilter || 'همه'}) شامل ${result?.rows?.length || 0} ردیف`,
      ipAddress: extractClientIp(req)
    });
    res.json(result);
  } catch (err) {
    logger.error({ message: 'Error exporting items', error: err });
    throw err;
  }
}));

/** v9.0.154 (TD-648، تصمیم ت۲ الف): مجوز هر بخش ورود اکسل، از نقش کاربر (هرگز از بدنه درخواست) */
async function itemImportPermissionsOf(user: { role?: string } | undefined): Promise<ItemImportPermissions> {
  const keys = ITEM_IMPORT_PERMISSION_KEYS;
  return {
    createItems: await can(user, keys.createItems),
    editItems: await can(user, keys.editItems),
    editPrices: await can(user, keys.editPrices),
    stockIn: await can(user, keys.stockIn),
    countStock: await can(user, keys.countStock),
  };
}

// POST /items/unified-import/preview: v12 full review, package 5: what each row would do («از … به …»); nothing is written
router.post('/items/unified-import/preview', authorizePermission('products.create', 'products.edit'), validate(unifiedImportPreviewSchema), asyncHandler(async (req, res) => {
  const { rows, typeFilter, applyStock, rowNumbers } = req.body;
  res.json(await previewItemsFromExcel(rows, typeFilter, await itemImportPermissionsOf(req.user), { applyStock, rowNumbers }));
}));

// POST /items/unified-import
router.post('/items/unified-import', authorizePermission('products.create', 'products.edit'), idempotency({ scope: 'items' }), validate(unifiedImportSchema), asyncHandler(async (req, res) => {
  try {
    const { rows, typeFilter, applyStock, previewed, rowNumbers } = req.body;
    // v9.0.158 (TD-655): ممیزی هر کالا و جمع‌بندی ورود درون تراکنش سرویس نوشته می‌شود
    const actor = { id: req.user?.id, username: req.user?.username, full_name: req.user?.full_name, ipAddress: extractClientIp(req) };
    const result = await ItemsService.processUnifiedImport(rows, typeFilter, { user: actor }, await itemImportPermissionsOf(req.user), { applyStock, previewed, rowNumbers });
    res.json(result);
  } catch (err) {
    logger.error({ message: 'Error in unified import', error: err });
    throw err;
  }
}));

export default router;
