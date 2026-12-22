import { fin, FinancialMath, type DecimalValue } from '../financialDecimal';
import type { UncountedDrafts } from './uncountedDrafts';

/**
 * v12: one contract and one calculation of «نسبت‌ها و سلامت مالی» (`GET /accounting/reports/financial-ratios`). The server
 * reads the amounts (`src/services/accounting/financialRatios.ts`) and `financialRatiosOf` makes every ratio of them.
 *
 * - A ratio whose divisor is zero or less has no value (`null`, «—» on the screen), never a made-up 0, 99 or a turnover
 *   over one rial.
 * - Turnovers are of the period the income figures are of (`periodDays` days), and the days of stock follow from it.
 * - No debt is not a danger, debt without assets and a loss without sales are; levels and score compare the exact ratio.
 */

export type RatioStatus = 'excellent' | 'good' | 'warning' | 'danger';

/** the amounts the ratios are made of, all in the one currency of the report */
export interface RatioAmounts {
  totalCurrentAssets: number;
  totalNonCurrentAssets: number;
  /** the current assets without the stock among them */
  quickAssets: number;
  totalCurrentLiabilities: number;
  /** the equity accounts and the profit of the period not closed to them yet */
  totalEquity: number;
  /** the sales; income that is not of sales is in the net profit only */
  totalRevenue: number;
  totalCostOfSales: number;
  grossProfit: number;
  operatingProfit: number;
  netProfit: number;
  /** cash boxes and bank accounts, without cheques */
  cashAndBankBalance: number;
  /** received cheques that are not cash yet: in the box, sent to the bank, bounced */
  chequesReceivableBalance: number;
  /** every account of the customers' group and the mapped one; what customers paid ahead is with the liabilities */
  receivablesBalance: number;
  /** every stock account: raw materials, work in progress, finished goods and the rest of the group */
  inventoryBalance: number;
}

/** what one currency holds and owes, in that currency (decimal text) */
export interface CurrencyBalances {
  currency: string;
  cash: string;
  /** customers and their cheques that are not cash yet */
  receivables: string;
  /** suppliers and the cheques paid to them that have not cleared yet */
  payables: string;
  net: string;
}

export interface FinancialRatiosReport extends RatioAmounts {
  /** the draft vouchers up to the day, not in the amounts (sent beside the report) */
  drafts?: UncountedDrafts;
  asOfDate?: string;
  currency?: string;
  /** the first day the income figures are of: the first counted voucher after the last closed year; null without one */
  periodStart: string | null;
  /** their last day: the day of the report, at most today */
  periodEnd: string;
  periodDays: number;
  totalAssets: number;
  totalLiabilities: number;
  netWorkingCapital: number;
  // Liquidity
  currentRatio: number | null;
  quickRatio: number | null;
  cashRatio: number | null;
  // Solvency and leverage, percent
  debtRatio: number | null;
  debtToEquityRatio: number | null;
  equityRatio: number | null;
  // Profitability, percent
  grossMargin: number | null;
  operatingMargin: number | null;
  netProfitMargin: number | null;
  returnOnAssets: number | null;
  returnOnEquity: number | null;
  // Activity in the period
  assetTurnover: number | null;
  receivablesTurnover: number | null;
  inventoryTurnover: number | null;
  inventoryTurnoverDays: number | null;
  status: {
    liquidity: RatioStatus | null;
    solvency: RatioStatus | null;
    profitability: RatioStatus | null;
    efficiency: RatioStatus | null;
    /** 0 to 100; null when every total of the report is zero */
    overallScore: number | null;
  };
  currencyBalances: CurrencyBalances[];
}

export type FinancialRatios = Omit<FinancialRatiosReport, 'drafts' | 'asOfDate' | 'currency' | 'periodStart' | 'periodEnd' | 'currencyBalances'>;

/** amount ÷ divisor × times; nothing when the divisor is zero or less */
function ratio(amount: DecimalValue, divisor: DecimalValue, decimals: number, times = 1): number | null {
  if (!fin(divisor).isPositive()) return null;
  return fin(amount).multiply(times).divide(divisor, decimals).toNumber();
}

/** the digits the levels and the score compare, so a ratio just under a bound is not lifted over it by the shown rounding */
const EXACT = 10;

/** the first level whose bound the value reaches, else the last one */
function levelOf(value: number | null, levels: Array<[RatioStatus, (v: number) => boolean]>, otherwise: RatioStatus): RatioStatus | null {
  if (value === null) return null;
  return levels.find(([, reaches]) => reaches(value))?.[0] ?? otherwise;
}

interface ScoreParts {
  current: number | null;
  quick: number | null;
  debt: number | null;
  margin: number | null;
  owes: boolean;
  /** owes nothing, has assets and no overdrawn current ones */
  covered: boolean;
  quickCovered: boolean;
  isLoss: boolean;
}

