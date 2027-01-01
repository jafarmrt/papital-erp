import { z } from 'zod';
import { decimalInput, numericIdString, storageDateParam } from '../middleware/validate.js';
import { DOCUMENT_VERSION_REQUIRED } from '../lib/documents/documentVersion.js';
import { PURCHASE_COST_BASES } from '../lib/documents/purchaseCost.js';
import { fin } from '../lib/financialDecimal.js';
import { recordVersionInput } from '../lib/recordVersion.js';
import { TREASURY_CURRENCIES, normalizeTreasuryCurrency } from '../lib/treasury/treasuryCurrency.js';

/** v12: the bodies of the purchase price corrections and of the costs beside the price (`purchaseCorrections.routes.ts`) */

export const nonNegativePrice = (label: string) => decimalInput(label)
  .refine(v => v !== undefined, { message: `${label} خالی است` })
  .refine(v => v === undefined || !fin(v).isNegative(), { message: `${label} نمی‌تواند منفی باشد` });

export const documentIdParams = z.object({ id: numericIdString });

export const seenVersion = z.coerce.number({ error: DOCUMENT_VERSION_REQUIRED }).int(DOCUMENT_VERSION_REQUIRED).positive(DOCUMENT_VERSION_REQUIRED);

export const correctionReason = z.string({ error: 'دلیل اصلاح را بنویسید' }).trim().min(3, 'دلیل اصلاح را بنویسید').max(500);

const correctionBody = z.object({
  version: seenVersion,
  date: storageDateParam,
  lines: z.array(z.object({
    documentItemId: z.coerce.number().int().positive(),
    unitPrice: nonNegativePrice('قیمت واحد'),
    discount: nonNegativePrice('تخفیف'),
    enteredUnit: z.string().trim().max(50).nullish(),
    donated: z.boolean().optional(),
  })).min(1, 'هیچ ردیفی برای اصلاح فرستاده نشده است').max(500),
});

export const correctionSheetSchema = z.object({ params: documentIdParams });

/** the preview needs no reason yet */
export const previewCorrectionSchema = z.object({ params: documentIdParams, body: correctionBody.extend({ reason: z.string().trim().max(500).default('') }) });

const costBody = z.object({
  version: seenVersion,
  date: storageDateParam,
  title: z.string({ error: 'بنویسید هزینه برای چه بوده است' }).trim().min(2, 'بنویسید هزینه برای چه بوده است (مثل کرایهٔ حمل)').max(120),
  partyId: z.coerce.number({ error: 'طرف حساب هزینه را انتخاب کنید' }).int().positive('طرف حساب هزینه را انتخاب کنید'),
  amount: nonNegativePrice('مبلغ هزینه').refine(v => v === undefined || fin(v).isPositive(), { message: 'مبلغ هزینه باید بیشتر از صفر باشد' }),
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
  body: z.object({ version: seenVersion, date: storageDateParam, reason: z.string({ error: 'دلیل لغو را بنویسید' }).trim().min(3, 'دلیل لغو را بنویسید').max(500) }),
});

export const recordCorrectionSchema = z.object({
  params: documentIdParams,
  body: correctionBody.extend({ reason: correctionReason }),
});

/** v12: another price of the opening stock of an item; the version is the one of the item */
const openingBody = z.object({
  version: recordVersionInput,
  date: storageDateParam,
  lines: z.array(z.object({
    transactionId: z.coerce.number().int().positive(),
    unitPrice: nonNegativePrice('قیمت واحد').refine(v => v === undefined || fin(v).isPositive(), { message: 'قیمت واحد باید بیشتر از صفر باشد' }),
  })).min(1, 'هیچ ردیفی برای اصلاح فرستاده نشده است').max(500),
});

export const openingSheetSchema = correctionSheetSchema;

/** the preview needs no reason yet */
export const previewOpeningSchema = z.object({ params: documentIdParams, body: openingBody.extend({ reason: z.string().trim().max(500).default('') }) });

export const recordOpeningSchema = z.object({ params: documentIdParams, body: openingBody.extend({ reason: correctionReason }) });
