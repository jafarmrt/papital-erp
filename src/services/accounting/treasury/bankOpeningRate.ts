import { ValidationError } from '../../../errors/customErrors.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { isForeignTreasuryCurrency, OPENING_RATE_REQUIRED_MESSAGE } from '../../../lib/treasury/openingRate.js';

/**
 * v12: the opening rate of a foreign treasury account («نرخ روز آغاز», `bank_accounts.opening_exchange_rate`, rials for one
 * unit on the account's start date). The opening voucher and every later change of the opening balance carry it, so the
 * balance has its rial value in the books. Before, their rows were stored at rate 1 and 1,000 dollars counted as 1,000
 * rials in every rial report.
 */

export interface OpeningBank {
  id: number;
  title: string;
  code: string | null;
  currency: string | null;
  accountId: number | null;
}

/** The rate to store: null for a rial account and for a value that is no rate (empty, 1 rial or less) */
export function openingRateToStore(currency: string | null | undefined, rate: DecimalValue | null | undefined): FinancialDecimal | null {
  if (!isForeignTreasuryCurrency(currency) || rate === null || rate === undefined || rate === '') return null;
  const value = fin(rate).round(4);
  return value.greaterThan(1) ? value : null;
}

/** The rate of the opening rows: 1 in rials; a foreign account without one is refused (422 `BANK_OPENING_RATE_REQUIRED`) */
export function requireOpeningRate(bank: { title: string; currency: string | null; openingExchangeRate: DecimalValue | null }): FinancialDecimal {
  if (!isForeignTreasuryCurrency(bank.currency)) return fin(1);
  const rate = openingRateToStore(bank.currency, bank.openingExchangeRate);
  if (rate) return rate;
  throw new ValidationError(`${OPENING_RATE_REQUIRED_MESSAGE} (حساب «${bank.title}»)`, { currency: bank.currency }, 'BANK_OPENING_RATE_REQUIRED');
}

/** Both sides of a move of the opening balance at one rate: the account's row and the opening capital's row opposite it */
export function openingRows(input: {
  bank: OpeningBank & { accountId: number };
  capitalAccountId: number;
  /** positive raises the balance (debit of the account) */
  amount: FinancialDecimal;
  rate: FinancialDecimal;
  bankDescription: string;
  capitalDescription: string;
}) {
  const { bank, amount, rate } = input;
  const value = amount.abs();
  const zero = fin(0);
  const debitBank = amount.isPositive();
  const currency = (bank.currency || 'IRR').toUpperCase();
  return [
    {
      accountId: bank.accountId, detailedType: 'bank_account', detailedId: bank.id, detailedName: bank.title,
      debit: debitBank ? value : zero, credit: debitBank ? zero : value, currency, exchangeRate: rate, description: input.bankDescription,
    },
    {
      accountId: input.capitalAccountId, detailedType: 'other', detailedName: 'سرمایه اولیه',
      debit: debitBank ? zero : value, credit: debitBank ? value : zero, currency, exchangeRate: rate, description: input.capitalDescription,
    },
  ];
}
