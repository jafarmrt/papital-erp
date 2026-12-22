import { ValidationError } from '../../../errors/customErrors.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { voucherRowCurrency } from '../../../lib/accounting/voucherCurrencyBalance.js';
import { isForeignTreasuryCurrency, OPENING_RATE_REQUIRED_MESSAGE } from '../../../lib/treasury/openingRate.js';
import { netOf, reportedRate, type OpeningVoucherRow } from '../../../lib/treasury/openingHoldings.js';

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

/**
 * The rows of a draft opening voucher at a new rate, with their accounts, details and descriptions as they are: a row in the
 * account's currency takes the rate, and rows typed in rials opposite it (an older draft) share its new rial value in the
 * proportions they had.
 */
export function rowsAtRate(rows: OpeningVoucherRow[], currency: string | null, rate: FinancialDecimal) {
  const inAccountCurrency = (r: OpeningVoucherRow) => voucherRowCurrency(r.currency) === voucherRowCurrency(currency);
  const rialRows = rows.filter(r => voucherRowCurrency(r.currency) === 'IRR');
  const rialOf = (r: OpeningVoucherRow) => netOf([r]).multiply(inAccountCurrency(r) ? rate : reportedRate(r)).round(0);
  const opposite = rows.filter(r => !rialRows.includes(r)).reduce((sum, r) => sum.subtract(rialOf(r)), fin(0));
  const before = netOf(rialRows);
  const shares = new Map<number, FinancialDecimal>();
  let left = opposite;
  // rial rows that cancel each other hold nothing of the account's value and stay as they are
  for (const r of before.isZero() ? [] : rialRows) {
    const share = r === rialRows[rialRows.length - 1] ? left : netOf([r]).multiply(opposite).divide(before, 0);
    shares.set(r.id, share);
    left = left.subtract(share);
  }
  return rows.flatMap(r => {
    const share = shares.get(r.id);
    if (share?.isZero()) return [];
    return [{
      accountId: r.accountId, detailedType: r.detailedType ?? undefined, detailedId: r.detailedId, detailedName: r.detailedName ?? undefined,
      debit: share ? (share.isPositive() ? share : fin(0)) : r.debit, credit: share ? (share.isPositive() ? fin(0) : share.abs()) : r.credit,
      currency: r.currency ?? undefined, exchangeRate: inAccountCurrency(r) ? rate : r.exchangeRate, description: r.description ?? undefined,
    }];
  });
}
