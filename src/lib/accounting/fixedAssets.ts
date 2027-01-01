import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';
import { isoToJalaliDate, jalaliMonthLength, toStorageDate } from '../../utils/calendarDate.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';

/**
 * v12 evaluation: fixed assets and their depreciation, the rules the server and the page share. An asset loses the same amount
 * every month from the month after its purchase to the end of its useful life. A month is `YYYY/MM` of the Jalali calendar;
 * amounts are whole rials, and the last month takes what rounding left.
 */
export const FIXED_ASSET_PERMISSION = 'accounting.fixed_assets';
export const FIXED_ASSET_TEXT_MAX = 300;
export const FIXED_ASSET_MAX_LIFE_MONTHS = 600;
/** an asset bought before the first month of the books is «قدیمی»: its earlier depreciation is one opening figure */
export const FIXED_ASSET_BOOKS_START = '1405/01';

/** What a new install starts with. The useful lives and the least cost are proposals, for the accountant to confirm */
export const DEFAULT_FIXED_ASSET_GROUPS = [
  { name: 'ماشین‌آلات و تجهیزات', assetCode: '2001', accumulatedCode: '2101', usefulLifeMonths: 120 },
  { name: 'ابزار و قالب', assetCode: '2002', accumulatedCode: '2103', usefulLifeMonths: 60 },
  { name: 'اثاثیه اداری', assetCode: '2003', accumulatedCode: '2102', usefulLifeMonths: 60 },
  { name: 'رایانه و تجهیزات دیجیتال', assetCode: '2003', accumulatedCode: '2102', usefulLifeMonths: 36 },
] as const;
/** 40 million toman, in rials (the owner's decision of 11 Dey 1405) */
export const DEFAULT_FIXED_ASSET_MIN_COST = 400_000_000;

/**
 * v12 request 20: a fixed asset by the rule of the balance sheet (`accountingReport.service.ts`: an asset whose code does not
 * begin with 1 is not a current one); accumulated depreciation, on the credit side, is not bought.
 */
export function isFixedAssetAccount(account: { code: string; accountType: string | null; nature?: string | null }): boolean {
  return account.accountType === 'asset' && !account.code.startsWith('1') && account.nature !== 'credit';
}

// ---------------------------------------------------------------- months

export const isMonthKey = (value: unknown): value is string => typeof value === 'string' && /^\d{4}\/(0[1-9]|1[0-2])$/.test(value);

export function monthIndexOf(month: string): number {
  const [year, number] = month.split('/').map(Number);
  return year * 12 + number - 1;
}

export function monthOfIndex(index: number): string {
  return `${Math.floor(index / 12)}/${String((index % 12) + 1).padStart(2, '0')}`;
}

/** The Jalali month of an ISO day */
export function monthOfDay(day: string): string {
  return isoToJalaliDate(day).slice(0, 7);
}

export const addMonths = (month: string, count: number): string => monthOfIndex(monthIndexOf(month) + count);

export function monthFirstDay(month: string): string {
  return toStorageDate(`${month}/01`) || '';
}

export function monthLastDay(month: string): string {
  const [year, number] = month.split('/').map(Number);
  return toStorageDate(`${month}/${jalaliMonthLength(year, number)}`) || '';
}

// ---------------------------------------------------------------- depreciation

/** The last month an asset of this life is depreciated */
export function lastDepreciationMonth(purchaseDate: string, usefulLifeMonths: number): string {
  return addMonths(monthOfDay(purchaseDate), usefulLifeMonths);
}

/** Months of an older asset before the first one depreciated in the books, never more than its life */
export function monthsBeforeBooks(purchaseDate: string, usefulLifeMonths: number, firstMonth: string): number {
  const passed = monthIndexOf(firstMonth) - monthIndexOf(monthOfDay(purchaseDate)) - 1;
  return Math.max(0, Math.min(usefulLifeMonths, passed));
}

/** The depreciation those months come to: the opening figure the form proposes */
export function proposedOpeningAccumulated(cost: DecimalValue, purchaseDate: string, usefulLifeMonths: number, firstMonth: string): FinancialDecimal {
  const passed = monthsBeforeBooks(purchaseDate, usefulLifeMonths, firstMonth);
  return passed >= usefulLifeMonths ? fin(cost) : fin(cost).multiply(passed).divide(usefulLifeMonths).round(0);
}

export interface DepreciableAsset {
  cost: DecimalValue;
  openingAccumulated: DecimalValue;
  purchaseDate: string;
  usefulLifeMonths: number;
  firstMonth: string;
}

export interface MonthAmount { month: string; amount: FinancialDecimal }

/**
 * The months not depreciated yet, up to and including `through`, each with its amount: what is left of the asset divided
 * equally over the months left of its life. So whatever was posted before (also at another useful life, or with a month
 * skipped), the whole is the cost and never more.
 */
export function pendingDepreciation(asset: DepreciableAsset, posted: ReadonlyMap<string, DecimalValue>, through: string): MonthAmount[] {
  const months: string[] = [];
  const last = monthIndexOf(lastDepreciationMonth(asset.purchaseDate, asset.usefulLifeMonths));
  for (let index = monthIndexOf(asset.firstMonth); index <= last; index++) {
    if (!posted.has(monthOfIndex(index))) months.push(monthOfIndex(index));
  }
  let left = bookValueOf(asset, posted);
  const pending: MonthAmount[] = [];
  for (const [position, month] of months.entries()) {
    if (month > through || !left.isPositive()) break;
    const monthsLeft = months.length - position;
    const amount = monthsLeft === 1 ? left : floorRial(left.divide(monthsLeft));
    if (amount.isPositive()) pending.push({ month, amount });
    left = left.subtract(amount);
  }
  return pending;
}

