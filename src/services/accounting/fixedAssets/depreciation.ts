import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { fixedAssetDepreciationRuns, fixedAssetDepreciations, fixedAssetGroups, fixedAssets, journalVouchers } from '../../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import { monthLastDay, pendingDepreciation, type DepreciationOverview, type DepreciationRun } from '../../../lib/accounting/fixedAssets.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { LockHierarchyLevel, sortIdsForLocking, validateLockOrder } from '../../../lib/lockOrder.js';
import { money } from '../../../lib/money.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { jalaliMonthLabel } from '../../../utils/calendarDate.js';
import { formatPersianNumber } from '../../../utils/persianNumber.js';
import { AccountMappingService } from '../accountMapping.service.js';
import { assertPostingAccounts } from '../postingAccounts.js';
import { VoucherService } from '../voucher.service.js';
import type { AssetActor } from './assetGroups.js';
import { postedMonths, voidAssetVoucher, type AssetRow, type GroupRow } from './assetRegister.js';
import { DEPRECIATION_MODULE } from './assetVouchers.js';
import { lastFinishedMonth, voucherMonthsOf } from './bookMonths.js';

/**
 * v12 evaluation: the monthly depreciation voucher. One press makes a draft voucher for every finished month that still lacks
 * the depreciation of an asset, dated the last day of the month: the expense of the month against the accumulated depreciation
 * of each group. A month that is locked or in a closed year goes into the voucher of the first open month after it. The timer
 * (`depreciationWorker.ts`) makes the month just ended by itself. An asset's month is posted once (`uq_fixed_asset_depreciations_asset_month`).
 */
interface PendingRow { asset: AssetRow; group: GroupRow; month: string; amount: FinancialDecimal }
interface PendingVoucher { month: string; rows: PendingRow[] }

const SYSTEM_USER = 'system';
const totalOf = (rows: ReadonlyArray<{ amount: FinancialDecimal }>) => rows.reduce((sum, r) => sum.add(r.amount), fin(0));
const otherMonthsOf = (run: PendingVoucher) => [...new Set(run.rows.map(r => r.month))].filter(m => m !== run.month).sort();

/** What is due: the rows of every live asset up to the last finished month, by the month of their voucher */
async function pendingVouchers(db: DbExecutor, options: { lock: boolean; today?: string }): Promise<{ vouchers: PendingVoucher[]; waiting: string[]; lastFinished: string }> {
  const query = db.select({ asset: fixedAssets, group: fixedAssetGroups }).from(fixedAssets)
    .innerJoin(fixedAssetGroups, eq(fixedAssetGroups.id, fixedAssets.groupId))
    .where(and(eq(fixedAssets.isDeleted, 0), eq(fixedAssets.status, 'active')))
    .orderBy(asc(fixedAssets.id));
  // a disposal, an edit of the life and a second press wait for this one
  const assets = await (options.lock ? query.for('update', { of: fixedAssets }) : query);
  const lastFinished = await lastFinishedMonth(options.today);
  const posted = await postedMonths(db, assets.map(a => a.asset.id));
  const due: PendingRow[] = assets.flatMap(({ asset, group }) =>
    pendingDepreciation(asset, posted.get(asset.id) ?? new Map<string, FinancialDecimal>(), lastFinished).map(row => ({ asset, group, ...row })));
  const voucherMonths = await voucherMonthsOf(due.map(r => r.month).sort(), lastFinished, db);
  const byMonth = new Map<string, PendingRow[]>();
  const waiting = new Set<string>();
  for (const row of due) {
    const month = voucherMonths.get(row.month);
    if (!month) waiting.add(row.month);
    else byMonth.set(month, [...(byMonth.get(month) ?? []), row]);
  }
  return {
    vouchers: [...byMonth].sort(([a], [b]) => a.localeCompare(b)).map(([month, rows]) => ({ month, rows })),
    waiting: [...waiting].sort(), lastFinished,
  };
}

