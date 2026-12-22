import type { DbExecutor } from '../../../db/drizzle.js';
import { exchangeDifferenceRow, planPartyForeignMove, type ExchangeAccounts } from '../../../lib/accounting/partyForeignBalance.js';
import { rateForRial } from '../../../lib/accounting/rateForRial.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import type { ForeignSettlement } from './foreignSettlement.js';

/**
 * v12: the voucher rows of a foreign receipt or payment of a customer or supplier. What it settles leaves the party's
 * balance at the balance's average rate, what goes beyond it stays on account at the receipt's own rate, and the rial
 * difference is an exchange gain (5201) or loss (7008) row, never a part of the party's balance (`partySettlement.ts`).
 * Rial money settles such a balance the same way (`foreignSettlement.ts`): the bank row stays in rials, and the party's rows
 * are the units those rials come to, worth exactly the rials paid.
 * The caller has locked the bank and the settled documents and passes the mapped accounts.
 */

export interface PartyForeignMoveInput {
  type: 'receipt' | 'payment';
  partyType: 'customer' | 'supplier';
  partyId: number;
  partyName: string;
  /** the mapped account of trade receivables (customer) or payables (supplier) */
  accountId: number;
  amount: FinancialDecimal;
  currency: string;
  rate: FinancialDecimal;
  /** the foreign units a rial amount settles; `amount`, `currency` and `rate` are then the bank row's rials */
  settlement?: ForeignSettlement | null;
  bankRow: { accountId: number; detailedType: string; detailedId: number | null; detailedName: string };
  description: string;
}

export interface PartyForeignMoveRow {
  accountId: number;
  detailedType: string;
  detailedId: number | null;
  detailedName: string;
  debit: DecimalValue;
  credit: DecimalValue;
  currency: string;
  exchangeRate: DecimalValue;
  description: string;
}

export async function partyForeignMoveRows(tx: DbExecutor, input: PartyForeignMoveInput, accounts: ExchangeAccounts): Promise<PartyForeignMoveRow[]> {
  const receipt = input.type === 'receipt';
  const bankCurrency = input.currency.trim().toUpperCase();
  const currency = input.settlement?.currency ?? bankCurrency;
  const side = receipt ? 'credit' as const : 'debit' as const;
  const plan = await planPartyForeignMove(tx, { accountId: input.accountId, partyId: input.partyId, currency }, input.settlement
    // the units are rounded to four decimals, so their own rate comes from the rials paid and not the other way round
    ? { side, amount: input.settlement.amount, rate: rateForRial(input.settlement.amount, input.amount, input.settlement.rate), oppositeRial: input.amount }
    : { side, amount: input.amount, rate: input.rate });
  const zero = fin(0);
  const party = { detailedType: input.partyType, detailedId: input.partyId, detailedName: input.partyName };
  const bankRow = {
    ...input.bankRow, debit: receipt ? input.amount : zero, credit: receipt ? zero : input.amount,
    currency: bankCurrency, exchangeRate: input.rate, description: input.description,
  };
  const partyRows = plan.parts.map(p => ({
    accountId: input.accountId, ...party, debit: receipt ? zero : p.amount, credit: receipt ? p.amount : zero,
    currency, exchangeRate: p.exchangeRate, description: input.description,
  }));
  const rows: PartyForeignMoveRow[] = receipt ? [bankRow, ...partyRows] : [...partyRows, bankRow];
  if (!plan.exchange.isZero()) {
    rows.push(exchangeDifferenceRow(plan.exchange, accounts, party, `${receipt ? 'دریافت از' : 'پرداخت به'} ${input.partyName}`, plan.settles));
  }
  return rows;
}
