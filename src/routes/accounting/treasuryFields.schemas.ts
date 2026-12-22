import { z } from 'zod';
import { decimalInput } from '../../middleware/validate.js';
import { TREASURY_CURRENCIES, normalizeTreasuryCurrency } from '../../lib/treasury/treasuryCurrency.js';

/**
 * The amount, rate and currency fields of the treasury schemas (`accounting.schemas.ts`).
 *
 * v9.0.101 (TD-514، B04-18): مبلغ، مانده اول دوره و نرخ تسعیر خزانه و چک با `decimalInput` (رقم فارسی، «٫» و جداکننده
 * هزارگان پذیرفته؛ متن ← پیام فارسی)، نه `z.coerce.number()` که «۲۵۰۰۰۰۰» و «2,500,000» را با پیام انگلیسی NaN رد می‌کرد.
 * ارز از فهرست `TREASURY_CURRENCIES` (کد کوچک بزرگ می‌شود؛ خالی و «ریال» ← IRR).
 */
export const positiveTreasuryAmount = (label: string, positiveMessage: string) => decimalInput(label)
  .refine(v => v !== undefined, `${label} الزامی است`)
  .refine(v => v === undefined || Number(v) > 0, positiveMessage);

export const optionalPositiveRate = decimalInput('نرخ تسعیر').optional()
  .refine(v => v === undefined || Number(v) > 0, 'نرخ تسعیر باید بزرگتر از صفر باشد');

/** v12: «نرخ روز آغاز» of a foreign account; the service says when it is missing (422 `BANK_OPENING_RATE_REQUIRED`), null clears it */
export const openingRate = decimalInput('نرخ روز آغاز').nullable().optional()
  .refine(v => v === undefined || v === null || Number(v) >= 0, 'نرخ روز آغاز نمی‌تواند منفی باشد');

export const treasuryCurrency = z.preprocess(
  normalizeTreasuryCurrency,
  z.enum(TREASURY_CURRENCIES, { message: 'ارز پشتیبانی نمی‌شود؛ یکی از ریال، دلار، یورو، درهم یا پوند را انتخاب کنید' }),
);

/** v12: the foreign currency a rial receipt or payment settles; `readForeignSettlement` answers a missing or unknown one by name */
export const settlementCurrency = z.preprocess(normalizeTreasuryCurrency, z.string().max(10)).nullable().optional();
