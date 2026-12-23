import { z } from 'zod';
import { decimalInput, numericIdString, storageDateParam } from '../middleware/validate.js';
import { DOCUMENT_VERSION_REQUIRED } from '../lib/documents/documentVersion.js';
import { PURCHASE_COST_BASES } from '../lib/documents/purchaseCost.js';
import { fin } from '../lib/financialDecimal.js';
import { TREASURY_CURRENCIES, normalizeTreasuryCurrency } from '../lib/treasury/treasuryCurrency.js';

/** v12: the bodies of the purchase price corrections and of the costs beside the price (`purchaseCorrections.routes.ts`) */
const price = (label: string) => decimalInput(label)
  .refine(v => v !== undefined, { message: `${label} خالی است` })
  .refine(v => v === undefined || !fin(v).isNegative(), { message: `${label} نمی‌تواند منفی باشد` });

export const documentIdParams = z.object({ id: numericIdString });

const version = z.coerce.number({ error: DOCUMENT_VERSION_REQUIRED }).int(DOCUMENT_VERSION_REQUIRED).positive(DOCUMENT_VERSION_REQUIRED);

const correctionBody = z.object({
  version,
  date: storageDateParam,
  lines: z.array(z.object({
    documentItemId: z.coerce.number().int().positive(),
    unitPrice: price('قیمت واحد'),
    discount: price('تخفیف'),
    donated: z.boolean().optional(),
  })).min(1, 'هیچ ردیفی برای اصلاح فرستاده نشده است').max(500),
});

export const correctionSheetSchema = z.object({ params: documentIdParams });

/** the preview needs no reason yet */
export const previewCorrectionSchema = z.object({ params: documentIdParams, body: correctionBody.extend({ reason: z.string().trim().max(500).default('') }) });

const costBody = z.object({
  version,
  date: storageDateParam,
  title: z.string({ error: 'بنویسید هزینه برای چه بوده است' }).trim().min(2, 'بنویسید هزینه برای چه بوده است (مثل کرایهٔ حمل)').max(120),
  partyId: z.coerce.number({ error: 'طرف حساب هزینه را انتخاب کنید' }).int().positive('طرف حساب هزینه را انتخاب کنید'),
  amount: price('مبلغ هزینه').refine(v => v === undefined || fin(v).isPositive(), { message: 'مبلغ هزینه باید بیشتر از صفر باشد' }),
  currency: z.preprocess(normalizeTreasuryCurrency, z.enum(TREASURY_CURRENCIES, { error: 'ارز هزینه را انتخاب کنید' })),
  exchangeRate: decimalInput('نرخ ارز').optional(),
  basis: z.enum(PURCHASE_COST_BASES, { error: 'شیوهٔ پخش هزینه را انتخاب کنید' }),
  note: z.string().trim().max(500).optional(),
}).superRefine((cost, ctx) => {
  if (cost.currency === 'IRR') {
    if (cost.amount && !fin(cost.amount).equals(fin(cost.amount).round(0))) ctx.addIssue({ code: 'custom', path: ['amount'], message: 'مبلغ ریالی هزینه اعشار ندارد' });
  } else if (!cost.exchangeRate || !fin(cost.exchangeRate).isPositive()) {
    ctx.addIssue({ code: 'custom', path: ['exchangeRate'], message: 'نرخ ارز هزینه را بنویسید' });
  }
});

export const recordCostSchema = z.object({ params: documentIdParams, body: costBody });

export const cancelCostSchema = z.object({
  params: documentIdParams.extend({ costId: numericIdString }),
  body: z.object({ version, date: storageDateParam, reason: z.string({ error: 'دلیل لغو را بنویسید' }).trim().min(3, 'دلیل لغو را بنویسید').max(500) }),
});

export const recordCorrectionSchema = z.object({
  params: documentIdParams,
  body: correctionBody.extend({ reason: z.string({ error: 'دلیل اصلاح را بنویسید' }).trim().min(3, 'دلیل اصلاح را بنویسید').max(500) }),
});