async function postRun(tx: DbExecutor, run: PendingVoucher, actor: AssetActor, isAutomatic: boolean): Promise<{ id: number; voucherNumber: number }> {
  const expense = await AccountMappingService.resolveAccount('depreciationExpenseAccountCode', tx);
  if (!expense) throw new ValidationError('سرفصل «هزینه استهلاک» پیدا نشد؛ آن را در نگاشت حساب‌ها تعیین کنید.', undefined, 'FIXED_ASSET_ACCOUNT_MISSING');
  const byAccount = new Map<number, PendingRow[]>();
  for (const row of run.rows) byAccount.set(row.group.accumulatedAccountId, [...(byAccount.get(row.group.accumulatedAccountId) ?? []), row]);
  await assertPostingAccounts(tx, [expense.id, ...byAccount.keys()]);

  const amount = totalOf(run.rows);
  const older = otherMonthsOf(run);
  const title = `استهلاک دارایی‌های ثابت، ${jalaliMonthLabel(run.month)}${older.length > 0 ? ` (با ${older.map(jalaliMonthLabel).join('، ')})` : ''}`;
  const [row] = await tx.insert(fixedAssetDepreciationRuns).values({
    month: run.month, amount: money(amount), isAutomatic: isAutomatic ? 1 : 0, createdById: actor.userId ?? null, createdByName: actor.userFullName || actor.username || '',
  }).returning({ id: fixedAssetDepreciationRuns.id });
  const line = { currency: 'IRR', exchangeRate: 1, detailedType: 'none' };
  const assetNames = (rows: PendingRow[]) => {
    const names = [...new Set(rows.map(r => r.asset.name))];
    return names.length > 3 ? `${names.slice(0, 3).join('، ')} و ${formatPersianNumber(names.length - 3)} دارایی دیگر` : names.join('، ');
  };
  const voucher = await VoucherService.createJournalVoucher({
    date: monthLastDay(run.month), voucherType: 'adjustment', status: 'draft', description: title,
    referenceModule: DEPRECIATION_MODULE, referenceId: row.id, referenceNumber: `DEP-${run.month.replace('/', '-')}`,
    currency: 'IRR', userId: actor.userId, username: actor.username || SYSTEM_USER,
    items: [
      { ...line, accountId: expense.id, debit: amount, credit: 0, description: title },
      ...[...byAccount].map(([accountId, rows]) => ({ ...line, accountId, debit: 0, credit: totalOf(rows), description: `${title}: ${assetNames(rows)}` })),
    ],
  }, tx);
  await tx.update(fixedAssetDepreciationRuns).set({ voucherId: voucher.id }).where(eq(fixedAssetDepreciationRuns.id, row.id));
  await tx.insert(fixedAssetDepreciations).values(run.rows.map(r => ({ runId: row.id, assetId: r.asset.id, month: r.month, amount: money(r.amount) })));
  await logActivity({
    tx, ...actor, username: actor.username || SYSTEM_USER, action: 'CREATE', entity: 'fixed_asset_depreciation', entityId: String(row.id),
    description: `${isAutomatic ? 'ساخت خودکار' : 'ساخت'} سند پیش‌نویس ${title}، ${formatPersianNumber(amount.toNumber(), 4)} ریال`,
    details: { before: null, after: { month: run.month, amount: amount.toNumber(), voucherId: voucher.id, rows: run.rows.map(r => ({ assetId: r.asset.id, month: r.month, amount: r.amount.toNumber() })) } },
  });
  return { id: row.id, voucherNumber: Number(voucher.voucherNumber) };
}

/** «ساختن سندهای استهلاک»: every month that is due, oldest first, all or none */
export async function makePendingDepreciation(actor: AssetActor): Promise<{ vouchers: Array<{ month: string; voucherNumber: number }> }> {
  return idempotentTransaction(async tx => {
    const { vouchers } = await pendingVouchers(tx, { lock: true });
    if (vouchers.length === 0) throw new ConflictError('همهٔ ماه‌های تمام‌شده سند استهلاک دارند؛ چیزی برای ساختن نمانده است.', undefined, 'DEPRECIATION_NOTHING_DUE');
    const made: Array<{ month: string; voucherNumber: number }> = [];
    for (const run of vouchers) made.push({ month: run.month, voucherNumber: (await postRun(tx, run, actor, false)).voucherNumber });
    return { vouchers: made };
  });
}

/**
 * The voucher of the month just ended, made once by itself. Left to the button: an asset registered after that month (its owner
 * may still be entering the list), months before it, and a month that had a voucher before, also one that was taken back.
 */
