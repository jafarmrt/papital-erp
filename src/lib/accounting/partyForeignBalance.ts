import { and, asc, eq, inArray, lt, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { ROW_ADVISORY_LOCK_NAMESPACES } from '../advisoryLock.js';
import { fin, type FinancialDecimal } from '../financialDecimal.js';
import { openPartyBalance, planPartyMove, ROUNDING_RIALS, type PartyForeignBalance, type PartyMove, type PartyMovePlan } from './partySettlement.js';

/**
 * v12: the open foreign balance of a customer or supplier in the ledger, and the plan of a move of it (`partySettlement.ts`).
 * The treasury and the vouchers of the documents both read it, so it belongs to neither package and takes the mapped
 * accounts from its caller.
 */

export interface PartyBalanceKey {
  /** the mapped account of trade receivables or trade payables */
  accountId: number;
  partyId: number;
  currency: string;
}

/**
 * Two moves of one party's balance run one after the other, so each reads the balance the other left. Taken after the locks
 * of the bank, the stock and the documents (levels 10 to 60) and before the voucher's; released with the transaction.
 */
async function lockPartyBalance(tx: DbExecutor, key: PartyBalanceKey): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${ROW_ADVISORY_LOCK_NAMESPACES.PARTY_FOREIGN_BALANCE}::int, hashtext(${`${key.accountId}:${key.partyId}:${key.currency}`}::text))`);
}

/** The party's open balance over live vouchers, drafts too; `beforeVoucherId` leaves out that voucher and those after it */
export async function readPartyForeignBalance(tx: DbExecutor, key: PartyBalanceKey, beforeVoucherId?: number): Promise<PartyForeignBalance> {
  const rows = await tx.select({
    voucherId: journalVouchers.id,
    voucherNumber: journalVouchers.voucherNumber,
    referenceId: journalVouchers.referenceId,
    referenceNumber: journalVouchers.referenceNumber,
    debit: journalVoucherItems.debit,
    credit: journalVoucherItems.credit,
    exchangeRate: journalVoucherItems.exchangeRate,
  }).from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVoucherItems.voucherId, journalVouchers.id))
    .where(and(
      eq(journalVoucherItems.accountId, key.accountId),
      inArray(journalVoucherItems.detailedType, ['customer', 'supplier']),
      eq(journalVoucherItems.detailedId, key.partyId),
      sql`upper(${journalVoucherItems.currency}) = ${key.currency}`,
      eq(journalVoucherItems.isDeleted, 0),
      eq(journalVouchers.isDeleted, 0),
      beforeVoucherId === undefined ? undefined : lt(journalVouchers.id, beforeVoucherId),
    ))
    .orderBy(asc(journalVouchers.id), asc(journalVoucherItems.rowOrder), asc(journalVoucherItems.id));
  return openPartyBalance(rows);
}

/** Reads the balance under its lock and plans the move */
export async function planPartyForeignMove(tx: DbExecutor, key: PartyBalanceKey, move: PartyMove, beforeVoucherId?: number): Promise<PartyMovePlan> {
  await lockPartyBalance(tx, key);
  return planPartyMove(await readPartyForeignBalance(tx, key, beforeVoucherId), move);
}

export interface ExchangeAccounts {
  gain: { id: number } | null;
  loss: { id: number } | null;
}

export interface ExchangeDetail {
  detailedType: 'customer' | 'supplier' | 'personnel';
  detailedId: number | null;
  detailedName: string;
}

export interface ExchangeRow extends ExchangeDetail {
  accountId: number;
  debit: FinancialDecimal;
  credit: FinancialDecimal;
  currency: string;
  exchangeRate: FinancialDecimal;
  description: string;
}

/**
 * The rial row of the exchange difference: a gain credits «سود تسعیر ارز», a loss debits «زیان تسعیر ارز» (both mapped). A few
 * rials that a closed balance leaves at its own rate are named as rounding, and so is whatever a move that settles nothing
 * leaves (`settles` false: a large amount on account whose rials no 4-decimal rate hits).
 */
export function exchangeDifferenceRow(exchange: FinancialDecimal, accounts: ExchangeAccounts, detail: ExchangeDetail, of: string, settles = true): ExchangeRow {
  const gain = exchange.isPositive();
  const what = settles && exchange.abs().greaterThan(ROUNDING_RIALS) ? `${gain ? 'سود' : 'زیان'} تسعیر` : 'گرد کردن ریالی';
  const account = gain ? accounts.gain : accounts.loss;
  if (!account) {
    throw new ValidationError(
      `حساب «${gain ? 'سود تسعیر ارز' : 'زیان تسعیر ارز'}» در نگاشت حساب‌ها پیدا نشد؛ تفاوت نرخ ${of} بی آن ثبت نمی‌شود.`,
      undefined, 'ACCOUNT_MAPPING_UNREADABLE',
    );
  }
  return {
    accountId: account.id, ...detail,
    debit: gain ? fin(0) : exchange.abs(), credit: gain ? exchange : fin(0), currency: 'IRR', exchangeRate: fin(1),
    description: `${what} ${of}`,
  };
}