/** starts at 50; a part that has no value adds nothing, no debt counts as well covered, and a loss without sales as a loss */
function scoreOf({ current, quick, debt, margin, owes, covered, quickCovered, isLoss }: ScoreParts): number {
  let score = 50;
  if (covered || (current !== null && current >= 1.5)) score += 15;
  else if (current !== null) score += current >= 1 ? 5 : -15;

  if (quickCovered || (quick !== null && quick >= 1)) score += 10;
  else if (quick !== null && quick < 0.7) score -= 10;

  if (debt === null) score -= owes ? 15 : 0;
  else if (debt <= 50) score += 15;
  else if (debt > 70) score -= 15;

  if (isLoss) score -= 20;
  else if (margin !== null && margin >= 15) score += 15;
  else if (margin !== null && margin >= 5) score += 5;

  return Math.max(0, Math.min(100, score));
}

const DAYS_OF_YEAR = 365;

export function financialRatiosOf(a: RatioAmounts, periodDays: number): FinancialRatios {
  const totalAssets = FinancialMath.add(a.totalCurrentAssets, a.totalNonCurrentAssets);
  const totalLiabilities = a.totalCurrentLiabilities;
  const owes = fin(totalLiabilities).isPositive();
  const hasAssets = fin(totalAssets).isPositive();
  const covered = !owes && hasAssets && !fin(a.totalCurrentAssets).isNegative();
  const isLoss = fin(a.netProfit).isNegative();
  const hasAmounts = [a.totalCurrentAssets, a.totalNonCurrentAssets, totalLiabilities, a.totalEquity, a.totalRevenue, a.totalCostOfSales, a.operatingProfit, a.netProfit]
    .some(amount => !fin(amount).isZero());

  const currentRatio = (decimals: number) => ratio(a.totalCurrentAssets, totalLiabilities, decimals);
  const quickRatio = (decimals: number) => ratio(a.quickAssets, totalLiabilities, decimals);
  const debtRatio = (decimals: number) => ratio(totalLiabilities, totalAssets, decimals, 100);
  const netProfitMargin = (decimals: number) => ratio(a.netProfit, a.totalRevenue, decimals, 100);
  // the levels of the turnover are of a year, so a shorter or longer period is read at its yearly pace
  const yearlyTurnover = periodDays > 0 ? ratio(fin(a.totalRevenue).multiply(DAYS_OF_YEAR), fin(totalAssets).multiply(periodDays), EXACT) : null;

  return {
    ...a,
    periodDays,
    totalAssets,
    totalLiabilities,
    netWorkingCapital: FinancialMath.subtract(a.totalCurrentAssets, totalLiabilities),
    currentRatio: currentRatio(2),
    quickRatio: quickRatio(2),
    cashRatio: ratio(a.cashAndBankBalance, totalLiabilities, 2),
    debtRatio: debtRatio(1),
    debtToEquityRatio: ratio(totalLiabilities, a.totalEquity, 1, 100),
    equityRatio: ratio(a.totalEquity, totalAssets, 1, 100),
    grossMargin: ratio(a.grossProfit, a.totalRevenue, 1, 100),
    operatingMargin: ratio(a.operatingProfit, a.totalRevenue, 1, 100),
    netProfitMargin: netProfitMargin(1),
    returnOnAssets: ratio(a.netProfit, totalAssets, 1, 100),
    returnOnEquity: ratio(a.netProfit, a.totalEquity, 1, 100),
    assetTurnover: ratio(a.totalRevenue, totalAssets, 2),
    receivablesTurnover: ratio(a.totalRevenue, fin(a.receivablesBalance).add(a.chequesReceivableBalance), 2),
    inventoryTurnover: ratio(a.totalCostOfSales, a.inventoryBalance, 2),
    // the days the stock of the end of the period lasts at the pace of the period
    inventoryTurnoverDays: periodDays > 0 && fin(a.inventoryBalance).isPositive() ? ratio(a.inventoryBalance, a.totalCostOfSales, 0, periodDays) : null,
    status: {
      liquidity: !owes ? (covered ? 'excellent' : null)
        : levelOf(currentRatio(EXACT), [['excellent', v => v >= 2], ['good', v => v >= 1.2], ['warning', v => v >= 1]], 'danger'),
      solvency: owes && !hasAssets ? 'danger' : levelOf(debtRatio(EXACT), [['excellent', v => v <= 40], ['good', v => v <= 65]], 'warning'),
      profitability: isLoss ? 'danger' : levelOf(netProfitMargin(EXACT), [['excellent', v => v >= 20], ['good', v => v >= 8]], 'warning'),
      efficiency: levelOf(yearlyTurnover, [['excellent', v => v >= 1.5], ['good', v => v >= 0.8]], 'warning'),
      overallScore: hasAmounts
        ? scoreOf({ current: currentRatio(EXACT), quick: quickRatio(EXACT), debt: debtRatio(EXACT), margin: netProfitMargin(EXACT), owes, covered, quickCovered: covered && !fin(a.quickAssets).isNegative(), isLoss })
        : null,
    },
  };
}
