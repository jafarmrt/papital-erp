import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { accounts, cheques, fixedAssetVouchers, fixedAssets, journalVoucherItems, journalVouchers } from '../../../db/schema.js';
import { ConflictError, ValidationError } from '../../../errors/customErrors.js';
import type { FixedAssetOpenVoucher, FixedAssetVoucherKind, FixedAssetVoucherPart } from '../../../lib/accounting/fixedAssets.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { sortIdsForLocking } from '../../../lib/lockOrder.js';
import { money } from '../../../lib/money.js';
import { formatPersianNumber, toPersianDigits } from '../../../utils/persianNumber.js';
import { voucherItemReportAmountSql } from '../voucherItemAmount.js';

/**
 * v12 evaluation: the cost of a fixed asset and the money of its sale are never entered a second time. A payment of the
 * treasury, a cheque, a purchase on credit or a manual voucher already put them on the asset account; the asset takes a part
 * of such a voucher, or all of it, and parts never come to more than the voucher holds on that account. While an asset stands
 * on a voucher, nothing takes the voucher away (`assertNoFixedAssetOnVoucher`).
 */
export const FIXED_ASSET_MODULE = 'fixed_asset';
export const DEPRECIATION_MODULE = 'fixed_asset_depreciation';
const OPEN_VOUCHER_LIMIT = 500;

/** debit less credit of one account in one voucher, in rials */
const netSql = sql<string>`SUM(${voucherItemReportAmountSql(journalVoucherItems.debit)} - ${voucherItemReportAmountSql(journalVoucherItems.credit)})`;
const takenSql = sql<string>`COALESCE((SELECT SUM(l.amount) FROM fixed_asset_vouchers l
  WHERE l.voucher_id = ${journalVouchers.id} AND l.account_id = ${journalVoucherItems.accountId} AND l.is_deleted = 0), 0)`;

/**
 * vouchers that hold money of a purchase or a sale: neither a reversal, nor the year-end ones, nor what the assets post themselves,
 * nor one of a cheque that came back, whose own voucher took the money off the account again
 */
const sourceVoucherCondition: SQL = sql`${journalVouchers.isDeleted} = 0 AND ${journalVoucherItems.isDeleted} = 0
  AND ${journalVouchers.sourceFiscalYear} IS NULL
  AND COALESCE(${journalVouchers.referenceModule}, '') NOT IN (${FIXED_ASSET_MODULE}, ${DEPRECIATION_MODULE})
  AND COALESCE(${journalVouchers.referenceNumber}, '') !~ '^(REV-V|VOID-REPOST-V|RE-REV-V)'
  AND NOT EXISTS (SELECT 1 FROM journal_vouchers r WHERE r.is_deleted = 0 AND r.reference_id = ${journalVouchers.id}
                   AND r.reference_number IN ('REV-V' || ${journalVouchers.voucherNumber}, 'VOID-REPOST-V' || ${journalVouchers.voucherNumber}))
  AND NOT EXISTS (SELECT 1 FROM cheques c WHERE (c.voucher_id = ${journalVouchers.id} OR c.id = ${journalVouchers.sourceChequeId})
                   AND (c.status = 'returned' OR (c.type = 'paid' AND c.status = 'bounced')))`;

const signOf = (kind: FixedAssetVoucherKind) => (kind === 'purchase' ? sql`1` : sql`-1`);

/** What stands on these accounts and no asset took yet, newest first */
export async function listOpenAssetVouchers(filter: { kind: FixedAssetVoucherKind; accountIds: readonly number[] }, db: DbExecutor): Promise<FixedAssetOpenVoucher[]> {
  if (filter.accountIds.length === 0) return [];
  const amount = sql<string>`(${netSql} * ${signOf(filter.kind)})`;
  const rows = await db.select({
    voucherId: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber, date: journalVouchers.date, description: journalVouchers.description,
    accountId: accounts.id, accountName: accounts.name, amount, taken: takenSql,
  }).from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .innerJoin(accounts, eq(accounts.id, journalVoucherItems.accountId))
    .where(and(inArray(journalVoucherItems.accountId, [...filter.accountIds]), sourceVoucherCondition))
    .groupBy(journalVouchers.id, journalVoucherItems.accountId, accounts.id)
    .having(sql`${amount} > ${takenSql}`)
    .orderBy(desc(journalVouchers.date), desc(journalVouchers.id))
    .limit(OPEN_VOUCHER_LIMIT);
  return rows.map(r => ({
    voucherId: r.voucherId, voucherNumber: Number(r.voucherNumber), date: r.date, description: r.description ?? '',
    accountId: r.accountId, accountName: r.accountName, amount: fin(r.amount).toNumber(), remaining: fin(r.amount).subtract(r.taken).toNumber(),
  }));
}

export interface CheckedVoucherParts { parts: Array<{ voucherId: number; amount: FinancialDecimal }>; total: FinancialDecimal; dates: string[] }

/** Gives the checked parts to the asset */
export async function takeAssetVouchers(tx: DbExecutor, asset: { id: number; accountId: number }, kind: FixedAssetVoucherKind, checked: CheckedVoucherParts): Promise<void> {
  if (checked.parts.length === 0) return;
  await tx.insert(fixedAssetVouchers).values(checked.parts.map(part => ({
    assetId: asset.id, kind, voucherId: part.voucherId, accountId: asset.accountId, amount: money(part.amount),
  })));
}

