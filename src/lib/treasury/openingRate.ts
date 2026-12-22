import { normalizeTreasuryCurrency } from './treasuryCurrency';

/**
 * v12: «نرخ روز آغاز» of a foreign treasury account, rials for one unit of its currency on the account's start date, shared
 * by the server and the account form. A foreign opening balance needs it; a rial account never has one. One rial or less
 * is no rate: before this field the opening voucher was stored at rate 1.
 */
export function isForeignTreasuryCurrency(currency: unknown): boolean {
  return normalizeTreasuryCurrency(currency ?? '') !== 'IRR';
}

export function isOpeningRate(rate: unknown): boolean {
  return Number(rate) > 1;
}

/** Shown under the rate field before saving and in the server's 422 `BANK_OPENING_RATE_REQUIRED` */
export const OPENING_RATE_REQUIRED_MESSAGE = 'برای موجودی اولیهٔ حساب ارزی، نرخ روز آغاز (ریال برای هر واحد ارز) را وارد کنید.';
