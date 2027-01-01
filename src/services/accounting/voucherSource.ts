import { and, eq, inArray, sql } from 'drizzle-orm';
import { journalVouchers } from '../../db/schema.js';
import type { DbExecutor } from '../../db/drizzle.js';
import { ConflictError } from '../../errors/customErrors.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { HINTED_SOURCE_KINDS, VOUCHER_SOURCE_KINDS, VOUCHER_SOURCE_LABELS, voucherSourceAdvice, voucherSourceHint, type VoucherSourceKind } from '../../lib/accounting/voucherSource.js';

/** v11 phase 3.1 (M2): a treasury account's opening voucher or opening-balance adjustment, as `bankAccount.service.ts` issues them */
const TREASURY_OPENING_SQL = sql`(x.reference_module = 'treasury_opening' AND x.voucher_type IN ('opening', 'adjustment')
        AND COALESCE(x.reference_number, '') !~ '^(REV-V|VOID-REPOST-V|RE-REV-V|CORR-V)'
        AND EXISTS (SELECT 1 FROM journal_voucher_items i WHERE i.voucher_id = x.id AND i.is_deleted = 0
                     AND i.detailed_type = 'bank_account' AND i.detailed_id = x.reference_id))`;

/** v12: the vouchers `postVoidResidueVoucher` and `postPriceShareReturn` issue with a void or a release; nothing else puts them back */
const STOCK_VALUE_SQL = sql`(x.reference_module = 'inventory' AND x.reference_number ~ '^(VOID-RESIDUE-|PRICE-SHARE-)')`;

/** v12 evaluation: what `fixedAssets/` posts; the two modules are closed to the voucher form */
const FIXED_ASSET_SQL = sql`(x.reference_module IN ('fixed_asset', 'fixed_asset_depreciation') AND COALESCE(x.reference_number, '') ~ '^(FA|DEP)-')`;

/**
 * v9.0.294 (TD-552، B03-10، تصمیم ت۸ الف): منشأ هر سند حسابداری. پیوندها همان ستون‌هایی‌اند که ابطال منشأ با آن‌ها سند را
 * می‌یابد: `source_document_id` (سند انبار، فاکتور، انبارگردانی)، `source_payroll_id`، `source_cheque_id` یا `cheques.voucher_id`،
 * `source_bom_allocation_id` و `treasury_transactions.voucher_id` (دریافت، پرداخت، انتقال، پرداخت فیش). سند برگشت
 * (`REV-V…`، `VOID-REPOST-V…`، `RE-REV-V…`) منشأ سند اصلی‌اش را دارد. پیوند قدیمی (`reference_module`، `reference_id`)
 * شمرده نمی‌شود، چون `reference_id` سند اصلاحی شناسه سند حسابداری است، نه منشأ.
 *
 * v11 phase 3.1 (M2): the opening voucher of a treasury account and the adjustments of its opening balance
 * (`reference_module` `treasury_opening`, type opening or adjustment, `reference_id` the account, a row on that account's
 * detail; `bankAccountService`) are sourced too, so they change only from the account. Before, the opening voucher was
 * edited, corrected and reversed from the voucher page, and the bank card and the ledger showed two balances.
 */
export async function voucherSourceKinds(executor: DbExecutor, voucherIds: number[]): Promise<Map<number, VoucherSourceKind>> {
  const ids = Array.from(new Set(voucherIds.filter(id => Number.isInteger(id) && id > 0)));
  const kinds = new Map<number, VoucherSourceKind>();
  if (ids.length === 0) return kinds;
  const res = await executor.execute(sql`
    WITH RECURSIVE chain AS (
      SELECT v.id AS voucher_id, v.id AS cur_id, v.reference_number, v.reference_id, 0 AS depth
        FROM journal_vouchers v
       WHERE v.id IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)})
      UNION ALL
      SELECT c.voucher_id, o.id, o.reference_number, o.reference_id, c.depth + 1
        FROM chain c
        JOIN journal_vouchers o ON o.id = c.reference_id
       WHERE c.depth < 5 AND c.reference_number ~ '^(REV-V|VOID-REPOST-V|RE-REV-V)'
    )
    SELECT DISTINCT ON (c.voucher_id) c.voucher_id,
           CASE
             WHEN x.source_document_id IS NOT NULL THEN 'document'
             WHEN x.source_payroll_id IS NOT NULL THEN 'payroll'
             WHEN x.source_cheque_id IS NOT NULL OR EXISTS (SELECT 1 FROM cheques ch WHERE ch.voucher_id = x.id) THEN 'cheque'
             WHEN x.source_bom_allocation_id IS NOT NULL THEN 'bom_allocation'
             WHEN EXISTS (SELECT 1 FROM treasury_transactions t WHERE t.voucher_id = x.id) THEN 'treasury'
             WHEN ${TREASURY_OPENING_SQL} THEN 'treasury_opening'
             WHEN EXISTS (SELECT 1 FROM colleague_expenses e WHERE e.voucher_id = x.id) THEN 'colleague_expense'
             WHEN EXISTS (SELECT 1 FROM credit_purchases p WHERE p.voucher_id = x.id) THEN 'credit_purchase'
             WHEN EXISTS (SELECT 1 FROM purchase_corrections p WHERE p.voucher_id = x.id AND p.cancels_id IS NOT NULL) THEN 'purchase_cost_cancel'
             WHEN EXISTS (SELECT 1 FROM purchase_corrections p WHERE p.voucher_id = x.id AND p.kind = 'cost') THEN 'purchase_cost'
             WHEN EXISTS (SELECT 1 FROM purchase_corrections p WHERE p.voucher_id = x.id AND p.kind = 'opening') THEN 'opening_correction'
             WHEN EXISTS (SELECT 1 FROM purchase_corrections p WHERE p.voucher_id = x.id) THEN 'purchase_correction'
             WHEN EXISTS (SELECT 1 FROM sales_corrections s WHERE s.voucher_id = x.id) THEN 'sales_correction'
             WHEN ${FIXED_ASSET_SQL} THEN x.reference_module
             WHEN ${STOCK_VALUE_SQL} THEN 'stock_value'
           END AS kind
      FROM chain c
      JOIN journal_vouchers x ON x.id = c.cur_id
     WHERE x.source_document_id IS NOT NULL OR x.source_payroll_id IS NOT NULL OR x.source_cheque_id IS NOT NULL
        OR x.source_bom_allocation_id IS NOT NULL
        OR EXISTS (SELECT 1 FROM cheques ch WHERE ch.voucher_id = x.id)
        OR EXISTS (SELECT 1 FROM treasury_transactions t WHERE t.voucher_id = x.id)
        OR ${TREASURY_OPENING_SQL}
        OR EXISTS (SELECT 1 FROM colleague_expenses e WHERE e.voucher_id = x.id)
        OR EXISTS (SELECT 1 FROM credit_purchases p WHERE p.voucher_id = x.id)
        OR EXISTS (SELECT 1 FROM purchase_corrections p WHERE p.voucher_id = x.id)
        OR EXISTS (SELECT 1 FROM sales_corrections s WHERE s.voucher_id = x.id)
        OR ${FIXED_ASSET_SQL}
        OR ${STOCK_VALUE_SQL}
     ORDER BY c.voucher_id, c.depth`);
  for (const row of res.rows as Array<{ voucher_id: number | string; kind: string | null }>) {
    if (row.kind && (VOUCHER_SOURCE_KINDS as readonly string[]).includes(row.kind)) kinds.set(Number(row.voucher_id), row.kind as VoucherSourceKind);
  }
  return kinds;
}

