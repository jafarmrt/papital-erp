/**
 * سرستون نقطه سفارش در اکسل کالا، مشترک خروجی سرور، الگوی مرورگر و ورود اکسل (v9.0.210، TD-664: «هشدار» به‌جای «آلارم»).
 * سرستون‌های پیشین هنوز خوانده می‌شوند تا فایل‌های قدیمی همان نقطه سفارش را بدهند.
 */
export const ITEM_REORDER_POINT_COLUMN = 'حد نقطه سفارش (هشدار کسری)';
export const LEGACY_REORDER_POINT_COLUMNS = ['حد نقطه سفارش (آلارم کسری)'] as const;
/** همه سرستون‌هایی که نقطه سفارش را می‌دهند، به ترتیب اولویت */
export const REORDER_POINT_COLUMNS: readonly string[] = [
  ITEM_REORDER_POINT_COLUMN, ...LEGACY_REORDER_POINT_COLUMNS, 'حد نقطه سفارش', 'نقطه سفارش', 'reorder_point',
];

/**
 * v12 full review, package 5: every row of the item export carries when it was taken and a mark of what the row held then
 * (`src/services/items/itemExportStamp.ts`), so the import tells a cell the user changed from one the app changed since.
 */
export const ITEM_EXPORT_TIME_COLUMN = 'زمان خروجی';
export const ITEM_EXPORT_STAMP_COLUMN = 'نشان خروجی (تغییر ندهید)';

/** The columns of an item's stock in all warehouses */
export const TOTAL_STOCK_COLUMNS: readonly string[] = ['موجودی کل', 'موجودی فعلی', 'موجودی'];

type NamedWarehouse = { code: string; name: string };

/** Nothing keeps two warehouses from sharing a name; then the code tells their columns apart */
function warehouseTitle(warehouse: NamedWarehouse, all: readonly NamedWarehouse[]): string {
  const name = warehouse.name.trim() || warehouse.code;
  return all.some(w => w.code !== warehouse.code && w.name.trim() === name) ? `${name} (${warehouse.code})` : name;
}

/** The stock column of a warehouse in the export and the template */
export const warehouseStockColumn = (warehouse: NamedWarehouse, all: readonly NamedWarehouse[]): string => `موجودی انبار ${warehouseTitle(warehouse, all)}`;

/** The same in a message: most warehouse names already begin with «انبار» */
export function warehouseStockLabel(warehouse: NamedWarehouse, all: readonly NamedWarehouse[]): string {
  const title = warehouseTitle(warehouse, all);
  return title.startsWith('انبار') ? `موجودی ${title}` : `موجودی انبار ${title}`;
}

/** Every column header that gives the stock of a warehouse; a bare name only while no other warehouse has it */
export function warehouseStockColumns(warehouse: NamedWarehouse, all: readonly NamedWarehouse[]): string[] {
  const title = warehouseTitle(warehouse, all);
  return [warehouseStockColumn(warehouse, all), `موجودی ${title}`, title, `stock_${warehouse.code}`];
}
