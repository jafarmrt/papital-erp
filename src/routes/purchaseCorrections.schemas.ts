import { z } from 'zod';
import { decimalInput, numericIdString, storageDateParam } from '../middleware/validate.js';
import { DOCUMENT_VERSION_REQUIRED } from '../lib/documents/documentVersion.js';
import { fin } from '../lib/financialDecimal.js';

/** v12: the bodies of the purchase price corrections (`purchaseCorrections.routes.ts`) */
const price = (label: string) => decimalInput(label)
  .refine(v => v !== undefined, { message: `${label} خالی است` })
  .refine(v => v === undefined || !fin(v).isNegative(), { message: `${label} نمی‌تواند منفی باشد` });

export const documentIdParams = z.object({ id: numericIdString });

const correctionBody = z.object({
  version: z.coerce.number({ error: DOCUMENT_VERSION_REQUIRED }).int(DOCUMENT_VERSION_REQUIRED).positive(DOCUMENT_VERSION_REQUIRED),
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

export const recordCorrectionSchema = z.object({
  params: documentIdParams,
  body: correctionBody.extend({ reason: z.string({ error: 'دلیل اصلاح را بنویسید' }).trim().min(3, 'دلیل اصلاح را بنویسید').max(500) }),
});
