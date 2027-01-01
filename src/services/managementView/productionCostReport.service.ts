import { and, inArray } from 'drizzle-orm';
import { journalVoucherItems } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import {
  PRODUCTION_COST_KINDS, type ProductionCostAccount, type ProductionCostFigures, type ProductionCostKind, type ProductionCostParams, type ProductionCostReport,
} from '../../lib/reports/productionCostReport.js';
import { periodBuckets } from '../../lib/reports/reportPeriods.js';
import { readUncountedDrafts } from '../accounting/uncountedDrafts.js';
import { notOpeningOrClosing, readProductionAccounts, readProductionLedger, readUnissuedWork } from './productionCostQuery.js';

/**
 * v12: «هزینهٔ تولید در برابر بهای محصول»; read only. The meaning of each figure is in `productionCostReport.ts`, what counts in
 * `productionCostQuery.ts`.
 */

interface Sums extends Record<ProductionCostKind | 'products' | 'wipChange' | 'unissuedWork', FinancialDecimal> {}

const emptySums = (): Sums => ({
  materials: fin(0), wages: fin(0), salaries: fin(0), waste: fin(0), other: fin(0), products: fin(0), wipChange: fin(0), unissuedWork: fin(0),
});

const text = (value: FinancialDecimal): string => value.round(4).toString();

function figuresOf(sums: Sums): ProductionCostFigures {
  const spent = PRODUCTION_COST_KINDS.reduce((total, kind) => total.add(sums[kind]), fin(0));
  const gap = spent.subtract(sums.products).subtract(sums.wipChange);
  return {
    ...(Object.fromEntries(PRODUCTION_COST_KINDS.map(kind => [kind, text(sums[kind])])) as Record<ProductionCostKind, string>),
    spent: text(spent),
    products: text(sums.products),
    wipChange: text(sums.wipChange),
    gap: text(gap),
    gapPercent: sums.products.greaterThan(0) ? gap.multiply(100).divide(sums.products).round(1).toNumber() : null,
    unissuedWork: text(sums.unissuedWork),
  };
}

export async function productionCostReport({ from, to, includeDrafts }: ProductionCostParams): Promise<ProductionCostReport> {
  const range = { from, to };
  if (from > to) throw new ValidationError('آغاز بازه گزارش پس از پایان آن است.', undefined, 'REPORT_RANGE_INVALID');
  const months = periodBuckets(range, 'month');
  if (!months) throw new ValidationError('بازه گزارش بیش از اندازه ماه دارد؛ بازه را کوتاه‌تر کنید.', undefined, 'REPORT_PERIODS_TOO_MANY');

  const chart = await readProductionAccounts();
  const [ledger, unissued, drafts] = await Promise.all([
    readProductionLedger(range, months, chart, includeDrafts),
    readUnissuedWork(range, months),
    readUncountedDrafts({
      startDate: from, endDate: to, includeDrafts,
      rows: { of: 'cost', condition: and(inArray(journalVoucherItems.accountId, [...chart.production, ...chart.outside]), notOpeningOrClosing)! },
    }),
  ]);

  const byMonth = new Map(months.map(month => [month.key, emptySums()]));
  const totals = emptySums();
  const other = new Map<number, FinancialDecimal>();
  const outside = new Map<number, FinancialDecimal>();
  const addTo = (accounts: Map<number, FinancialDecimal>, id: number, amount: FinancialDecimal) => accounts.set(id, (accounts.get(id) ?? fin(0)).add(amount));
  for (const { month, accountId, kind, amount } of ledger) {
    if (chart.outside.has(accountId)) {
      addTo(outside, accountId, amount);
      continue;
    }
    if (kind === 'other') addTo(other, accountId, amount);
    for (const sums of [byMonth.get(month)!, totals]) {
      // a product takes its cost off these accounts
      sums[kind] = kind === 'products' ? sums.products.subtract(amount) : sums[kind].add(amount);
      if (chart.wip.has(accountId)) sums.wipChange = sums.wipChange.add(amount);
    }
  }
  for (const [month, amount] of unissued) {
    for (const sums of [byMonth.get(month)!, totals]) sums.unissuedWork = sums.unissuedWork.add(amount);
  }

  const listOf = (accounts: Map<number, FinancialDecimal>): ProductionCostAccount[] => [...accounts]
    .filter(([, amount]) => !amount.isZero())
    .sort(([, a], [, b]) => b.compareTo(a))
    .map(([id, amount]) => ({ code: chart.names.get(id)?.code ?? '', name: chart.names.get(id)?.name ?? '', amount: text(amount) }));

  return {
    range,
    months: months.map(({ key, label }) => ({ key, label, ...figuresOf(byMonth.get(key)!) })),
    totals: figuresOf(totals),
    otherAccounts: listOf(other),
    outsideAccounts: listOf(outside),
    drafts,
  };
}
