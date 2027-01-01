import { and, eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { customers, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { toStorageDate } from '../../utils/calendarDate.js';
import { AccountMappingService } from './accountMapping.service.js';
import { accountSubtreeCondition } from './accountSubtree.js';
import { ChartOfAccountsService } from './chartOfAccounts.service.js';
import { countedVouchers, type VoucherChoice } from './countedVouchers.js';
import { voucherItemCurrencyCondition, voucherItemReportAmountSql } from './voucherItemAmount.js';

/**
 * v12: the prepayments that hide inside the customers' and the suppliers' accounts of a balance sheet. A customer who paid
 * ahead stands on the creditor side of the mapped trade receivables account and a supplier we paid ahead on the debtor side
 * of the payables account, so the balance of the account as one number showed less than is owed, or a negative asset. The
 * sum of the parties on the other side is taken here from the same vouchers the trial balance counts; the balance sheet
 * moves it to its own row (`getBalanceSheet`). No voucher changes and both sides of the sheet grow by the same amount.
 *
 * A party is the one of the aging report: the customer or supplier of the row, and for an old row without an id the party of
 * that exact name. The rows that name no customer or supplier are nobody's prepayment: they are one group of the account,
 * as the closing of a year sums them up under the account's name. An account outside the mapped one is not split.
 */
export interface PartyAdvances {
  /** the code of the subsidiary account whose row the amount leaves; null when the mapped account has no such row */
  rowCode: string | null;
  amount: FinancialDecimal;
}

export interface PartyAdvancesOfBothSides {
  fromCustomers: PartyAdvances;
  toSuppliers: PartyAdvances;
}

interface AdvancesParams extends VoucherChoice { date?: string; currency?: string }

/** the subsidiary account a balance sheet shows this account in: itself, or the one above it */
async function rowCodeOf(accountId: number): Promise<string | null> {
  const chart = new Map((await ChartOfAccountsService.getAllAccounts()).map(account => [account.id, account]));
  const seen = new Set<number>();
  let account = chart.get(accountId);
  while (account && account.level !== 'subsidiary' && account.parentId && !seen.has(account.id)) {
    seen.add(account.id);
    account = chart.get(account.parentId);
  }
  return account?.level === 'subsidiary' ? account.code : null;
}

async function advancesOf(accountId: number | undefined, side: 'credit' | 'debit', params: AdvancesParams): Promise<PartyAdvances> {
  const rowCode = accountId ? await rowCodeOf(accountId) : null;
  if (!accountId || !rowCode) return { rowCode: null, amount: fin(0) };
  const amount = sql`${voucherItemReportAmountSql(journalVoucherItems.debit, params.currency)} - ${voucherItemReportAmountSql(journalVoucherItems.credit, params.currency)}`;
  const isParty = sql`${journalVoucherItems.detailedType} IN ('customer', 'supplier')`;
  const counted = and(
    eq(journalVoucherItems.isDeleted, 0), countedVouchers(toStorageDate(params.date) || undefined, params), voucherItemCurrencyCondition(params.currency),
    accountSubtreeCondition(journalVoucherItems.accountId, accountId),
  );
  const { rows } = await orm.execute(sql`
    WITH stated AS (
      SELECT CASE WHEN ${isParty} THEN ${journalVoucherItems.detailedId} END AS party_id,
             CASE WHEN ${isParty} THEN btrim(COALESCE(${journalVoucherItems.detailedName}, '')) ELSE '' END AS name, SUM(${amount}) AS balance
        FROM ${journalVoucherItems} JOIN ${journalVouchers} ON ${journalVouchers.id} = ${journalVoucherItems.voucherId}
       WHERE ${counted}
       GROUP BY 1, 2
    ), of_party AS (
      SELECT SUM(s.balance) AS balance
        FROM stated s
        LEFT JOIN LATERAL (
          SELECT c.id FROM ${customers} c
           WHERE s.party_id IS NULL AND s.name <> '' AND btrim(c.name) = s.name
           ORDER BY c.is_deleted, c.id LIMIT 1
        ) legacy ON true
       GROUP BY COALESCE('p' || COALESCE(s.party_id, legacy.id), 'n' || s.name)
    )
    SELECT COALESCE(SUM(GREATEST(${side === 'credit' ? sql`-balance` : sql`balance`}, 0)), 0)::text AS amount FROM of_party`);
  return { rowCode, amount: fin(String((rows as Array<{ amount: string }>)[0]?.amount ?? '0')) };
}

export async function readPartyAdvances(params: AdvancesParams): Promise<PartyAdvancesOfBothSides> {
  const [receivable, payable] = await Promise.all([AccountMappingService.getTradeReceivablesAccount(), AccountMappingService.getTradePayablesAccount()]);
  const [fromCustomers, toSuppliers] = await Promise.all([advancesOf(receivable?.id, 'credit', params), advancesOf(payable?.id, 'debit', params)]);
  return { fromCustomers, toSuppliers };
}