export async function makeAutomaticDepreciation(today?: string): Promise<{ month: string; voucherNumber: number } | null> {
  const madeBefore = async (db: DbExecutor, month: string) =>
    (await db.select({ id: fixedAssetDepreciationRuns.id }).from(fixedAssetDepreciationRuns).where(eq(fixedAssetDepreciationRuns.month, month)).limit(1)).length > 0;
  // most turns end here, without a lock
  if (await madeBefore(orm, await lastFinishedMonth(today))) return null;
  return orm.transaction(async tx => {
    const { vouchers, lastFinished } = await pendingVouchers(tx, { lock: true, today });
    if (await madeBefore(tx, lastFinished)) return null;
    const registeredBy = monthLastDay(lastFinished);
    const rows = (vouchers.find(v => v.month === lastFinished)?.rows ?? []).filter(r => r.month === lastFinished && r.asset.registeredOn <= registeredBy);
    if (rows.length === 0) return null;
    return { month: lastFinished, voucherNumber: (await postRun(tx, { month: lastFinished, rows }, {}, true)).voucherNumber };
  });
}

/** Takes back a depreciation voucher, and with `includeLater` those of the months after it, newest first */
export async function voidDepreciationRun(id: number, params: { reason: string; includeLater: boolean }, actor: AssetActor): Promise<{ months: string[] }> {
  const reason = params.reason.trim();
  if (!reason) throw new ValidationError('دلیل لغو را بنویسید.', undefined, 'FIXED_ASSET_REASON_REQUIRED');
  return idempotentTransaction(async tx => {
    validateLockOrder([
      { name: 'fixedAssets', hierarchyLevel: LockHierarchyLevel.DOCUMENTS },
      { name: 'journalVoucher', hierarchyLevel: LockHierarchyLevel.JOURNAL_VOUCHERS },
    ]);
    const [asked] = await tx.select().from(fixedAssetDepreciationRuns).where(eq(fixedAssetDepreciationRuns.id, id));
    if (!asked) throw new NotFoundError('سند استهلاک پیدا نشد.');
    // the assets first, as a new run takes them, so the two never wait for each other; the runs are read after that
    const assetIds = (await tx.selectDistinct({ id: fixedAssetDepreciations.assetId }).from(fixedAssetDepreciations)
      .innerJoin(fixedAssetDepreciationRuns, eq(fixedAssetDepreciationRuns.id, fixedAssetDepreciations.runId))
      .where(params.includeLater ? gte(fixedAssetDepreciationRuns.month, asked.month) : eq(fixedAssetDepreciationRuns.id, id))).map(r => r.id);
    const assets = assetIds.length === 0 ? [] : await tx.select().from(fixedAssets).where(inArray(fixedAssets.id, sortIdsForLocking(assetIds))).orderBy(asc(fixedAssets.id)).for('update');
    const runs = await tx.select().from(fixedAssetDepreciationRuns)
      .where(and(eq(fixedAssetDepreciationRuns.status, 'active'), params.includeLater ? gte(fixedAssetDepreciationRuns.month, asked.month) : eq(fixedAssetDepreciationRuns.id, id)))
      .orderBy(desc(fixedAssetDepreciationRuns.month), desc(fixedAssetDepreciationRuns.id)).for('update');
    if (!runs.some(r => r.id === id)) throw new ConflictError('این سند استهلاک پیش‌تر لغو شده است.', undefined, 'DEPRECIATION_ALREADY_VOIDED');
    const rows = await tx.select({ assetId: fixedAssetDepreciations.assetId }).from(fixedAssetDepreciations)
      .where(and(inArray(fixedAssetDepreciations.runId, runs.map(r => r.id)), eq(fixedAssetDepreciations.isDeleted, 0)));
    const touched = new Set(rows.map(r => r.assetId));
    if ([...touched].some(assetId => !assets.some(a => a.id === assetId))) {
      throw new ConflictError('همین حالا سند استهلاک دیگری ساخته شد؛ فهرست را تازه کنید و دوباره لغو کنید.', undefined, 'DEPRECIATION_CHANGED');
    }
    const gone = assets.filter(a => touched.has(a.id) && a.status === 'disposed');
    if (gone.length > 0) {
      throw new ConflictError(
        `دارایی ${gone.map(a => `«${a.name}»`).join('، ')} با همین استهلاک فروخته یا کنار گذاشته شده است. اول آن را برگردانید، بعد این سند را لغو کنید.`,
        { assets: gone.map(a => a.id) }, 'DEPRECIATION_HAS_DISPOSED_ASSET',
      );
    }
    for (const run of runs) {
      const title = `استهلاک ${jalaliMonthLabel(run.month)}`;
      const voucherAction = run.voucherId ? (await voidAssetVoucher(tx, run.voucherId, monthLastDay(run.month), `لغو ${title}: ${reason}`, actor)).action : null;
      await tx.update(fixedAssetDepreciations).set({ isDeleted: 1 }).where(and(eq(fixedAssetDepreciations.runId, run.id), eq(fixedAssetDepreciations.isDeleted, 0)));
      await tx.update(fixedAssetDepreciationRuns).set({ status: 'voided', voidReason: reason, voidedAt: new Date().toISOString(), voidedById: actor.userId ?? null }).where(eq(fixedAssetDepreciationRuns.id, run.id));
      await logActivity({
        tx, ...actor, action: 'DELETE', entity: 'fixed_asset_depreciation', entityId: String(run.id),
        description: `لغو ${title}: ${reason}`,
        details: { before: { month: run.month, amount: fin(run.amount).toNumber(), voucherId: run.voucherId }, after: null, reason, voucherAction },
      });
    }
    return { months: runs.map(r => r.month).sort() };
  });
}

