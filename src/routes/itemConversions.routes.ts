import { Router } from 'express';
import { z } from 'zod';
import { CONVERSION_MAX_LINES, CONVERSION_PERMISSIONS, CONVERSION_SIDE_TITLES, type ConversionInput, type ConversionSide } from '../lib/documents/itemConversion.js';
import { fin } from '../lib/financialDecimal.js';
import { formatPersianNumber } from '../utils/persianNumber.js';
import { actorDisplayName } from '../lib/auth/actorDisplayName.js';
import { READ_PERMISSIONS } from '../lib/recordReadPermissions.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticateToken } from '../middleware/auth.js';
import { authorizePermission, can, userHasRoleOrPermission } from '../middleware/authorize.js';
import { idempotency } from '../middleware/idempotency.js';
import { decimalInput, enteredUnitFields, storageDateParam, validate } from '../middleware/validate.js';
import { ItemConversionService } from '../services/documents/itemConversion/itemConversion.service.js';
import { BACKDATE_PERMISSION } from '../services/inventory/stockMovementDate.js';

const router = Router();

const positive = (label: string) => decimalInput(label)
  .refine(v => v !== undefined, { message: `${label} خالی است` })
  .refine(v => v === undefined || fin(v).isPositive(), { message: `${label} باید بزرگ‌تر از صفر باشد` });

const line = z.object({
  itemId: z.coerce.number({ error: 'کالای هر ردیف را انتخاب کنید' }).int().positive('کالای هر ردیف را انتخاب کنید'),
  quantity: positive('تعداد'),
  location: z.string().max(100).nullable().optional(),
  ...enteredUnitFields,
});

const lines = <T extends z.ZodTypeAny>(side: ConversionSide, shape: T) => z.array(shape, { error: `بخش «${CONVERSION_SIDE_TITLES[side]}» خالی است` })
  .min(1, `بخش «${CONVERSION_SIDE_TITLES[side]}» خالی است؛ دست‌کم یک کالا بنویسید`)
  .max(CONVERSION_MAX_LINES, `هر بخش تبدیل حداکثر ${formatPersianNumber(CONVERSION_MAX_LINES, 0)} ردیف دارد`);

export const recordConversionSchema = z.object({
  body: z.object({
    date: storageDateParam,
    refNumber: z.string().trim().max(60).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    extraCost: decimalInput('هزینهٔ جانبی').refine(v => v === undefined || !fin(v).isNegative(), { message: 'هزینهٔ جانبی نمی‌تواند منفی باشد' }).optional(),
    consumed: lines('out', line),
    made: lines('in', line.extend({ share: decimalInput('سهم بها').nullable().optional() })),
  }),
});

// v12: a conversion takes goods out and brings goods in, so it asks for both keys; the backdate key comes from the role only
router.post(
  '/documents/conversions',
  authenticateToken,
  authorizePermission(CONVERSION_PERMISSIONS.out),
  authorizePermission(CONVERSION_PERMISSIONS.in),
  idempotency({ scope: 'documents' }),
  validate(recordConversionSchema),
  asyncHandler(async (req, res) => {
    const username = actorDisplayName(req.user, 'مدیر سیستم');
    const { totalCost, ...recorded } = await ItemConversionService.record(req.body as ConversionInput, {
      userId: req.user?.id,
      username,
      allowBackdate: await userHasRoleOrPermission(req.user, BACKDATE_PERMISSION),
      audit: { req, userId: req.user?.id, username: req.user?.username, userFullName: username },
    });
    res.json({ success: true, ...recorded, ...(await can(req.user, ...READ_PERMISSIONS.documentCosts) ? { totalCost } : {}) });
  }),
);

export default router;
