import type { DbExecutor } from '../../db/drizzle.js';
import { exchangeDifferenceRow, planPartyForeignMove } from '../../lib/accounting/partyForeignBalance.js';
import { planOwnMove, ROUNDING_RIALS } from '../../lib/accounting/partySettlement.js';
import { isForeignRate } from '../../lib/accounting/rateForRial.js';
import { voucherRowCurrency } from '../../lib/accounting/voucherCurrencyBalance.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { AccountMappingService } from './accountMapping.service.js';

/**
 * v12: the party's row in the voucher of a foreign sales invoice, purchase or sales return. An invoice that uses up an
 * advance (or a return that closes the balance) settles it at the balance's average rate, and the rial difference is an
 * exchange gain or loss row of the same voucher (`partySettlement.ts`), as a treasury receipt or payment does it.
 */

interface PartyVoucherRow {
  accountId: number;
  detailedType?: string;
  detailedId?: number | null;
  detailedName?: string;
  debit: DecimalValue;
  credit: DecimalValue;
  currency?: string;
  exchangeRate?: DecimalValue;
  description?: string;
}

const rialOfRow = (row: PartyVoucherRow, amount: DecimalValue) =>
  (voucherRowCurrency(row.currency) === 'IRR' ? fin(amount) : fin(amount).multiply(row.exchangeRate ?? 1)).round(0);
const netRial = (rows: readonly PartyVoucherRow[]) =>
  rows.reduce((sum, r) => sum.add(rialOfRow(r, r.debit)).subtract(rialOfRow(r, r.credit)), fin(0));

/** Half a step of a stored rate: what a row's rate can miss its rials by, for each unit of its amount */
const RATE_ROUNDING = fin('0.00005');
/**
 * The rials the rows of one voucher may be apart by rounding alone: a few, one for each amount that is the difference of two
 * rounded ones, and in large foreign amounts what no 4-decimal rate can say.
 */
const roundingOf = (rows: readonly PartyVoucherRow[], roundedParts = 0) =>
  rows.filter(r => voucherRowCurrency(r.currency) !== 'IRR').reduce((sum, r) => sum.add(fin(r.debit).add(r.credit).multiply(RATE_ROUNDING)), fin(ROUNDING_RIALS).add(roundedParts));

export interface DocumentVoucherParty {
  /** the account of the document's other side: receivables, payables, or the running account a sale is on */
  accountId: number;
  detailedType: 'customer' | 'supplier' | 'personnel';
  /** the party whose foreign balance the document settles; null for a running account and a document without a party */
  partyId: number | null;
  /** the draft voucher being written again: it and later vouchers are not part of the balance it met */
  voucherId?: number;
  keepsRate?: boolean;
  /** how many of the amounts in the rial rows are what a cost rounded to the rial changed by (up to a rial off, each by itself) */
  roundedParts?: number;
  /** what the exchange row names, such as «فاکتور فروش شماره ۱۲» */
  of: string;
}

/**
 * The rows with the exchange difference of what the document settles, balanced to the rial. Each row is rounded by itself, so
 * sales, VAT and discount can be a rial or two off the party's row; a year with such a voucher could not be closed. The
 * party's row takes that rounding in its rate, or a rial row does where no rate hits it (above 10,000 units).
 */
export async function withExchangeDifference<Row extends PartyVoucherRow>(tx: DbExecutor, rows: Row[], party: DocumentVoucherParty): Promise<Array<Row | PartyVoucherRow>> {
  const index = rows.findIndex(r => r.accountId === party.accountId && r.detailedType === party.detailedType && (!party.partyId || r.detailedId === party.partyId));
  const row = rows[index];
  const currency = voucherRowCurrency(row?.currency);
  if (!row || currency === 'IRR' || !isForeignRate(fin(row.exchangeRate ?? 0))) return rows;

  const debit = fin(row.debit).isPositive();
  const amount = fin(debit ? row.debit : row.credit);
  const rate = fin(row.exchangeRate ?? 0);
  // the sales, VAT, discount, stock and cost rows of the voucher
  const others = netRial(rows.filter((_, i) => i !== index));
  const oppositeRial = debit ? others.negate() : others;
  const plan = party.partyId ? await planPartyForeignMove(tx, { accountId: party.accountId, partyId: party.partyId, currency }, {
    side: debit ? 'debit' : 'credit', amount, rate, keepsRate: party.keepsRate, oppositeRial,
  }, party.voucherId) : planOwnMove({ side: debit ? 'debit' : 'credit', amount, rate, oppositeRial });
  // rows that do not agree although nothing is settled are not a matter of exchange: the voucher's own check judges them
  if (!plan.settles && plan.exchange.abs().greaterThan(roundingOf(rows, party.roundedParts))) return rows;
  const partyRows = plan.parts.map(p => ({ ...row, debit: debit ? p.amount : 0, credit: debit ? 0 : p.amount, exchangeRate: p.exchangeRate }));
  const result: Array<Row | PartyVoucherRow> = [...rows.slice(0, index), ...partyRows, ...rows.slice(index + 1)];
  if (!plan.exchange.isZero()) {
    result.push(exchangeDifferenceRow(plan.exchange, {
      gain: await AccountMappingService.getFxGainAccount(tx), loss: await AccountMappingService.getFxLossAccount(tx),
    }, { detailedType: party.detailedType, detailedId: row.detailedId ?? null, detailedName: row.detailedName ?? '' }, party.of));
  }
  return result;
}