export async function voucherSourceKind(executor: DbExecutor, voucherId: number): Promise<VoucherSourceKind | null> {
  return (await voucherSourceKinds(executor, [voucherId])).get(voucherId) ?? null;
}

/**
 * سند منشأدار از صفحه اسناد حسابداری فقط تأیید و قطعی می‌شود؛ `action` کار ردشده است («حذف نمی‌شود»، «ویرایش نمی‌شود»، …).
 * فراخواننده سند را پیش‌تر در همان تراکنش قفل کرده است.
 */
export async function assertVoucherWithoutSource(
  tx: DbExecutor,
  voucher: { id: number; voucherNumber: string | number; referenceNumber?: string | null },
  action: string,
): Promise<void> {
  const kind = await voucherSourceKind(tx, voucher.id);
  if (!kind) return;
  const label = VOUCHER_SOURCE_LABELS[kind];
  const number = toPersianDigits(String(voucher.voucherNumber));
  const reversal = /^(REV-V|VOID-REPOST-V|RE-REV-V)/.test(voucher.referenceNumber ?? '');
  const change = HINTED_SOURCE_KINDS.includes(kind) ? voucherSourceHint(kind) : `${label} را ابطال و در صورت نیاز دوباره ثبت کنید`;
  const message = reversal
    ? `سند شماره «${number}» برگشت سندی است که ${label} صادر کرده و از اسناد حسابداری ${action}؛ اثر ${label} فقط از خود آن تغییر می‌کند.`
    : `سند شماره «${number}» را ${label} صادر کرده است و از اسناد حسابداری ${action}؛ ${voucherSourceAdvice(kind, change)}.`;
  throw new ConflictError(message, { voucherId: voucher.id, sourceKind: kind }, 'VOUCHER_HAS_SOURCE');
}

/**
 * v10.0.x (TD-1239): سند برگشت فعال هر سند (ابطال `REV-V…` یا ابطال برای بازثبت `VOID-REPOST-V…`، همان قاعده
 * `findActiveReversal`)؛ کلید شناسه سند اصلی و مقدار شماره سند برگشت و اینکه هنوز پیش‌نویس است یا نه (v12). منوی ردیف سند با آن برگشت و اصلاح دوباره را پیشنهاد نمی‌دهد.
 */
export async function voucherActiveReversals(
  executor: DbExecutor,
  vouchers: Array<{ id: number; voucherNumber: string | number }>,
): Promise<Map<number, { voucherNumber: string; pending: boolean }>> {
  const byId = new Map(vouchers.filter(v => Number.isInteger(v.id) && v.id > 0).map(v => [v.id, String(v.voucherNumber)]));
  const found = new Map<number, { voucherNumber: string; pending: boolean }>();
  if (byId.size === 0) return found;
  const rows = await executor.select({
    referenceId: journalVouchers.referenceId,
    referenceNumber: journalVouchers.referenceNumber,
    voucherNumber: journalVouchers.voucherNumber,
    status: journalVouchers.status,
  }).from(journalVouchers)
    .where(and(inArray(journalVouchers.referenceId, Array.from(byId.keys())), eq(journalVouchers.isDeleted, 0)));
  for (const row of rows) {
    const number = row.referenceId === null ? undefined : byId.get(row.referenceId);
    if (number === undefined || row.referenceId === null || found.has(row.referenceId)) continue;
    if (row.referenceNumber === `REV-V${number}` || row.referenceNumber === `VOID-REPOST-V${number}`) {
      found.set(row.referenceId, { voucherNumber: String(row.voucherNumber), pending: row.status === 'draft' });
    }
  }
  return found;
}
