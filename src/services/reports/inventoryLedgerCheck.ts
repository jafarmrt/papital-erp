import { and, eq, inArray, like, ne, or, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { accounts, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import type { InventoryWorkInProgress } from '../../lib/reports/inventoryValueReport.js';
import type { ReportLedgerCheck } from '../../lib/reports/ledgerCheck.js';
import { AccountMappingService } from '../accounting/accountMapping.service.js';
import { INVENTORY_RECONCILIATION_TOLERANCE, inventoryRoundingAllowance } from '../accounting/inventoryReconciliationHealth.js';
import { voucherItemReportAmountSql } from '../accounting/voucherItemAmount.js';
import { yearEndClosingVoucherSql } from '../accounting/yearEndClosingVouchers.js';
import { ledgerCheck } from './reportLedgerCheck.js';

/**
 * v12: the ledger side of «ارزش انبار» at the end of a day.
 *
 * - The stock accounts are those of the stock vs ledger health check, the general account 14 without the work in progress
 *   account (TD-964), and the accounts mapped to raw materials and finished goods wherever they stand.
 * - Automatic vouchers stay drafts until they are approved, so drafts count and are named apart, as in the sales report.
 * - A difference up to the rounding the health check allows is a match (`inventoryRoundingAllowance`, up to the day).
 * - Work in progress is what left the warehouses for production and projects: it is in no warehouse, so it stands apart.
 */
export async function inventoryLedgerCheck(request: { asOf: string; reportNet: string; voidedLimit: number }): Promise<ReportLedgerCheck> {
  const [raw, finished, wip, allowance] = await Promise.all([
    AccountMappingService.getInventoryRawMaterialsAccount(),
    AccountMappingService.getInventoryFinishedGoodsAccount(),
    AccountMappingService.getWorkInProgressAccount(),
    inventoryRoundingAllowance({ asOf: request.asOf, includeDrafts: true }),
  ]);
  const mapped = [raw?.id, finished?.id].filter((id): id is number => typeof id === 'number');
  const onAccounts = and(
    or(like(accounts.code, '14%'), mapped.length > 0 ? inArray(accounts.id, mapped) : undefined),
    wip ? ne(accounts.id, wip.id) : undefined,
  );
  const check = await ledgerCheck(
    { range: { from: null, to: request.asOf }, currency: 'all', reportNet: request.reportNet, voidedLimit: request.voidedLimit },
    { onAccounts: onAccounts ?? sql`false`, side: 'debit', countsLockedVoids: true },
  );
  return { ...check, tolerance: Math.max(check.tolerance, INVENTORY_RECONCILIATION_TOLERANCE + Math.ceil(fin(allowance).toNumber())) };
}

export async function workInProgressOn(asOf: string): Promise<InventoryWorkInProgress | null> {
  const wip = await AccountMappingService.getWorkInProgressAccount();
  if (!wip) return null;
  const net = sql`(${voucherItemReportAmountSql(journalVoucherItems.debit)} - ${voucherItemReportAmountSql(journalVoucherItems.credit)})`;
  const [row] = await orm.select({
    approved: sql<string>`COALESCE(SUM(${net}) FILTER (WHERE ${journalVouchers.status} IN ('approved', 'permanent')), 0)::text`,
    draft: sql<string>`COALESCE(SUM(${net}) FILTER (WHERE ${journalVouchers.status} = 'draft'), 0)::text`,
  })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(
      eq(journalVoucherItems.isDeleted, 0), eq(journalVouchers.isDeleted, 0), eq(journalVoucherItems.accountId, wip.id),
      sql`${journalVouchers.date} <= ${asOf}`,
      sql`NOT (${yearEndClosingVoucherSql} AND ${journalVouchers.date} >= ${asOf})`,
    ));
  const approved = fin(row?.approved);
  const draft = fin(row?.draft);
  return {
    account: { code: wip.code, name: wip.name },
    approved: approved.round(4).toString(),
    draft: draft.round(4).toString(),
    total: approved.add(draft).round(4).toString(),
  };
}
