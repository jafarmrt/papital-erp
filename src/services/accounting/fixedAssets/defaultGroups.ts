import { and, eq, inArray } from 'drizzle-orm';
import { orm } from '../../../db/drizzle.js';
import { accounts, fixedAssetGroups } from '../../../db/schema.js';
import { DEFAULT_FIXED_ASSET_GROUPS, DEFAULT_FIXED_ASSET_MIN_COST, isFixedAssetAccount } from '../../../lib/accounting/fixedAssets.js';
import { money } from '../../../lib/money.js';

/**
 * v12 evaluation: the standard chart of accounts calls it: an install with no group yet gets the four usual ones, on the accounts
 * it has. The migration that made these tables did the same for an install whose chart was already there.
 */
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
