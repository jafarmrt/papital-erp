import { eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { warehouses } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { fin, FinancialMath, type FinancialDecimal } from '../../lib/financialDecimal.js';
import {
  INVENTORY_UNKNOWN_WAREHOUSE, type InventoryValueParams, type InventoryValueReport, type InventoryValueRow, type InventoryValueSort,
  type InventoryWarehouseTotal,
} from '../../lib/reports/inventoryValueReport.js';
import { rangeDayCount } from '../../lib/reports/reportPeriods.js';
import { wacDiffersFromReplay } from '../inventory/kardexReplay.js';
import { stockValuationOn, type StockValuation } from '../inventory/stockValuation.js';
import { inventoryLedgerCheck, workInProgressOn } from '../reports/inventoryLedgerCheck.js';

/**
 * v12: «ارزش انبار» (`GET /reports/inventory-value`), the stock of each item on a day with its cost and value. The stock and
 * the cost come from the Kardex (`stockValuationOn`); this counts, filters, sorts and pages them on the server and puts the
 * ledger's stock accounts of the same day beside the total. The ledger knows no warehouse, category or idle stock, so the
 * line needs the whole list. It joins the stock and the ledger, two packages that import neither each other, so it stands in
 * the management view (package 19 of `PACKAGE_MAP.txt`).
 */

export interface InventoryValueAccess {
  /** a reader of the ledger reports: the line of the ledger and the work in progress */
  ledger: boolean;
  voidedLimit: number;
}

export type InventoryValueRequest = Omit<InventoryValueParams, 'limit'> & {
  /** none: every row (Excel and print) */
  limit: number | null;
};

interface ValuedRow {
  row: InventoryValueRow;
  value: FinancialDecimal;
  /** the balance is below zero in some place, also when the others make up for it */
  negative: boolean;
  /** the card of the item holds another cost than the Kardex makes; of today only, and of live items as in the stock health report */
  costDiffers: boolean;
}

const str = (value: FinancialDecimal): string => value.round(4).toString();

const idleDaysOf = (stock: StockValuation, asOf: string): number | null => {
  const since = stock.lastOut ?? stock.firstIn;
  return since === null ? null : rangeDayCount({ from: since, to: asOf }) - 1;
};

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byCode = (a: ValuedRow, b: ValuedRow) => compareText(a.row.code, b.row.code) || a.row.itemId - b.row.itemId;
const byValue = (a: ValuedRow, b: ValuedRow) => b.value.compareTo(a.value) || byCode(a, b);
const ORDER: Record<InventoryValueSort, (a: ValuedRow, b: ValuedRow) => number> = {
  value: byValue,
  idle: (a, b) => (b.row.idleDays ?? -1) - (a.row.idleDays ?? -1) || byValue(a, b),
  code: byCode,
};

function warehouseTotals(stocks: StockValuation[]): InventoryWarehouseTotal[] {
  const totals = new Map<number | null, { code: string | null; name: string; itemCount: number; value: FinancialDecimal }>();
  for (const stock of stocks) {
    for (const { warehouse, quantity } of stock.places) {
      const key = warehouse?.id ?? null;
      const total = totals.get(key)
        ?? { code: warehouse?.code ?? null, name: warehouse?.name || warehouse?.code || INVENTORY_UNKNOWN_WAREHOUSE, itemCount: 0, value: fin(0) };
      totals.set(key, { ...total, itemCount: total.itemCount + 1, value: total.value.add(quantity.multiply(stock.unitCost)) });
    }
  }
  return [...totals.entries()]
    .sort(([a], [b]) => (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER))
    .map(([, total]) => ({ ...total, value: str(total.value) }));
}

function valuedRow(stock: StockValuation, asOf: string, today: string, warehouseId: number | null): ValuedRow | null {
  const places = warehouseId === null ? stock.places : stock.places.filter(place => place.warehouse?.id === warehouseId);
  if (places.length === 0) return null;
  const quantity = FinancialMath.sum(places.map(place => place.quantity));
  const value = quantity.multiply(stock.unitCost);
  const stockOfItem = FinancialMath.sum(stock.places.map(place => place.quantity));
  return {
    value,
    negative: places.some(place => place.quantity.isNegative()),
    costDiffers: asOf === today && !stock.deleted && wacDiffersFromReplay(stock.cardCost, stock.unitCost, stockOfItem),
    row: {
      itemId: stock.itemId,
      code: stock.code,
      name: stock.name,
      unit: stock.unit,
      category: stock.category,
      deleted: stock.deleted,
      quantity: str(quantity),
      warehouses: places.map(place => ({
        code: place.warehouse?.code ?? null,
        name: place.warehouse?.name || place.warehouse?.code || INVENTORY_UNKNOWN_WAREHOUSE,
        quantity: str(place.quantity),
      })),
      unitCost: str(stock.unitCost),
      value: str(value),
      lastCost: stock.lastCost,
      lastOut: stock.lastOut,
      firstIn: stock.firstIn,
      idleDays: idleDaysOf(stock, asOf),
    },
  };
}

async function warehouseOf(code: string | null | undefined): Promise<{ id: number; code: string; name: string } | null> {
  if (!code) return null;
  const [warehouse] = await orm.select({ id: warehouses.id, code: warehouses.code, name: warehouses.name }).from(warehouses).where(eq(warehouses.code, code));
  if (!warehouse) throw new ValidationError(`انبار «${code}» تعریف نشده است.`, undefined, 'INVENTORY_VALUE_WAREHOUSE_UNKNOWN');
  return { ...warehouse, name: warehouse.name || warehouse.code };
}

export async function inventoryValueReport(params: InventoryValueRequest, access: InventoryValueAccess): Promise<InventoryValueReport> {
  const { asOf } = params;
  const today = await businessTodayIsoDate();
  if (asOf > today) {
    throw new ValidationError('تاریخ گزارش پس از امروز است؛ موجودی و ارزش انبار فقط تا امروز معلوم است.', undefined, 'INVENTORY_VALUE_FUTURE_DATE');
  }
  const warehouse = await warehouseOf(params.warehouse);
  const category = params.category || null;
  const idle = params.idle ?? null;
  const stocks = (await stockValuationOn(asOf, category)).filter(stock => idle === null || (idleDaysOf(stock, asOf) ?? -1) >= idle);
  const valued = stocks.map(stock => valuedRow(stock, asOf, today, warehouse?.id ?? null)).filter((row): row is ValuedRow => row !== null).sort(ORDER[params.sort]);
  const totalValue = FinancialMath.sum(valued.map(({ value }) => value));

  const filtered = warehouse !== null || category !== null || idle !== null;
  const ledgerUnavailable = !access.ledger ? 'no_access' as const : filtered ? 'filtered' as const : null;
  const [ledger, workInProgress] = ledgerUnavailable ? [null, null] : await Promise.all([
    inventoryLedgerCheck({ asOf, reportNet: str(totalValue), voidedLimit: access.voidedLimit }),
    workInProgressOn(asOf),
  ]);

  const limit = params.limit ?? Math.max(1, valued.length);
  // a page past the end is the last one, so a list that got shorter never shows an empty page
  const page = Math.min(params.limit === null ? 1 : params.page, Math.max(1, Math.ceil(valued.length / limit)));
  return {
    asOf,
    warehouse: warehouse && { code: warehouse.code, name: warehouse.name },
    rows: valued.slice((page - 1) * limit, page * limit).map(({ row }) => row),
    total: valued.length,
    page,
    limit,
    totals: {
      itemCount: valued.length,
      value: str(totalValue),
      withoutCost: valued.filter(({ row }) => fin(row.quantity).isPositive() && !fin(row.unitCost).isPositive()).length,
      negative: valued.filter(({ negative }) => negative).length,
      costDiffers: valued.filter(({ costDiffers }) => costDiffers).length,
    },
    warehouses: warehouseTotals(stocks),
    ledger,
    workInProgress,
    ledgerUnavailable,
  };
}
