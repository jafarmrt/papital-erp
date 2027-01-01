import { z } from 'zod';
import { storageDateParam } from '../middleware/validate.js';
import { correctionReason, documentIdParams, nonNegativePrice, seenVersion } from './purchaseCorrections.schemas.js';

/** v12 request 9: the bodies of the price corrections of a sales invoice (`salesCorrections.routes.ts`) */
const correctionBody = z.object({
  version: seenVersion,
  date: storageDateParam,
  lines: z.array(z.object({
    documentItemId: z.coerce.number().int().positive(),
    unitPrice: nonNegativePrice('قیمت واحد'),
    enteredUnit: z.string().trim().max(50).nullish(),
    discount: nonNegativePrice('تخفیف'),
  })).min(1, 'هیچ ردیفی برای اصلاح فرستاده نشده است').max(500),
});

export const salesCorrectionSheetSchema = z.object({ params: documentIdParams });

/** the preview needs no reason yet */
export const previewSalesCorrectionSchema = z.object({ params: documentIdParams, body: correctionBody.extend({ reason: z.string().trim().max(500).default('') }) });

export const recordSalesCorrectionSchema = z.object({ params: documentIdParams, body: correctionBody.extend({ reason: correctionReason }) });
