import { eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { productionProjects } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { priceShareTitle, projectOfUse, type PriceShareUse } from '../../lib/accounting/priceShare.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { Account, JournalVoucher } from '../../types.js';
import { AccountMappingService } from './accountMapping.service.js';
import { withExchangeDifference } from './documentExchangeDifference.js';
import { projectWipBalances } from './projectWipBalance.js';
import { CLOSED_PROJECT_STATUSES } from './projectWipHealth.js';
import { VoucherService } from './voucher.service.js';

/**
 * v12: the vouchers of a purchase price corrected after the goods entered the stock.
 *
 * The correction itself (`purchase_correction`): the change of what the supplier is owed against the inventory account for the
 * goods still in stock, and against the account each outgoing row had taken its cost to for the goods that left (cost of
 * sales, the project's work in progress, consumption without a project, waste, stock difference). A line that was first taken
 * for donated goods gives its value back from «درآمد کالای اهدایی».
 *
 * Goods that left before the correction and come back after it (the void of an invoice, a released allocation) bring their
 * share of it back: `postPriceShareReturn` moves it from the same account to the inventory.
 */
type VoucherLine = Parameters<typeof VoucherService.createJournalVoucher>[0]['items'][number];
type Detail = Pick<VoucherLine, 'detailedType' | 'detailedId' | 'detailedName'>;

export const PURCHASE_CORRECTION_MODULE = 'purchase_correction';
export const PRICE_SHARE_REFERENCE_PREFIX = 'PRICE-SHARE-';

export interface StockPart { itemType: string | null; amount: FinancialDecimal }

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
 * The share of a project: its work in progress while it is open. A closed or deleted project has no such balance any more, and
 * an open one never goes below zero, so the rest is a production variance, as for a delivery above the project's cost.
 */
async function projectRows(tx: DbExecutor, projectId: number, amount: FinancialDecimal, description: string): Promise<VoucherLine[]> {
  const [project] = await tx.select({ code: productionProjects.projectCode, title: productionProjects.title, status: productionProjects.status, isDeleted: productionProjects.isDeleted })
    .from(productionProjects).where(eq(productionProjects.id, projectId));
  const label = project ? project.title || project.code : `پروژهٔ ${projectId}`;
  const detail: Detail = { detailedType: 'project', detailedId: projectId, detailedName: label };
  const open = project !== undefined && project.isDeleted !== 1 && !CLOSED_PROJECT_STATUSES.includes(String(project.status));
  let inProgress = open ? amount : fin(0);
  if (open && amount.isNegative()) {
    const balance = fin((await projectWipBalances(tx, [projectId])).get(projectId) ?? 0);
    if (balance.lessThan(amount.negate())) inProgress = balance.isPositive() ? balance.negate() : fin(0);
  }
  const rest = amount.subtract(inProgress);
  const rows: VoucherLine[] = [];
  if (!inProgress.isZero()) rows.push(rialRow((await account(AccountMappingService.getWorkInProgressAccount(tx), 'کالای در جریان ساخت')).id, inProgress, `${description}، پروژهٔ ${label}`, detail));
  if (!rest.isZero()) rows.push(rialRow((await account(AccountMappingService.getProductionVarianceAccount(tx), 'اختلاف بهای تولید')).id, rest, `${description}، پروژهٔ ${label}`, detail));
  return rows;
}

async function useAccount(tx: DbExecutor, use: Exclude<PriceShareUse, `project:${number}`>): Promise<Account> {
  const title = priceShareTitle(use);
  switch (use) {
    case 'sale': return account(AccountMappingService.getCostOfGoodsSoldAccount(tx), title);
    case 'consumption': return account(AccountMappingService.getUnassignedConsumptionAccount(tx), title);
    case 'waste': return account(AccountMappingService.getWasteExpenseAccount(tx), title);
    case 'count': return account(AccountMappingService.getInventoryCountDifferenceAccount(tx), title);
  }
}

/** The rows of what left the stock; `amount` is what the cost of that use rises by */
async function useRows(tx: DbExecutor, uses: ReadonlyMap<PriceShareUse, FinancialDecimal>, description: string): Promise<VoucherLine[]> {
  const rows: VoucherLine[] = [];
  for (const [use, amount] of uses) {
    if (amount.isZero()) continue;
    const projectId = projectOfUse(use);
    if (projectId !== null) rows.push(...await projectRows(tx, projectId, amount, description));
    else {
      const title = priceShareTitle(use);
      const { id } = await useAccount(tx, use as Exclude<PriceShareUse, `project:${number}`>);
      rows.push(rialRow(id, amount, `${description}، ${title}`, { detailedType: 'other', detailedName: title }));
    }
  }
  return rows;
}

export interface PurchaseCorrectionVoucherInput {
  correctionId: number;
  refNumber: string;
  date: string;
  reason: string;
  /** what the supplier is owed more (or less, with a minus), in the currency of the document */
  supplier: { partyId: number | null; name: string; amount: FinancialDecimal; currency: string; exchangeRate: DecimalValue };
  /** the change of the donated goods' income in rials */
  donated: FinancialDecimal;
  stock: readonly StockPart[];
  uses: ReadonlyMap<PriceShareUse, FinancialDecimal>;
  userId?: number;
  username?: string;
}

/** The draft voucher of a correction; null when it moves no money (a line only marked as donated) */
export async function issuePurchaseCorrectionVoucher(tx: DbExecutor, input: PurchaseCorrectionVoucherInput): Promise<JournalVoucher | null> {
  const description = `اصلاح بهای خرید سند ${input.refNumber}`;
  const supplierDetail: Detail = { detailedType: 'supplier', detailedId: input.supplier.partyId, detailedName: input.supplier.name || 'تأمین‌کننده' };
  const rows = [...await stockRows(tx, input.stock, description), ...await useRows(tx, input.uses, description)];
  if (!input.donated.isZero()) {
    const donated = await account(AccountMappingService.getDonatedGoodsIncomeAccount(tx), 'درآمد کالای اهدایی');
    rows.push(rialRow(donated.id, input.donated.negate(), `${description}، کالای اهدایی`, supplierDetail));
  }
  const { amount } = input.supplier;
  const payables = amount.isZero() ? null : await account(AccountMappingService.getTradePayablesAccount(tx), 'حساب‌های پرداختنی تجاری');
  if (payables) {
    rows.push({
      accountId: payables.id, ...supplierDetail, currency: input.supplier.currency, exchangeRate: input.supplier.exchangeRate,
      description: `${description}، ${amount.isPositive() ? 'افزایش' : 'کاهش'} طلب تأمین‌کننده`,
      debit: amount.isNegative() ? amount.negate() : 0, credit: amount.isPositive() ? amount : 0,
    });
  }
  if (rows.length === 0) return null;
  const items = payables ? await withExchangeDifference(tx, rows, {
    accountId: payables.id, detailedType: 'supplier', partyId: input.supplier.partyId, of: description, keepsRate: amount.isNegative(),
  }) : rows;
  return VoucherService.createJournalVoucher({
    date: input.date,
    voucherType: 'general',
    status: 'draft',
    description: `${description}: ${input.reason}`,
    referenceModule: PURCHASE_CORRECTION_MODULE,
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
}

/** The share of a price correction that goods bring back; posted right after the vouchers of the void or release */
export async function postPriceShareReturn(
  tx: DbExecutor,
  source: { sourceId: number; refNumber: string; date: string; userId?: number; username?: string },
  parts: readonly PriceShareReturn[],
): Promise<JournalVoucher | null> {
  const uses = new Map<PriceShareUse, FinancialDecimal>();
  const stock: StockPart[] = [];
  for (const part of parts) {
    const amount = part.amount.round(0);
    if (amount.isZero()) continue;
    stock.push({ itemType: part.itemType, amount });
    uses.set(part.use, (uses.get(part.use) ?? fin(0)).subtract(amount));
  }
  const description = `برگشت سهم اصلاح بهای خرید همراه کالای سند ${source.refNumber}`;
  const items = [...await stockRows(tx, stock, description), ...await useRows(tx, uses, description)];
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
