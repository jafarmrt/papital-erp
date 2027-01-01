import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { orm } from '../../../db/drizzle.js';
import { fixedAssetDepreciationRuns, fixedAssetDepreciations, fixedAssetGroups, fixedAssetVouchers, fixedAssets, journalVouchers } from '../../../db/schema.js';
import { NotFoundError } from '../../../errors/customErrors.js';
import { bookValueOf, disposalResult, pendingDepreciation, lastDepreciationMonth, type FixedAsset, type FixedAssetDetail, type FixedAssetList, type FixedAssetOpenVoucher, type FixedAssetStatus, type FixedAssetVoucherKind } from '../../../lib/accounting/fixedAssets.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { foldedContains } from '../../../lib/search/searchSql.js';
import { postedMonths, type AssetRow } from './assetRegister.js';
import { listOpenAssetVouchers } from './assetVouchers.js';

/** v12 evaluation: what the page «دارایی‌های ثابت» reads. Accumulated depreciation counts every live voucher, drafts too */
export interface AssetListFilter { status?: FixedAssetStatus; groupId?: number; search?: string; page: number; limit: number }

const postedSql = sql<string>`COALESCE((SELECT SUM(d.amount) FROM fixed_asset_depreciations d WHERE d.asset_id = ${fixedAssets.id} AND d.is_deleted = 0), 0)`;

function assetView(asset: AssetRow, groupName: string, posted: ReadonlyMap<string, FinancialDecimal>, disposalVoucher: number | string | null): FixedAsset {
  const isDisposed = asset.status === 'disposed';
  const accumulated = [...posted.values()].reduce((sum, amount) => sum.add(amount), fin(asset.openingAccumulated));
  const lastPostedMonth = [...posted.keys()].pop() ?? null;
  // the amount of the next month; of a disposed or a fully depreciated asset there is none
  const next = isDisposed ? [] : pendingDepreciation(asset, posted, lastDepreciationMonth(asset.purchaseDate, asset.usefulLifeMonths));
  return {
    id: asset.id, name: asset.name, note: asset.note, groupId: asset.groupId, groupName, purchaseDate: asset.purchaseDate,
    cost: fin(asset.cost).toNumber(), openingAccumulated: fin(asset.openingAccumulated).toNumber(), usefulLifeMonths: asset.usefulLifeMonths, firstMonth: asset.firstMonth,
    isOld: asset.openingVoucherId !== null, accumulated: accumulated.toNumber(), bookValue: isDisposed ? 0 : bookValueOf(asset, posted).toNumber(),
    monthlyAmount: next[0]?.amount.toNumber() ?? 0, lastPostedMonth, status: isDisposed ? 'disposed' : 'active',
    disposal: isDisposed && asset.disposalDate ? {
      date: asset.disposalDate, kind: asset.disposalKind === 'sale' ? 'sale' : 'retired', proceeds: fin(asset.disposalProceeds ?? 0).toNumber(),
      result: disposalResult(asset.cost, asset.disposalAccumulated ?? 0, asset.disposalProceeds ?? 0).toNumber(), reason: asset.disposalReason,
      voucherNumber: disposalVoucher === null ? null : Number(disposalVoucher),
    } : null,
    version: asset.version,
  };
}

export async function listFixedAssets(filter: AssetListFilter): Promise<FixedAssetList> {
  const where = and(
    eq(fixedAssets.isDeleted, 0),
    filter.status ? eq(fixedAssets.status, filter.status) : undefined,
    filter.groupId ? eq(fixedAssets.groupId, filter.groupId) : undefined,
    foldedContains([fixedAssets.name, fixedAssets.note], filter.search),
  );
  const [sums] = await orm.select({
    total: sql<number>`COUNT(*)::int`,
    cost: sql<string>`COALESCE(SUM(${fixedAssets.cost}), 0)`,
    accumulated: sql<string>`COALESCE(SUM(${fixedAssets.openingAccumulated} + ${postedSql}), 0)`,
    bookValue: sql<string>`COALESCE(SUM(CASE WHEN ${fixedAssets.status} = 'active' THEN ${fixedAssets.cost} - ${fixedAssets.openingAccumulated} - ${postedSql} ELSE 0 END), 0)`,
  }).from(fixedAssets).where(where);
  const rows = await orm.select({ asset: fixedAssets, groupName: fixedAssetGroups.name, disposalVoucher: journalVouchers.voucherNumber }).from(fixedAssets)
    .innerJoin(fixedAssetGroups, eq(fixedAssetGroups.id, fixedAssets.groupId))
    .leftJoin(journalVouchers, eq(journalVouchers.id, fixedAssets.disposalVoucherId))
    .where(where).orderBy(desc(fixedAssets.purchaseDate), desc(fixedAssets.id))
    .limit(filter.limit).offset((filter.page - 1) * filter.limit);
  const posted = await postedMonths(orm, rows.map(r => r.asset.id));
  return {
    rows: rows.map(r => assetView(r.asset, r.groupName, posted.get(r.asset.id) ?? new Map<string, FinancialDecimal>(), r.disposalVoucher)),
    total: Number(sums.total), page: filter.page, limit: filter.limit,
    totals: { cost: fin(sums.cost).toNumber(), accumulated: fin(sums.accumulated).toNumber(), bookValue: fin(sums.bookValue).toNumber() },
  };
}

