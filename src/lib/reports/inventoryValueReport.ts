import { formatPersianNumber, toPersianDigits } from '../../utils/persianNumber.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import type { LedgerCheckUnavailable, ReportLedgerCheck } from './ledgerCheck.js';
import { reportDayFileName, type ReportCell, type ReportSheet } from './reportExport.js';

/**
 * v12: the contract of «ارزش انبار», shared by the server (`GET /reports/inventory-value`) and its tab of
 * «گزارش‌های مدیریتی»: the stock of each item on a day, its weighted average cost on that day and their product.
 *
 * - The quantity is the Kardex up to the end of the day, per warehouse. A voided document is not counted, also when it was
 *   voided after that day, so a document entered again after its void counts once.
 * - The unit cost is the weighted average cost the same rows make, in the order they were registered; for today it is the
 *   cost on the item's card. The cost is one per item, not per warehouse.
 * - `lastCost` says where that cost comes from, and `idleDays` how long nothing has left the stock.
 * - The total stands beside the stock accounts of the general ledger on the same day; only the whole list has that line.
 */

export const INVENTORY_VALUE_TITLE = 'ارزش انبار';

export const INVENTORY_VALUE_SORTS = ['value', 'idle', 'code'] as const;
export type InventoryValueSort = typeof INVENTORY_VALUE_SORTS[number];
export const INVENTORY_VALUE_SORT_LABELS: Record<InventoryValueSort, string> = {
  value: 'بیشترین ارزش',
  idle: 'بیشترین روز بی خروج',
  code: 'کد کالا',
};

/** «کالای بی خروج»: at least this many days without anything leaving the stock */
export const INVENTORY_IDLE_DAYS = [30, 90, 180, 365] as const;
export type InventoryIdleDays = typeof INVENTORY_IDLE_DAYS[number];
export const inventoryIdleLabel = (days: number): string => `${formatPersianNumber(days)} روز یا بیشتر`;

export const INVENTORY_VALUE_DEFAULT_LIMIT = 50;
export const INVENTORY_VALUE_MAX_LIMIT = 200;

export interface InventoryValueFilters {
  /** warehouse code */
  warehouse?: string | null;
  category?: string | null;
  idle?: InventoryIdleDays | null;
}

export interface InventoryValueParams extends InventoryValueFilters {
  /** the day of the report, ISO; the stock at its end */
  asOf: string;
  sort: InventoryValueSort;
  page: number;
  limit: number;
}

/** where the unit cost comes from; `item_card` is the cost typed on the item, when no movement carries one */
export type InventoryCostKind = 'purchase' | 'price_correction' | 'purchase_cost' | 'production' | 'conversion' | 'opening' | 'count' | 'item_card';
export const INVENTORY_COST_KIND_LABELS: Record<InventoryCostKind, string> = {
  purchase: 'خرید',
  price_correction: 'اصلاح بها',
  purchase_cost: 'هزینهٔ خرید',
  production: 'تولید',
  conversion: 'تبدیل کالا',
  opening: 'موجودی اول',
  count: 'شمارش انبار',
  item_card: 'کارت کالا',
};

export interface InventoryLastCost {
  kind: InventoryCostKind;
  /** ISO day; none for the item's card */
  date: string | null;
  /** number of the document */
  ref: string | null;
}

export interface InventoryWarehouseQuantity {
  /** none for a place that names no warehouse */
  code: string | null;
  name: string;
  quantity: string;
}

export interface InventoryValueRow {
  itemId: number;
  code: string;
  name: string;
  unit: string | null;
  category: string | null;
  /** the item was deleted after that day */
  deleted: boolean;
  /** of the chosen warehouse, else of all of them */
  quantity: string;
  warehouses: InventoryWarehouseQuantity[];
  unitCost: string;
  value: string;
  /** none for stock without a cost */
  lastCost: InventoryLastCost | null;
  /** ISO day of the last movement out of the stock, transfers between warehouses aside */
  lastOut: string | null;
  /** ISO day of the first movement into the stock */
  firstIn: string | null;
  /** days since the last movement out, or since the first one in when nothing has left */
  idleDays: number | null;
}

export interface InventoryWarehouseTotal {
  code: string | null;
  name: string;
  itemCount: number;
  value: string;
}

export interface InventoryWorkInProgress {
  account: { code: string; name: string };
  approved: string;
  draft: string;
  total: string;
}

export interface InventoryValueReport {
  asOf: string;
  /** the chosen warehouse, also when it holds nothing on that day */
  warehouse: { code: string; name: string } | null;
  rows: InventoryValueRow[];
  total: number;
  page: number;
  limit: number;
  totals: {
    itemCount: number;
    value: string;
    /** stock without a cost, counted as worth nothing */
    withoutCost: number;
    /** items whose Kardex is below zero on that day, in total or in one place */
    negative: number;
    /** items whose card holds another cost than their Kardex makes; only in the list of today */
    costDiffers: number;
  };
  /** every warehouse with stock on that day under the other filters, whatever warehouse is chosen */
  warehouses: InventoryWarehouseTotal[];
  ledger: ReportLedgerCheck | null;
  /** materials that left the warehouses for projects, from the ledger on the same day */
  workInProgress: InventoryWorkInProgress | null;
  ledgerUnavailable: LedgerCheckUnavailable | null;
}

export const INVENTORY_UNKNOWN_WAREHOUSE = 'محل ناشناخته';
export const INVENTORY_WORK_IN_PROGRESS_LABEL = 'مواد در دست پروژه‌ها';

export function defaultInventoryValueParams(todayIso: string): InventoryValueParams {
  return { asOf: todayIso, warehouse: null, category: null, idle: null, sort: 'value', page: 1, limit: INVENTORY_VALUE_DEFAULT_LIMIT };
}

