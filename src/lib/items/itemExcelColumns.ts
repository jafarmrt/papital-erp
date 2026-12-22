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
