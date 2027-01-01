import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { accounts, fixedAssetGroups, fixedAssets } from '../../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import {
  DEFAULT_FIXED_ASSET_GROUPS, DEFAULT_FIXED_ASSET_MIN_COST, fixedAssetLifeProblem, usefulLifeText, type FixedAssetGroup, type FixedAssetSetup,
} from '../../../lib/accounting/fixedAssets.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { businessTodayIsoDate } from '../../../lib/businessClock.js';
import { fin } from '../../../lib/financialDecimal.js';
import { money } from '../../../lib/money.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { assertRecordVersion } from '../../recordVersion.js';
import { AccountMappingService } from '../accountMapping.service.js';
import { assertPostingAccounts } from '../postingAccounts.js';
import { isFixedAssetAccount } from '../treasury/expenseProject.js';
import { openingMonthOfBooks } from './bookMonths.js';

/** v12 evaluation: the groups of fixed assets: their two ledger accounts, usual useful life and the least cost of an asset */
export interface AssetActor { userId?: number; username?: string; userFullName?: string; ipAddress?: string }

export interface AssetGroupInput {
  name: string;
  assetAccountId: number;
  accumulatedAccountId: number;
  usefulLifeMonths: number;
  minCost: number | string;
  isActive?: boolean;
}

const assetAccount = alias(accounts, 'asset_account');
const accumulatedAccount = alias(accounts, 'accumulated_account');

/** Called at start: an install with no group yet gets the four usual ones, on the accounts of the standard chart it has */
export async function seedFixedAssetGroups(): Promise<number> {
  return orm.transaction(async tx => {
    const [any] = await tx.select({ id: fixedAssetGroups.id }).from(fixedAssetGroups).limit(1);
    if (any) return 0;
    const codes = [...new Set(DEFAULT_FIXED_ASSET_GROUPS.flatMap(g => [g.assetCode, g.accumulatedCode]))];
    const chart = await tx.select({ id: accounts.id, code: accounts.code, accountType: accounts.accountType, nature: accounts.nature }).from(accounts)
      .where(and(inArray(accounts.code, codes), eq(accounts.isDeleted, 0)));
    // an install that gave one of these codes to something else gets no group on it: the accountant makes their own
    const assetOf = (code: string) => chart.find(a => a.code === code && isFixedAssetAccount(a))?.id;
    const accumulatedOf = (code: string) => chart.find(a => a.code === code && a.accountType === 'asset' && a.nature === 'credit')?.id;
    const values = DEFAULT_FIXED_ASSET_GROUPS.flatMap(group => {
      const assetAccountId = assetOf(group.assetCode);
      const accumulatedAccountId = accumulatedOf(group.accumulatedCode);
      return assetAccountId && accumulatedAccountId
        ? [{ name: group.name, assetAccountId, accumulatedAccountId, usefulLifeMonths: group.usefulLifeMonths, minCost: money(DEFAULT_FIXED_ASSET_MIN_COST) }]
        : [];
    });
    if (values.length === 0) return 0;
    return (await tx.insert(fixedAssetGroups).values(values).onConflictDoNothing().returning({ id: fixedAssetGroups.id })).length;
  });
}

export async function listFixedAssetGroups(db: DbExecutor = orm): Promise<FixedAssetGroup[]> {
  const rows = await db.select({
    group: fixedAssetGroups,
    assetCode: assetAccount.code, assetName: assetAccount.name, accumulatedCode: accumulatedAccount.code, accumulatedName: accumulatedAccount.name,
    assetCount: sql<number>`(SELECT COUNT(*)::int FROM ${fixedAssets} WHERE ${fixedAssets.groupId} = ${fixedAssetGroups.id} AND ${fixedAssets.isDeleted} = 0)`,
  }).from(fixedAssetGroups)
    .innerJoin(assetAccount, eq(assetAccount.id, fixedAssetGroups.assetAccountId))
    .innerJoin(accumulatedAccount, eq(accumulatedAccount.id, fixedAssetGroups.accumulatedAccountId))
    .orderBy(asc(assetAccount.code), asc(fixedAssetGroups.id));
  return rows.map(({ group, ...r }) => ({
    id: group.id, name: group.name,
    assetAccountId: group.assetAccountId, assetAccountCode: r.assetCode, assetAccountName: r.assetName,
    accumulatedAccountId: group.accumulatedAccountId, accumulatedAccountCode: r.accumulatedCode, accumulatedAccountName: r.accumulatedName,
    usefulLifeMonths: group.usefulLifeMonths, minCost: fin(group.minCost).toNumber(), isActive: group.isActive === 1, version: group.version, assetCount: Number(r.assetCount),
  }));
}

export async function fixedAssetSetup(): Promise<FixedAssetSetup> {
  const today = await businessTodayIsoDate();
  const posting = await orm.select({ id: accounts.id, code: accounts.code, name: accounts.name, accountType: accounts.accountType, nature: accounts.nature })
    .from(accounts)
    .where(and(eq(accounts.isDeleted, 0), eq(accounts.level, 'subsidiary'), sql`COALESCE(${accounts.isActive}, 1) = 1`, eq(accounts.accountType, 'asset')))
    .orderBy(asc(accounts.code));
  const option = ({ id, code, name }: { id: number; code: string; name: string }) => ({ id, code, name });
  const expense = await AccountMappingService.resolveAccount('depreciationExpenseAccountCode');
  return {
    groups: await listFixedAssetGroups(),
    assetAccounts: posting.filter(isFixedAssetAccount).map(option),
    accumulatedAccounts: posting.filter(a => !a.code.startsWith('1') && a.nature === 'credit').map(option),
    expenseAccount: expense ? option(expense) : null,
    openingMonth: await openingMonthOfBooks(orm, today),
    today,
  };
}

