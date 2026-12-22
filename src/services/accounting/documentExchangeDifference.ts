import type { DbExecutor } from '../../db/drizzle.js';
import { exchangeDifferenceRow, planPartyForeignMove } from '../../lib/accounting/partyForeignBalance.js';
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
  detailedId?: number;
  detailedName?: string;
  debit: DecimalValue;
  credit: DecimalValue;
  currency?: string;
  exchangeRate?: DecimalValue;
  description?: string;
}

const rialOfRow = (row: PartyVoucherRow, amount: DecimalValue) =>
  (voucherRowCurrency(row.currency) === 'IRR' ? fin(amount) : fin(amount).multiply(row.exchangeRate ?? 1)).round(0);

export async function withExchangeDifference<Row extends PartyVoucherRow>(tx: DbExecutor, rows: Row[], party: {
  accountId: number;
  detailedType: 'customer' | 'supplier';
  partyId: number | null;
  /** the draft voucher being written again: it and later vouchers are not part of the balance it met */
  voucherId?: number;
  keepsRate?: boolean;
  /** what the exchange row names, such as «فاکتور فروش شماره ۱۲» */
  of: string;
}): Promise<Array<Row | PartyVoucherRow>> {
  if (!party.partyId) return rows;
  const index = rows.findIndex(r => r.accountId === party.accountId && r.detailedType === party.detailedType && r.detailedId === party.partyId);
  const row = rows[index];
  const currency = (row?.currency || 'IRR').trim().toUpperCase();
  if (!row || currency === 'IRR' || !fin(row.exchangeRate ?? 0).isPositive()) return rows;

  const debit = fin(row.debit).isPositive();
  // the sales, VAT, discount, stock and cost rows of the voucher, each worth its amount at its own rate, rounded by itself
  const others = rows.filter((_, i) => i !== index).reduce((sum, r) => sum.add(rialOfRow(r, r.debit)).subtract(rialOfRow(r, r.credit)), fin(0));
  const plan = await planPartyForeignMove(tx, { accountId: party.accountId, partyId: party.partyId, currency }, {
    side: debit ? 'debit' : 'credit', amount: debit ? row.debit : row.credit, rate: row.exchangeRate ?? 0, keepsRate: party.keepsRate,
    oppositeRial: debit ? others.negate() : others,
  }, party.voucherId);
  if (!plan.settles) return rows;
  const partyRows = plan.parts.map(p => ({ ...row, debit: debit ? p.amount : 0, credit: debit ? 0 : p.amount, exchangeRate: p.exchangeRate }));
  const result: Array<Row | PartyVoucherRow> = [...rows.slice(0, index), ...partyRows, ...rows.slice(index + 1)];
  if (!plan.exchange.isZero()) {
    result.push(exchangeDifferenceRow(plan.exchange, {
      gain: await AccountMappingService.getFxGainAccount(tx), loss: await AccountMappingService.getFxLossAccount(tx),
    }, { detailedType: party.detailedType, detailedId: party.partyId, detailedName: row.detailedName ?? '' }, party.of));
  }
  return result;
}