/** the query of the report's address; an empty filter is not sent */
export function inventoryValueSearch(params: Partial<InventoryValueParams> & { export?: boolean }): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    query.set(key, String(value));
  }
  return query.toString();
}

const faDay = (iso: string | null): string => (iso ? toPersianDigits(isoToJalaliDate(iso)) : '');

/** «خرید»; «بی بها» for stock without a cost, «نامشخص» for one that only came back from elsewhere with its cost */
export function inventoryCostKindText(row: Pick<InventoryValueRow, 'lastCost' | 'unitCost'>): string {
  if (row.lastCost) return INVENTORY_COST_KIND_LABELS[row.lastCost.kind];
  return Number(row.unitCost) > 0 ? 'نامشخص' : 'بی بها';
}

/** «خرید، ۱۴۰۵/۰۸/۱۲» */
export function inventoryCostText(row: Pick<InventoryValueRow, 'lastCost' | 'unitCost'>): string {
  return [inventoryCostKindText(row), faDay(row.lastCost?.date ?? null)].filter(Boolean).join('، ');
}

/** «۱۴۰۵/۰۷/۰۱», or «خروجی نداشته» */
export function inventoryLastOutText(row: Pick<InventoryValueRow, 'lastOut'>): string {
  return row.lastOut ? faDay(row.lastOut) : 'خروجی نداشته';
}

/** the last movement out is of the item, from any warehouse */
export const INVENTORY_LAST_OUT_NOTE = 'خروج از هر انباری که باشد شمرده می‌شود';

/** the lines under the title in the print and in the Excel file */
export function inventoryValueMeta(report: InventoryValueReport, filters: InventoryValueFilters): Array<[string, string]> {
  return [
    ['موجودی پایان روز', faDay(report.asOf)],
    ['انبار', report.warehouse?.name ?? 'همه انبارها'],
    ...(report.warehouse ? [['آخرین خروج', INVENTORY_LAST_OUT_NOTE] as [string, string]] : []),
    ...(filters.category ? [['دسته کالا', filters.category] as [string, string]] : []),
    ...(filters.idle ? [['بی خروج', inventoryIdleLabel(filters.idle)] as [string, string]] : []),
  ];
}

/** the list has one quantity column per warehouse when its goods stand in more than one */
export function inventoryWarehouseColumns(report: InventoryValueReport, filters: InventoryValueFilters): InventoryWarehouseTotal[] {
  return !filters.warehouse && report.warehouses.length > 1 ? report.warehouses : [];
}

/** the sheet of the list, in rials, with the total and what the ledger holds under it */
export function inventoryValueSheet(report: InventoryValueReport, filters: InventoryValueFilters): ReportSheet {
  const split = inventoryWarehouseColumns(report, filters);
  const columns = [
    'کد کالا', 'کالا', 'دسته', 'واحد', ...split.map(w => `مقدار در ${w.name}`), 'مقدار', 'بهای هر واحد (ریال)', 'ارزش (ریال)',
    'آخرین بها از', 'تاریخ آخرین بها', 'سند آخرین بها', 'آخرین خروج', 'روز بی خروج',
  ];
  const rows = report.rows.map((row): ReportCell[] => [
    row.code,
    row.deleted ? `${row.name} (حذف‌شده)` : row.name,
    row.category ?? '',
    row.unit ?? '',
    ...split.map(w => Number(row.warehouses.find(q => q.code === w.code)?.quantity ?? 0)),
    Number(row.quantity),
    Number(row.unitCost),
    Number(row.value),
    inventoryCostKindText(row),
    faDay(row.lastCost?.date ?? null),
    row.lastCost?.ref ?? '',
    inventoryLastOutText(row),
    row.idleDays,
  ]);
  // the amounts of the lines under the list stand in the column of the value
  const line = (label: string, amount: string): ReportCell[] => [label, ...Array<ReportCell>(5 + split.length).fill(''), Number(amount)];
  return {
    name: INVENTORY_VALUE_TITLE,
    title: INVENTORY_VALUE_TITLE,
    meta: inventoryValueMeta(report, filters),
    columns,
    rows,
    totals: line('جمع', report.totals.value),
    footer: [
      ...(report.ledger ? [line('حساب‌های موجودی در دفتر کل', report.ledger.ledgerTotal), line('تفاوت با دفتر کل', report.ledger.difference)] : []),
      ...(report.workInProgress && Number(report.workInProgress.total) !== 0
        ? [line(`${INVENTORY_WORK_IN_PROGRESS_LABEL} (بیرون از جمع)`, report.workInProgress.total)] : []),
    ],
  };
}

/** the sheet of the warehouses, when the goods stand in more than one */
export function inventoryWarehouseSheets(report: InventoryValueReport, filters: InventoryValueFilters): ReportSheet[] {
  const split = inventoryWarehouseColumns(report, filters);
  if (split.length === 0) return [];
  return [{
    name: 'به تفکیک انبار',
    title: 'ارزش انبار به تفکیک انبار',
    meta: inventoryValueMeta(report, filters),
    columns: ['انبار', 'تعداد کالا', 'ارزش (ریال)'],
    rows: split.map(w => [w.name, w.itemCount, Number(w.value)]),
    // an item that stands in two warehouses is one item in the total
    totals: ['جمع (هر کالا یک بار)', report.totals.itemCount, Number(report.totals.value)],
  }];
}

/** «ارزش-انبار-۱۴۰۵-۱۲-۲۹.xlsx» */
export function inventoryValueFileName(asOf: string): string {
  return reportDayFileName(INVENTORY_VALUE_TITLE, asOf);
}
