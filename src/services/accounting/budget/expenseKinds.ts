import type { DbExecutor } from '../../../db/drizzle.js';
import type { Account } from '../../../types/accounting.types.js';
import { AccountMappingService } from '../accountMapping.service.js';
import { ChartOfAccountsService } from '../chartOfAccounts.service.js';
import { otherIncomeRule } from '../incomeStatement.js';

/**
 * v12: the kinds of expense the budget and the cost centres speak of: every subsidiary account of the operating expenses and
 * of the cost of sales, as the income statement sorts them. Three things are no kind of expense here: the exchange loss,
 * which the statement shows after the operating profit, the account the cost of goods sold is posted to, which follows the sales
 * and is money that was spent when the goods were bought or made, and any account of another type. A detailed account
 * belongs to the subsidiary account above it.
 */
export interface ExpenseKinds {
  /** the subsidiary expense accounts, by code */
  kinds: Account[];
  /** of an account vouchers post to, the kind of expense it belongs to */
  kindOf: (accountId: number) => Account | undefined;
  /** the accounts behind the sales of the income statement */
  salesAccountIds: number[];
  /** every account vouchers post to that belongs to a kind */
  expenseAccountIds: number[];
}

export async function readExpenseKinds(tx?: DbExecutor): Promise<ExpenseKinds> {
  const chart = await ChartOfAccountsService.getAllAccounts(tx);
  const byId = new Map(chart.map(account => [account.id, account]));
  const subsidiaryOf = (start: Account): Account | undefined => {
    const climbed = new Set<number>();
    for (let account: Account | undefined = start; account && !climbed.has(account.id); account = account.parentId ? byId.get(account.parentId) : undefined) {
      if (account.level === 'subsidiary') return account;
      climbed.add(account.id);
    }
    return undefined;
  };
  const isOther = await otherIncomeRule(tx);
  const [goodsSold] = await AccountMappingService.resolveAccounts(['costOfGoodsSoldCode'], tx);
  const goodsSoldId = goodsSold ? subsidiaryOf(byId.get(goodsSold.id) ?? goodsSold)?.id : undefined;
  const isKind = (account: Account) => (account.accountType === 'expense' || account.accountType === 'cost_of_sales')
    && account.id !== goodsSoldId && !isOther(account);

  const kinds = chart.filter(account => account.level === 'subsidiary' && isKind(account));
  const kindIds = new Set(kinds.map(account => account.id));
  const kindByAccount = new Map<number, Account>();
  const salesAccountIds: number[] = [];
  for (const account of chart) {
    const subsidiary = subsidiaryOf(account);
    if (!subsidiary) continue;
    if (kindIds.has(subsidiary.id)) kindByAccount.set(account.id, subsidiary);
    else if (subsidiary.accountType === 'revenue' && !isOther(subsidiary)) salesAccountIds.push(account.id);
  }
  return { kinds, kindOf: id => kindByAccount.get(id), salesAccountIds, expenseAccountIds: [...kindByAccount.keys()] };
}