export async function releaseAssetVouchers(tx: DbExecutor, assetId: number, kind: FixedAssetVoucherKind): Promise<void> {
  await tx.update(fixedAssetVouchers).set({ isDeleted: 1 })
    .where(and(eq(fixedAssetVouchers.assetId, assetId), eq(fixedAssetVouchers.kind, kind), eq(fixedAssetVouchers.isDeleted, 0)));
}

/** Locks the vouchers (level 70) until the transaction ends and refuses a part that a voucher does not hold any more */
export async function checkAssetVouchers(
  tx: DbExecutor, accountId: number, kind: FixedAssetVoucherKind, parts: readonly FixedAssetVoucherPart[],
): Promise<CheckedVoucherParts> {
  const ids = sortIdsForLocking(parts.map(p => p.voucherId));
  if (ids.length !== parts.length) throw new ValidationError('یک سند دو بار انتخاب شده است؛ هر سند را یک بار با همهٔ مبلغش بنویسید.', undefined, 'FIXED_ASSET_VOUCHER_TWICE');
  if (ids.length === 0) return { parts: [], total: fin(0), dates: [] };
  await tx.select({ id: journalVouchers.id }).from(journalVouchers).where(inArray(journalVouchers.id, ids)).orderBy(asc(journalVouchers.id)).for('update');
  const rows = await tx.select({ voucherId: journalVouchers.id, date: journalVouchers.date, amount: sql<string>`(${netSql} * ${signOf(kind)})`, taken: takenSql })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(inArray(journalVouchers.id, ids), eq(journalVoucherItems.accountId, accountId), sourceVoucherCondition))
    .groupBy(journalVouchers.id, journalVoucherItems.accountId);
  const byId = new Map(rows.map(r => [r.voucherId, r]));
  const result = parts.map(part => {
    const row = byId.get(Number(part.voucherId));
    const amount = fin(part.amount).round(4);
    if (!row || !fin(row.amount).isPositive()) {
      throw new ConflictError('یکی از سندهای انتخاب‌شده دیگر روی حساب این گروه مبلغی ندارد یا باطل شده است؛ فهرست را تازه کنید.', { voucherId: part.voucherId }, 'FIXED_ASSET_VOUCHER_GONE');
    }
    const left = fin(row.amount).subtract(row.taken);
    if (!amount.isPositive() || amount.greaterThan(left)) {
      throw new ValidationError(
        `از یکی از سندهای انتخاب‌شده فقط ${formatPersianNumber(left.toNumber(), 4)} ریال مانده است؛ مبلغ این دارایی از آن سند باید بزرگ‌تر از صفر و تا همین اندازه باشد.`,
        { voucherId: part.voucherId, remaining: left.toNumber() }, 'FIXED_ASSET_VOUCHER_EXCEEDED',
      );
    }
    return { voucherId: Number(part.voucherId), amount };
  });
  return { parts: result, total: result.reduce((sum, p) => sum.add(p.amount), fin(0)), dates: rows.map(r => r.date).sort() };
}

/**
 * The cost of an asset, or the money of its sale, stands on this voucher: its source may not be voided, and the voucher is
 * neither edited, reversed, corrected nor deleted, until the asset lets it go. The caller holds the voucher row `FOR UPDATE`,
 * which a new asset takes too.
 */
export async function assertNoFixedAssetOnVoucher(tx: DbExecutor, voucher: { id: number; voucherNumber: string | number }): Promise<void> {
  const held = await tx.select({ name: fixedAssets.name, kind: fixedAssetVouchers.kind }).from(fixedAssetVouchers)
    .innerJoin(fixedAssets, eq(fixedAssets.id, fixedAssetVouchers.assetId))
    .where(and(eq(fixedAssetVouchers.voucherId, voucher.id), eq(fixedAssetVouchers.isDeleted, 0)))
    .orderBy(asc(fixedAssets.id));
  if (held.length === 0) return;
  const names = [...new Set(held.map(h => `«${h.name}»`))].join('، ');
  const way = held.some(h => h.kind === 'sale') ? 'فروش آن را در همان صفحه برگردانید' : 'ثبت آن را در همان صفحه لغو کنید';
  throw new ConflictError(
    `سند شماره «${toPersianDigits(String(voucher.voucherNumber))}» پول دارایی ثابت ${names} است و باطل، حذف یا ویرایش نمی‌شود. اول در «دارایی‌های ثابت»، ${way}، بعد این کار را انجام دهید.`,
    { voucherId: voucher.id, assets: held.map(h => h.name) }, 'VOUCHER_HAS_FIXED_ASSET',
  );
}

/** The same for a cheque that comes back: its voucher stays, and another one takes its money off the account it was on */
export async function assertNoFixedAssetOnCheque(tx: DbExecutor, chequeId: number): Promise<void> {
  const vouchers = await tx.select({ id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber }).from(journalVouchers)
    .where(and(eq(journalVouchers.isDeleted, 0), or(
      eq(journalVouchers.sourceChequeId, chequeId),
      inArray(journalVouchers.id, tx.select({ id: cheques.voucherId }).from(cheques).where(eq(cheques.id, chequeId))),
    )))
    .orderBy(asc(journalVouchers.id)).for('update');
  for (const voucher of vouchers) await assertNoFixedAssetOnVoucher(tx, voucher);
}
