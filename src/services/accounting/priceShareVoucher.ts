import { eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { productionProjects } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { PRICE_SHARE_TITLES, priceShareTitle, projectOfUse, type PriceShareUse } from '../../lib/accounting/priceShare.js';
import type { PurchaseCorrectionKind } from '../../lib/documents/purchaseCost.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { Account, JournalVoucher } from '../../types.js';
import { AccountMappingService } from './accountMapping.service.js';
import { withExchangeDifference } from './documentExchangeDifference.js';
import { projectWipBalances } from './projectWipBalance.js';
import { CLOSED_PROJECT_STATUSES } from './projectWipHealth.js';
import { VoucherService } from './voucher.service.js';

/**
 * v12: the vouchers of a purchase price corrected, or a cost beside it recorded, after the goods entered the stock.
 *
 * The correction itself (`purchase_correction`): the change of what the supplier is owed against the inventory account for the
 * goods still in stock, and against the account each outgoing row had taken its cost to for the goods that left (cost of
 * sales, the project's work in progress, consumption without a project, waste, stock difference). A line that was first taken
 * for donated goods gives its value back from «درآمد کالای اهدایی». A cost beside the price (`purchase_cost`) is the same
 * voucher with its own party in the place of the supplier, and the first cost of goods a stock count found stands against the
 * stock difference, with nobody to owe it to. Another price of the opening stock of an item (`opening_correction`) stands
 * against the opening capital, as its opening voucher does; that voucher, which it may share with other items, is left alone.
 *
 * Goods that left before the correction and come back after it (the void of an invoice, a released allocation) bring their
 * share of it back: `postPriceShareReturn` moves it from the same account to the inventory.
 */
type VoucherLine = Parameters<typeof VoucherService.createJournalVoucher>[0]['items'][number];
type Detail = Pick<VoucherLine, 'detailedType' | 'detailedId' | 'detailedName'>;

export const PURCHASE_CORRECTION_MODULE = 'purchase_correction';
/** its own module: a cost is no part of what the purchase report counts, so its ledger line leaves it out */
export const PURCHASE_COST_MODULE = 'purchase_cost';
/** its own module too: opening stock is no purchase */
export const OPENING_CORRECTION_MODULE = 'opening_correction';
const MODULE_OF: Record<PurchaseCorrectionKind, string> = { price: PURCHASE_CORRECTION_MODULE, cost: PURCHASE_COST_MODULE, opening: OPENING_CORRECTION_MODULE };
/** the vouchers of every kind of correction */
export const CORRECTION_MODULES: readonly string[] = Object.values(MODULE_OF);
export const PRICE_SHARE_REFERENCE_PREFIX = 'PRICE-SHARE-';

export interface StockPart { itemType: string | null; amount: FinancialDecimal }

/** What a use takes; `variance` is the part of a project's share that its production variance takes, not its work in progress */
export interface UseShare { amount: FinancialDecimal; variance: FinancialDecimal }
export type PriceShareUses = ReadonlyMap<PriceShareUse, UseShare>;

async function account(found: Promise<Account | null>, title: string): Promise<Account> {
  const row = await found;
  if (!row) throw new ValidationError(`سرفصل «${title}» برای سند اصلاح بها یافت نشد؛ آن را در نگاشت حساب‌ها تعیین کنید.`, undefined, 'PRICE_SHARE_ACCOUNT_MISSING');
  return row;
}

/** One rial row: a positive amount is a debit, a negative one a credit */
const rialRow = (accountId: number, amount: FinancialDecimal, description: string, detail: Detail): VoucherLine => ({
  accountId, ...detail, currency: 'IRR', exchangeRate: 1, description,
  debit: amount.isPositive() ? amount : 0, credit: amount.isNegative() ? amount.negate() : 0,
});

async function stockRows(tx: DbExecutor, parts: readonly StockPart[], description: string): Promise<VoucherLine[]> {
  let [raw, finished] = [fin(0), fin(0)];
  for (const { itemType, amount } of parts) {
    if (itemType === 'product') finished = finished.add(amount);
    else raw = raw.add(amount);
  }
  const rows: VoucherLine[] = [];
  if (!raw.isZero()) {
    const { id } = await account(AccountMappingService.getInventoryRawMaterialsAccount(tx), 'موجودی مواد اولیه');
    rows.push(rialRow(id, raw, description, { detailedType: 'other', detailedName: 'موجودی مواد اولیه و ملزومات' }));
  }
  if (!finished.isZero()) {
    const { id } = await account(AccountMappingService.getInventoryFinishedGoodsAccount(tx), 'موجودی کالای ساخته‌شده');
    rows.push(rialRow(id, finished, description, { detailedType: 'other', detailedName: 'موجودی محصولات نهایی و کالای ساخته‌شده' }));
  }
  return rows;
}

/**
 * The part of a project's share that goes to the production variance (6005); the rest goes to its work in progress (1402). A
 * closed or deleted project, or one whose cost its deliveries took already, has nothing in progress that could take it, and an
 * open one never goes below zero, as for a delivery above the project's cost.
 */
export async function projectShareVariance(tx: DbExecutor, projectId: number, amount: FinancialDecimal): Promise<FinancialDecimal> {
  const [project] = await tx.select({ status: productionProjects.status, isDeleted: productionProjects.isDeleted }).from(productionProjects).where(eq(productionProjects.id, projectId));
  if (project === undefined || project.isDeleted === 1 || CLOSED_PROJECT_STATUSES.includes(String(project.status))) return amount;
  const inProgress = fin((await projectWipBalances(tx, [projectId])).get(projectId) ?? 0);
  if (!inProgress.isPositive()) return amount;
  const after = inProgress.add(amount);
  return after.isNegative() ? after : fin(0);
}

async function projectRows(tx: DbExecutor, projectId: number, { amount, variance }: UseShare, description: string): Promise<VoucherLine[]> {
  const [project] = await tx.select({ code: productionProjects.projectCode, title: productionProjects.title }).from(productionProjects).where(eq(productionProjects.id, projectId));
  const label = project ? project.title || project.code : `پروژهٔ ${projectId}`;
  const detail: Detail = { detailedType: 'project', detailedId: projectId, detailedName: label };
  const inProgress = amount.subtract(variance);
  const rows: VoucherLine[] = [];
  if (!inProgress.isZero()) rows.push(rialRow((await account(AccountMappingService.getWorkInProgressAccount(tx), 'کالای در جریان ساخت')).id, inProgress, `${description}، پروژهٔ ${label}`, detail));
  if (!variance.isZero()) rows.push(rialRow((await account(AccountMappingService.getProductionVarianceAccount(tx), 'اختلاف بهای تولید')).id, variance, `${description}، پروژهٔ ${label}`, detail));
  return rows;
}

async function accountOfUse(tx: DbExecutor, use: Exclude<PriceShareUse, `project:${number}`>): Promise<Account> {
  const title = priceShareTitle(use);
  switch (use) {
    case 'sale': return account(AccountMappingService.getCostOfGoodsSoldAccount(tx), title);
    case 'consumption': return account(AccountMappingService.getUnassignedConsumptionAccount(tx), title);
    case 'waste': return account(AccountMappingService.getWasteExpenseAccount(tx), title);
    case 'converted':
    case 'count': return account(AccountMappingService.getInventoryCountDifferenceAccount(tx), title);
    case 'donated': return account(AccountMappingService.getDonatedGoodsIncomeAccount(tx), title);
  }
}

/** The rows of what left the stock; `amount` is what the cost of that use rises by */
async function rowsOfUses(tx: DbExecutor, uses: PriceShareUses, description: string): Promise<VoucherLine[]> {
  const rows: VoucherLine[] = [];
  for (const [use, share] of uses) {
    const { amount } = share;
    if (amount.isZero() && share.variance.isZero()) continue;
    const projectId = projectOfUse(use);
    if (projectId !== null) rows.push(...await projectRows(tx, projectId, share, description));
    else {
      const title = priceShareTitle(use);
      const { id } = await accountOfUse(tx, use as Exclude<PriceShareUse, `project:${number}`>);
      rows.push(rialRow(id, amount, `${description}، ${title}`, { detailedType: 'other', detailedName: title }));
    }
  }
  return rows;
}

export interface PurchaseCorrectionVoucherInput {
  correctionId: number;
  kind: PurchaseCorrectionKind;
  /** what the correction is, for the voucher and its rows */
  title: string;
  refNumber: string;
  date: string;
  /** the title with the reason of the user */
  description: string;
  /** what the supplier, or the party of a cost, is owed more (or less, with a minus), in its currency */
  supplier: { partyId: number | null; name: string; amount: FinancialDecimal; currency: string; exchangeRate: DecimalValue };
  /** the change of the donated goods' income in rials */
  donated: FinancialDecimal;
  /** what the goods a stock count found are worth more, in rials */
  found: FinancialDecimal;
  /** what the opening stock is worth more, in rials */
  opening: FinancialDecimal;
  /** one for each corrected line, whose goods are rounded to the rial by themselves */
  stock: readonly StockPart[];
  uses: PriceShareUses;
  userId?: number;
  username?: string;
}

/** The draft voucher of a correction; null when it moves no money (a line only marked as donated) */
export async function issuePurchaseCorrectionVoucher(tx: DbExecutor, input: PurchaseCorrectionVoucherInput): Promise<JournalVoucher | null> {
  const description = input.title;
  const supplierDetail: Detail = { detailedType: 'supplier', detailedId: input.supplier.partyId, detailedName: input.supplier.name || 'تأمین‌کننده' };
  const rows = [...await stockRows(tx, input.stock, description), ...await rowsOfUses(tx, input.uses, description)];
  if (!input.donated.isZero()) {
    const donated = await account(AccountMappingService.getDonatedGoodsIncomeAccount(tx), 'درآمد کالای اهدایی');
    rows.push(rialRow(donated.id, input.donated.negate(), `${description}، کالای اهدایی`, supplierDetail));
  }
  if (!input.found.isZero()) {
    const count = await account(AccountMappingService.getInventoryCountDifferenceAccount(tx), PRICE_SHARE_TITLES.count);
    rows.push(rialRow(count.id, input.found.negate(), `${description}، کالای پیداشده`, { detailedType: 'other', detailedName: PRICE_SHARE_TITLES.count }));
  }
  if (!input.opening.isZero()) {
    const capital = await account(AccountMappingService.getOpeningCapitalAccount(tx), 'سرمایه اولیه');
    rows.push(rialRow(capital.id, input.opening.negate(), description, { detailedType: 'other', detailedName: 'سرمایه اولیه' }));
  }
  const { amount } = input.supplier;
  const payables = amount.isZero() ? null : await account(AccountMappingService.getTradePayablesAccount(tx), 'حساب‌های پرداختنی تجاری');
  if (payables) {
    rows.push({
      accountId: payables.id, ...supplierDetail, currency: input.supplier.currency, exchangeRate: input.supplier.exchangeRate,
      description: `${description}، ${amount.isPositive() ? 'افزایش' : 'کاهش'} طلب ${input.supplier.name || 'تأمین‌کننده'}`,
      debit: amount.isNegative() ? amount.negate() : 0, credit: amount.isPositive() ? amount : 0,
    });
  }
  if (rows.length === 0) return null;
  const items = payables ? await withExchangeDifference(tx, rows, {
    accountId: payables.id, detailedType: 'supplier', partyId: input.supplier.partyId, of: description, keepsRate: amount.isNegative(), roundedParts: input.stock.length,
  }) : rows;
  return VoucherService.createJournalVoucher({
    date: input.date,
    voucherType: 'general',
    status: 'draft',
    description: input.description,
    referenceModule: MODULE_OF[input.kind],
    referenceId: input.correctionId,
    referenceNumber: input.refNumber,
    currency: input.supplier.currency,
    userId: input.userId,
    username: input.username,
    items,
  }, tx);
}

export interface PriceShareReturn {
  itemType: string | null;
  use: PriceShareUse;
  /** what the goods bring back into the stock above the cost they were recorded with (a minus takes it out again) */
  amount: FinancialDecimal;
  /** the part of it that stands on the project's production variance */
  variance: FinancialDecimal;
}

/** All goods of a Kardex row come back (or leave again, for a row that had come in) with the share it carried */
export const shareBroughtBack = (itemType: string | null, share: { use: PriceShareUse; amount: FinancialDecimal; variance: FinancialDecimal }, leaves = false): PriceShareReturn => ({
  itemType, use: share.use, amount: leaves ? share.amount.negate() : share.amount, variance: leaves ? share.variance.negate() : share.variance,
});

/**
 * The share of a price correction that goods bring back, out of the accounts it was posted to; right after the vouchers of the
 * void or release.
 */
export async function postPriceShareReturn(
  tx: DbExecutor,
  source: { sourceId: number; refNumber: string; date: string; userId?: number; username?: string },
  parts: readonly PriceShareReturn[],
): Promise<JournalVoucher | null> {
  const uses = new Map<PriceShareUse, UseShare>();
  const stock: StockPart[] = [];
  for (const { itemType, use, amount, variance } of parts) {
    if (amount.isZero()) continue;
    stock.push({ itemType, amount });
    const before = uses.get(use) ?? { amount: fin(0), variance: fin(0) };
    uses.set(use, { amount: before.amount.subtract(amount), variance: before.variance.subtract(variance) });
  }
  const description = `برگشت سهم اصلاح بها همراه کالای سند ${source.refNumber}`;
  const items = [...await stockRows(tx, stock, description), ...await rowsOfUses(tx, uses, description)];
  if (items.length === 0) return null;
  return VoucherService.createJournalVoucher({
    date: source.date,
    voucherType: 'general',
    status: 'draft',
    description,
    referenceModule: 'inventory',
    referenceId: source.sourceId,
    referenceNumber: `${PRICE_SHARE_REFERENCE_PREFIX}${source.refNumber}`,
    currency: 'IRR',
    userId: source.userId,
    username: source.username,
    items,
  }, tx);
}