/** What the button would make now, and the live vouchers made so far, newest first */
export async function depreciationOverview(paging: { page: number; limit: number }): Promise<DepreciationOverview> {
  const { vouchers, waiting } = await pendingVouchers(orm, { lock: false });
  const live = eq(fixedAssetDepreciationRuns.status, 'active');
  const [{ total }] = await orm.select({ total: sql<number>`COUNT(*)::int` }).from(fixedAssetDepreciationRuns).where(live);
  const rows = await orm.select({ run: fixedAssetDepreciationRuns, voucherNumber: journalVouchers.voucherNumber, voucherStatus: journalVouchers.status }).from(fixedAssetDepreciationRuns)
    .leftJoin(journalVouchers, eq(journalVouchers.id, fixedAssetDepreciationRuns.voucherId))
    .where(live).orderBy(desc(fixedAssetDepreciationRuns.month), desc(fixedAssetDepreciationRuns.id))
    .limit(paging.limit).offset((paging.page - 1) * paging.limit);
  const parts = rows.length === 0 ? [] : await orm.select({ runId: fixedAssetDepreciations.runId, assetId: fixedAssetDepreciations.assetId, month: fixedAssetDepreciations.month })
    .from(fixedAssetDepreciations).where(and(inArray(fixedAssetDepreciations.runId, rows.map(r => r.run.id)), eq(fixedAssetDepreciations.isDeleted, 0)));
  return {
    pending: vouchers.map(v => ({ month: v.month, amount: totalOf(v.rows).toNumber(), assetCount: new Set(v.rows.map(r => r.asset.id)).size, otherMonths: otherMonthsOf(v) })),
    waitingMonths: waiting,
    runs: rows.map(({ run, ...v }): DepreciationRun => {
      const own = parts.filter(p => p.runId === run.id);
      return {
        id: run.id, month: run.month, amount: fin(run.amount).toNumber(), assetCount: new Set(own.map(p => p.assetId)).size,
        otherMonths: [...new Set(own.map(p => p.month))].filter(m => m !== run.month).sort(), isAutomatic: run.isAutomatic === 1,
        voucherId: run.voucherId, voucherNumber: v.voucherNumber === null ? null : Number(v.voucherNumber), voucherStatus: v.voucherStatus,
      };
    }),
    totalRuns: Number(total),
  };
}

/** The months before this one that could be posted now and are not: a disposal waits for them */
export async function unpostedMonthsBefore(tx: DbExecutor, asset: AssetRow, month: string): Promise<string[]> {
  const posted = (await postedMonths(tx, [asset.id])).get(asset.id) ?? new Map<string, FinancialDecimal>();
  const lastFinished = await lastFinishedMonth();
  const due = pendingDepreciation(asset, posted, lastFinished).map(r => r.month).filter(m => m < month);
  const targets = await voucherMonthsOf(due, lastFinished, tx);
  return due.filter(m => targets.get(m));
}

