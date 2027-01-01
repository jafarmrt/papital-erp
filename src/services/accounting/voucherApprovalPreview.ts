import { and, asc, eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { APPROVAL_REFUSAL_LABELS, VOUCHER_APPROVAL_MAX, type ApprovalRefusalKind, type VoucherApprovalPreview } from '../../lib/accounting/voucherApproval.js';
import { fin } from '../../lib/financialDecimal.js';
import { readAccountingLock } from './accountingLock.service.js';
import { FiscalPeriodService } from './fiscalPeriod.service.js';
import { invoicesAwaitingApproval } from './invoiceApprovalGate.js';
import { isAllCurrenciesView, voucherItemCurrencyCondition, voucherReportAmountSql } from './voucherItemAmount.js';
import { voucherListConditions, type VoucherListFilterParams } from './voucherListFilter.js';
import { draftsOfMaker } from './voucherMakerChecker.js';
import { vouchersInOpenWorkflow } from './voucherWorkflowLock.js';

/**
 * v12: what approving every draft of this list would do. It writes and holds nothing. The gates are those of
 * `VoucherService.approveJournalVouchers`, in the same order, which asks them again when it runs. A day of the
 * locked period is left out also for who may write there, since that takes a reason of its own.
 */
export async function previewVoucherApproval(filters: VoucherListFilterParams, userId?: number): Promise<VoucherApprovalPreview> {
  const drafts = await orm.select({
    id: journalVouchers.id,
    version: journalVouchers.version,
    voucherNumber: journalVouchers.voucherNumber,
    date: journalVouchers.date,
    createdById: journalVouchers.createdById,
    updatedById: journalVouchers.updatedById,
    sourceFiscalYear: journalVouchers.sourceFiscalYear,
    amount: sql<string>`${voucherReportAmountSql(filters.currency)}::text`,
    total: sql<number>`(COUNT(*) OVER ())::int`,
  }).from(journalVouchers)
    .leftJoin(journalVoucherItems, and(
      eq(journalVoucherItems.voucherId, journalVouchers.id), eq(journalVoucherItems.isDeleted, 0), voucherItemCurrencyCondition(filters.currency),
    ))
    .where(and(...voucherListConditions(filters), eq(journalVouchers.status, 'draft')))
    .groupBy(journalVouchers.id)
    .orderBy(asc(journalVouchers.date), asc(journalVouchers.voucherNumber))
    .limit(VOUCHER_APPROVAL_MAX);

  const ids = drafts.map(v => v.id);
  const [inWorkflow, own, awaiting, { lockDate }] = await Promise.all([
    vouchersInOpenWorkflow(orm, ids), draftsOfMaker(orm, drafts, userId), invoicesAwaitingApproval(orm, ids), readAccountingLock(),
  ]);
  const closedYears = new Set<number>();
  for (const [year, date] of new Map(drafts.map(v => [FiscalPeriodService.yearOf(v.date), v.date]))) {
    if (await FiscalPeriodService.isClosed(date)) closedYears.add(year);
  }
  const refusalOf = (v: (typeof drafts)[number]): ApprovalRefusalKind | null => {
    if (inWorkflow.has(v.id)) return 'in_workflow';
    if (own.has(v.id)) return 'own_voucher';
    if (awaiting.has(v.id)) return 'awaiting_invoice';
    if (closedYears.has(FiscalPeriodService.yearOf(v.date))) return 'closed_year';
    return lockDate && v.date.slice(0, 10) <= lockDate ? 'locked_day' : null;
  };

  const refused = new Map<ApprovalRefusalKind, number[]>();
  const vouchers: VoucherApprovalPreview['vouchers'] = [];
  let amount = fin(0);
  for (const draft of drafts) {
    const kind = refusalOf(draft);
    if (kind) { refused.set(kind, [...(refused.get(kind) ?? []), Number(draft.voucherNumber)]); continue; }
    vouchers.push({ id: draft.id, version: draft.version });
    amount = amount.add(draft.amount);
  }
  return {
    vouchers,
    amount: amount.round(4).toString(),
    currency: isAllCurrenciesView(filters.currency) ? 'IRR' : String(filters.currency).toUpperCase(),
    refused: (Object.keys(APPROVAL_REFUSAL_LABELS) as ApprovalRefusalKind[]).flatMap(kind => {
      const voucherNumbers = refused.get(kind);
      return voucherNumbers ? [{ kind, voucherNumbers: voucherNumbers.sort((a, b) => a - b) }] : [];
    }),
    left: (drafts[0]?.total ?? 0) - drafts.length,
  };
}
