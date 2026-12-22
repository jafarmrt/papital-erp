import type { BankAccount } from '../../types';
import { normalizeTreasuryCurrency, sameTreasuryCurrency } from './treasuryCurrency';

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

/**
 * The approved part of an account's opening balance that saving this rate corrects by draft adjustments (`applyOpeningRate`),
 * or null when saving writes none: every approved day is at the rate already, or the stored rate waits in drafts. Vouchers
 * in the currency the account had before stay as they are.
 */
export function openingToCorrect(bank: BankAccount | null, currency: string, rate: number): BankAccount['openingApproved'] {
  const approved = bank?.openingApproved;
  if (!bank || !approved || !isOpeningRate(rate) || !sameTreasuryCurrency(currency, bank.currency)) return null;
  if (rate === bank.openingExchangeRate && approved.atStoredRate) return null;
  return approved.rates.some(held => held !== rate) ? approved : null;
}