export async function fixedAssetDetail(id: number): Promise<FixedAssetDetail> {
  const [found] = await orm.select({ asset: fixedAssets, groupName: fixedAssetGroups.name, disposalVoucher: journalVouchers.voucherNumber }).from(fixedAssets)
    .innerJoin(fixedAssetGroups, eq(fixedAssetGroups.id, fixedAssets.groupId))
    .leftJoin(journalVouchers, eq(journalVouchers.id, fixedAssets.disposalVoucherId))
    .where(and(eq(fixedAssets.id, id), eq(fixedAssets.isDeleted, 0)));
  if (!found) throw new NotFoundError('دارایی ثابت پیدا نشد یا ثبتش لغو شده است.');
  const { asset } = found;
  const posted = (await postedMonths(orm, [id])).get(id) ?? new Map<string, FinancialDecimal>();
  const view = assetView(asset, found.groupName, posted, found.disposalVoucher);
  const voucherColumns = { voucherId: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber, date: journalVouchers.date, description: journalVouchers.description };
  const taken = await orm.select({ ...voucherColumns, kind: fixedAssetVouchers.kind, amount: fixedAssetVouchers.amount }).from(fixedAssetVouchers)
    .innerJoin(journalVouchers, eq(journalVouchers.id, fixedAssetVouchers.voucherId))
    .where(and(eq(fixedAssetVouchers.assetId, id), eq(fixedAssetVouchers.isDeleted, 0))).orderBy(asc(journalVouchers.date), asc(journalVouchers.id));
  const ownIds = [asset.openingVoucherId, asset.disposalVoucherId].filter((v): v is number => v !== null);
  const own = ownIds.length === 0 ? [] : await orm.select({ ...voucherColumns, amount: journalVouchers.totalDebit }).from(journalVouchers).where(inArray(journalVouchers.id, ownIds)).orderBy(asc(journalVouchers.date));
  const months = await orm.select({
    month: fixedAssetDepreciations.month, amount: fixedAssetDepreciations.amount, runId: fixedAssetDepreciations.runId,
    voucherMonth: fixedAssetDepreciationRuns.month, voucherNumber: journalVouchers.voucherNumber, voucherStatus: journalVouchers.status,
  }).from(fixedAssetDepreciations)
    .innerJoin(fixedAssetDepreciationRuns, eq(fixedAssetDepreciationRuns.id, fixedAssetDepreciations.runId))
    .leftJoin(journalVouchers, eq(journalVouchers.id, fixedAssetDepreciationRuns.voucherId))
    .where(and(eq(fixedAssetDepreciations.assetId, id), eq(fixedAssetDepreciations.isDeleted, 0))).orderBy(desc(fixedAssetDepreciations.month));
  const voucherView = <K extends string>(kind: K, v: { voucherId: number; voucherNumber: number | string; date: string; description: string | null; amount: unknown }) => ({
    kind, voucherId: v.voucherId, voucherNumber: Number(v.voucherNumber), date: v.date, description: v.description ?? '', amount: fin(v.amount as string).toNumber(),
  });
  return {
    ...view,
    vouchers: [
      ...own.filter(v => v.voucherId === asset.openingVoucherId).map(v => voucherView('opening', v)),
      ...taken.map(v => voucherView(v.kind === 'sale' ? 'sale' : 'purchase', v)),
      ...own.filter(v => v.voucherId === asset.disposalVoucherId).map(v => voucherView('disposal', v)),
    ],
    months: months.map(m => ({
      month: m.month, amount: fin(m.amount).toNumber(), runId: m.runId, voucherMonth: m.voucherMonth,
      voucherNumber: m.voucherNumber === null ? null : Number(m.voucherNumber), voucherStatus: m.voucherStatus ?? '',
    })),
  };
}

/** The money on the asset accounts no asset took yet; of one group, or of every group */
export async function openFixedAssetVouchers(filter: { kind: FixedAssetVoucherKind; groupId?: number }): Promise<FixedAssetOpenVoucher[]> {
  const groups = await orm.selectDistinct({ accountId: fixedAssetGroups.assetAccountId }).from(fixedAssetGroups).where(filter.groupId ? eq(fixedAssetGroups.id, filter.groupId) : undefined);
  return listOpenAssetVouchers({ kind: filter.kind, accountIds: groups.map(g => g.accountId) }, orm);
}
