import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';
import { normalizeTreasuryCurrency, TREASURY_CURRENCIES } from './treasuryCurrency.js';

/**
 * v12: rial money on a foreign balance. A receipt or payment of a rial account can settle what a customer or supplier owes
 * (or is owed) in a foreign currency, at the rate the two sides agreed. The bank row stays in rials; the row keeps the
 * currency, the rate and the units they come to, and its parts on documents are in that currency. One rule for the server
 * and the forms.
 */

/** The currencies a rial receipt or payment can settle */
export const SETTLEMENT_CURRENCIES = TREASURY_CURRENCIES.filter(code => code !== 'IRR');

export function isSettlementCurrency(currency: unknown): boolean {
  return (SETTLEMENT_CURRENCIES as readonly unknown[]).includes(normalizeTreasuryCurrency(currency));
}

/** One rial or less for a unit is no rate, as for «نرخ روز آغاز» */
export const isSettlementRate = (rate: DecimalValue | null | undefined): boolean =>
  rate !== null && rate !== undefined && rate !== '' && fin(rate).greaterThan(1);

/** The units a rial amount comes to at this rate, to the four decimals an amount is stored with; zero without a rate */
export function foreignSettlementAmount(rial: DecimalValue, rate: DecimalValue | null | undefined): FinancialDecimal {
  return isSettlementRate(rate) ? fin(rial).divide(rate as DecimalValue, 4) : fin(0);
}

/** The rials that settle these units at this rate, to the rial */
export function rialForSettlement(units: DecimalValue, rate: DecimalValue | null | undefined): FinancialDecimal {
  return isSettlementRate(rate) ? fin(units).multiply(rate as DecimalValue).round(0) : fin(0);
}

export interface SettlingRow {
  amount: DecimalValue;
  currency?: string | null;
  settlementCurrency?: string | null;
  settlementAmount?: DecimalValue | null;
}

/** What a treasury row settles: its own amount and currency, or the units a rial row settles of a foreign balance */
export function settlingSide<Row extends SettlingRow>(row: Row): { currency: string; amount: DecimalValue } {
  if (row.settlementCurrency && row.settlementAmount !== null && row.settlementAmount !== undefined) {
    return { currency: row.settlementCurrency, amount: row.settlementAmount };
  }
  return { currency: row.currency || 'IRR', amount: row.amount };
}

/** Whether a rial row settles a foreign balance; such a row is put on documents in parts, never linked to one directly */
export const settlesForeignBalance = (row: { settlementCurrency?: string | null }): boolean => Boolean(row.settlementCurrency);
