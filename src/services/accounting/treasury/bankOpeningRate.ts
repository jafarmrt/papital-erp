import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../../db/schema.js';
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

/**
 * What the approved vouchers of each foreign account's opening balance hold: the foreign amount, and its rial value as the
 * rial reports read it. A new rate corrects exactly this part by an adjustment voucher; a draft takes the rate in place.
 */
export async function openingApprovedValues(db: DbExecutor, bankIds: number[]): Promise<Map<number, { amount: FinancialDecimal; rial: FinancialDecimal }>> {
  const values = new Map<number, { amount: FinancialDecimal; rial: FinancialDecimal }>();
  if (bankIds.length === 0) return values;
  const rows = await db.select({
    bankId: journalVoucherItems.detailedId,
    amount: sql<string>`COALESCE(SUM(${journalVoucherItems.debit} - ${journalVoucherItems.credit}), 0)::text`,
    rial: sql<string>`COALESCE(SUM(ROUND((${journalVoucherItems.debit} - ${journalVoucherItems.credit}) * COALESCE(NULLIF(${journalVoucherItems.exchangeRate}, 0), 1), 0)), 0)::text`,
  })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(
      eq(journalVouchers.isDeleted, 0), eq(journalVoucherItems.isDeleted, 0),
      eq(journalVouchers.referenceModule, 'treasury_opening'), ne(journalVouchers.status, 'draft'),
      eq(journalVoucherItems.detailedType, 'bank_account'), inArray(journalVoucherItems.detailedId, bankIds),
    ))
    .groupBy(journalVoucherItems.detailedId);
  for (const r of rows) values.set(Number(r.bankId), { amount: fin(r.amount), rial: fin(r.rial) });
  return values;
}
