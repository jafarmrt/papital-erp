import { z } from 'zod';
import { decimalInput } from '../../middleware/validate.js';
import { FIXED_ASSET_MAX_LIFE_MONTHS, FIXED_ASSET_TEXT_MAX } from '../../lib/accounting/fixedAssets.js';

/** v12 evaluation: the register of fixed assets, its groups and the monthly depreciation */
const MAX_ID = 2147483647;
const MAX_VOUCHERS = 50;
const id = (message: string) => z.coerce.number().int().positive(message).max(MAX_ID);
const params = z.object({ id: z.string().regex(/^\d{1,9}$/, 'شناسه باید عددی باشد') });
const version = z.number({ error: 'نسخهٔ این ردیف فرستاده نشده است؛ صفحه را تازه کنید.' }).int().positive();
const amount = (label: string) => decimalInput(label).refine((v): v is string => v !== undefined, `${label} الزامی است`);
const text = (message: string) => z.string().trim().min(1, message).max(FIXED_ASSET_TEXT_MAX);
const note = z.string().max(FIXED_ASSET_TEXT_MAX).optional();
const life = z.number({ error: 'عمر مفید را به ماه بنویسید.' }).int().min(1).max(FIXED_ASSET_MAX_LIFE_MONTHS);
const paging = { page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(200).default(25) };
const voucherParts = z.array(z.object({ voucherId: id('سند را انتخاب کنید'), amount: amount('مبلغ از سند') })).max(MAX_VOUCHERS);

export const fixedAssetIdSchema = z.object({ params });

export const fixedAssetListSchema = z.object({
  query: z.object({ status: z.enum(['active', 'disposed']).optional(), groupId: id('گروه نامعتبر است').optional(), search: z.string().max(200).optional(), ...paging }),
});

export const fixedAssetVouchersSchema = z.object({ query: z.object({ kind: z.enum(['purchase', 'sale']).default('purchase'), groupId: id('گروه نامعتبر است').optional() }) });

export const depreciationListSchema = z.object({ query: z.object(paging) });

const groupBody = {
  name: text('نام گروه را بنویسید'), assetAccountId: id('حساب بهای دارایی را انتخاب کنید'), accumulatedAccountId: id('حساب استهلاک انباشته را انتخاب کنید'),
  usefulLifeMonths: life, minCost: amount('کمترین بهای دارایی'), isActive: z.boolean().optional(),
};
export const fixedAssetGroupSchema = z.object({ body: z.object(groupBody) });
export const fixedAssetGroupUpdateSchema = z.object({ params, body: z.object({ ...groupBody, version }) });

export const fixedAssetSchema = z.object({
  body: z.object({
    name: text('نام دارایی را بنویسید'), note, groupId: id('گروه را انتخاب کنید'), purchaseDate: z.string().min(1, 'تاریخ خرید الزامی است').max(20), usefulLifeMonths: life,
    vouchers: voucherParts.optional(),
    opening: z.object({ cost: amount('بهای خرید'), accumulated: amount('استهلاک سال‌های قبل') }).optional(),
  }).refine(body => !(body.opening && body.vouchers?.length), { message: 'دارایی یا به سند خریدش وصل می‌شود یا با بهای اول دوره ثبت می‌شود، نه هر دو.', path: ['vouchers'] }),
});
export const fixedAssetUpdateSchema = z.object({ params, body: z.object({ name: text('نام دارایی را بنویسید'), note, usefulLifeMonths: life, version }) });

export const fixedAssetUndoSchema = z.object({ params, body: z.object({ reason: text('دلیل را بنویسید'), version }) });
export const fixedAssetDisposeSchema = z.object({
  params,
  body: z.object({
    kind: z.enum(['sale', 'retired']), date: z.string().max(20).optional(), reason: text('توضیح را بنویسید'), vouchers: voucherParts.optional(), version,
  }),
});
/** the button sends nothing: what is due is worked out by the server */
export const depreciationMakeSchema = z.object({ body: z.object({}).strict().optional() });
export const depreciationVoidSchema = z.object({ params, body: z.object({ reason: text('دلیل لغو را بنویسید'), includeLater: z.boolean().default(false) }) });