async function checkedGroup(tx: DbExecutor, input: AssetGroupInput, exceptId?: number) {
  const name = input.name.trim();
  if (!name) throw new ValidationError('نام گروه را بنویسید.', undefined, 'FIXED_ASSET_GROUP_INVALID');
  const lifeProblem = fixedAssetLifeProblem(input.usefulLifeMonths);
  if (lifeProblem) throw new ValidationError(lifeProblem, undefined, 'FIXED_ASSET_GROUP_INVALID');
  const minCost = fin(input.minCost).round(4);
  if (minCost.isNegative()) throw new ValidationError('کمترین بهای دارایی نمی‌تواند منفی باشد.', undefined, 'FIXED_ASSET_GROUP_INVALID');
  await assertPostingAccounts(tx, [input.assetAccountId, input.accumulatedAccountId]);
  const chosen = await tx.select({ id: accounts.id, code: accounts.code, accountType: accounts.accountType, nature: accounts.nature }).from(accounts)
    .where(inArray(accounts.id, [input.assetAccountId, input.accumulatedAccountId]));
  const asset = chosen.find(a => a.id === input.assetAccountId);
  const accumulated = chosen.find(a => a.id === input.accumulatedAccountId);
  if (!asset || !isFixedAssetAccount(asset)) {
    throw new ValidationError('حساب بهای گروه باید یک حساب دارایی ثابت (با ماهیت بدهکار) باشد.', undefined, 'FIXED_ASSET_GROUP_INVALID');
  }
  if (!accumulated || accumulated.accountType !== 'asset' || accumulated.nature !== 'credit' || accumulated.code.startsWith('1')) {
    throw new ValidationError('حساب استهلاک انباشتهٔ گروه باید یک حساب دارایی ثابت با ماهیت بستانکار باشد.', undefined, 'FIXED_ASSET_GROUP_INVALID');
  }
  const [namesake] = await tx.select({ id: fixedAssetGroups.id }).from(fixedAssetGroups).where(eq(fixedAssetGroups.name, name));
  if (namesake && namesake.id !== exceptId) throw new ConflictError(`گروه «${name}» از قبل هست.`, undefined, 'FIXED_ASSET_GROUP_NAME_TAKEN');
  return {
    name, assetAccountId: input.assetAccountId, accumulatedAccountId: input.accumulatedAccountId, usefulLifeMonths: input.usefulLifeMonths,
    minCost: money(minCost), isActive: input.isActive === false ? 0 : 1,
  };
}

const auditOf = (group: { name: string; assetAccountId: number; accumulatedAccountId: number; usefulLifeMonths: number; minCost: unknown; isActive: number }) => ({
  name: group.name, assetAccountId: group.assetAccountId, accumulatedAccountId: group.accumulatedAccountId,
  usefulLifeMonths: group.usefulLifeMonths, minCost: fin(group.minCost as string).toNumber(), isActive: group.isActive,
});

export async function createFixedAssetGroup(input: AssetGroupInput, actor: AssetActor): Promise<{ id: number }> {
  return idempotentTransaction(async tx => {
    const values = await checkedGroup(tx, input);
    const [row] = await tx.insert(fixedAssetGroups).values(values).returning({ id: fixedAssetGroups.id });
    await logActivity({
      tx, ...actor, action: 'CREATE', entity: 'fixed_asset_group', entityId: String(row.id),
      description: `تعریف گروه دارایی ثابت «${values.name}» با عمر مفید ${usefulLifeText(values.usefulLifeMonths)}`,
      details: { before: null, after: auditOf(values) },
    });
    return row;
  });
}

/** The accounts of a group stay while an asset is in it: what was posted for that asset is on them */
export async function updateFixedAssetGroup(id: number, input: AssetGroupInput & { version: number }, actor: AssetActor): Promise<{ id: number }> {
  return idempotentTransaction(async tx => {
    const [before] = await tx.select().from(fixedAssetGroups).where(eq(fixedAssetGroups.id, id)).for('update');
    if (!before) throw new NotFoundError('گروه دارایی پیدا نشد.');
    assertRecordVersion(before, input.version, `گروه «${before.name}»`);
    const values = await checkedGroup(tx, input, id);
    if (values.assetAccountId !== before.assetAccountId || values.accumulatedAccountId !== before.accumulatedAccountId) {
      const [used] = await tx.select({ id: fixedAssets.id }).from(fixedAssets).where(and(eq(fixedAssets.groupId, id), eq(fixedAssets.isDeleted, 0))).limit(1);
      if (used) {
        throw new ConflictError(`گروه «${before.name}» دارایی ثبت‌شده دارد و حساب‌هایش عوض نمی‌شود؛ برای حساب‌های دیگر یک گروه تازه بسازید.`, undefined, 'FIXED_ASSET_GROUP_IN_USE');
      }
    }
    await tx.update(fixedAssetGroups).set(values).where(eq(fixedAssetGroups.id, id));
    await logActivity({
      tx, ...actor, action: 'UPDATE', entity: 'fixed_asset_group', entityId: String(id),
      description: `ویرایش گروه دارایی ثابت «${values.name}»`,
      details: { before: auditOf(before), after: auditOf(values) },
    });
    return { id };
  });
}