const floorRial = (value: FinancialDecimal): FinancialDecimal => {
  const rounded = value.round(0);
  return rounded.greaterThan(value) ? rounded.subtract(1) : rounded;
};

/** What is left of the cost after the opening figure and the posted months */
export function bookValueOf(asset: Pick<DepreciableAsset, 'cost' | 'openingAccumulated'>, posted: ReadonlyMap<string, DecimalValue>): FinancialDecimal {
  return [...posted.values()].reduce<FinancialDecimal>((left, amount) => left.subtract(amount), fin(asset.cost).subtract(asset.openingAccumulated));
}

/** Profit of a disposal, a loss with a minus: the money of the sale less what the asset was still worth in the books */
export function disposalResult(cost: DecimalValue, accumulated: DecimalValue, proceeds: DecimalValue): FinancialDecimal {
  return fin(proceeds).subtract(fin(cost).subtract(accumulated));
}

/** «۱۰ سال»، «۲ سال و ۶ ماه»، «۸ ماه» */
export function usefulLifeText(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return [years > 0 && `${formatPersianNumber(years)} سال`, rest > 0 && `${formatPersianNumber(rest)} ماه`].filter(Boolean).join(' و ');
}

// ---------------------------------------------------------------- what the page reads

export interface FixedAssetGroup {
  id: number;
  name: string;
  assetAccountId: number;
  assetAccountCode: string;
  assetAccountName: string;
  accumulatedAccountId: number;
  accumulatedAccountCode: string;
  accumulatedAccountName: string;
  usefulLifeMonths: number;
  minCost: number;
  isActive: boolean;
  version: number;
  /** live assets, disposed ones too: the accounts of such a group stay */
  assetCount: number;
}

export interface FixedAssetAccountOption { id: number; code: string; name: string }

export interface FixedAssetSetup {
  groups: FixedAssetGroup[];
  assetAccounts: FixedAssetAccountOption[];
  accumulatedAccounts: FixedAssetAccountOption[];
  /** «۷۰۱۵ هزینه استهلاک …» of the account mapping; null when none is found */
  expenseAccount: FixedAssetAccountOption | null;
  /** the first month an older asset is depreciated here; its opening voucher is dated the first day of it */
  openingMonth: string;
  today: string;
}

export type FixedAssetStatus = 'active' | 'disposed';
export type FixedAssetVoucherKind = 'purchase' | 'sale';

export interface FixedAsset {
  id: number;
  name: string;
  note: string;
  groupId: number;
  groupName: string;
  purchaseDate: string;
  cost: number;
  openingAccumulated: number;
  usefulLifeMonths: number;
  firstMonth: string;
  /** an asset older than the books, entered with an opening voucher */
  isOld: boolean;
  /** the opening figure and every posted month, draft vouchers too */
  accumulated: number;
  bookValue: number;
  monthlyAmount: number;
  lastPostedMonth: string | null;
  status: FixedAssetStatus;
  disposal: { date: string; kind: 'sale' | 'retired'; proceeds: number; result: number; reason: string; voucherNumber: number | null } | null;
  version: number;
}

export interface FixedAssetList {
  rows: FixedAsset[];
  total: number;
  page: number;
  limit: number;
  /** of every asset of the filter, not only of the page */
  totals: { cost: number; accumulated: number; bookValue: number };
}

export interface FixedAssetDetail extends FixedAsset {
  vouchers: Array<{ kind: FixedAssetVoucherKind | 'opening' | 'disposal'; voucherId: number; voucherNumber: number; date: string; amount: number; description: string }>;
  months: Array<{ month: string; amount: number; runId: number; voucherNumber: number | null; voucherMonth: string; voucherStatus: string }>;
}

/** Money on a fixed asset account that no asset holds yet: a payment for one, or the money of a sale */
export interface FixedAssetOpenVoucher {
  voucherId: number;
  voucherNumber: number;
  date: string;
  description: string;
  accountId: number;
  accountName: string;
  amount: number;
  /** what no asset took yet */
  remaining: number;
}

export interface DepreciationRun {
  id: number;
  month: string;
  amount: number;
  assetCount: number;
  /** the older months it carries beside its own */
  otherMonths: string[];
  isAutomatic: boolean;
  voucherId: number | null;
  voucherNumber: number | null;
  voucherStatus: string | null;
}

export interface DepreciationOverview {
  /** the vouchers one press of the button makes, oldest first */
  pending: Array<{ month: string; amount: number; assetCount: number; otherMonths: string[] }>;
  /** months of a closed or locked time that wait for the present month to end */
  waitingMonths: string[];
  runs: DepreciationRun[];
  totalRuns: number;
}

// ---------------------------------------------------------------- the checks of the forms

export interface FixedAssetVoucherPart { voucherId: number; amount: string | number }

export function fixedAssetLifeProblem(months: unknown): string {
  const value = Number(months);
  return Number.isInteger(value) && value >= 1 && value <= FIXED_ASSET_MAX_LIFE_MONTHS ? '' : `عمر مفید باید از ۱ ماه تا ${formatPersianNumber(FIXED_ASSET_MAX_LIFE_MONTHS / 12)} سال باشد.`;
}

/** «از مبلغ … به بالا»: why something is too cheap for its group, or an empty text */
export function fixedAssetMinCostProblem(cost: DecimalValue, group: { name: string; minCost: DecimalValue }, amountText: (rials: number) => string): string {
  if (fin(cost).greaterThanOrEqual(group.minCost)) return '';
  return `در گروه «${group.name}» چیزی دارایی ثابت است که دست‌کم ${amountText(fin(group.minCost).toNumber())} خریده شده باشد؛ ارزان‌تر از آن هزینهٔ همان ماه است.`;
}
