/**
 * v10.1.8 (D-03، طرح گزارش‌های مدیریتی §۵): زبانه‌های صفحه «گزارش‌های مدیریتی». هر زبانه با کلید رابط خودش نشان داده
 * می‌شود: ردیف `/management-reports/<id>` در `PAGE_ACCESS` (`src/lib/permissions/pageAccess.ts`). سن مطالبات و بدهی‌ها
 * از v10.1.10؛ مالیات بر ارزش افزوده از v10.1.14؛ خرید از v10.1.15؛ ارزش انبار، سود پروژه‌ها، هزینهٔ تولید، بودجه و مرکز هزینه از v12.
 */

export const MANAGEMENT_REPORTS_PATH = '/management-reports';

export const MANAGEMENT_REPORT_TABS = [
  { id: 'sales', title: 'فروش' },
  { id: 'aging', title: 'سن مطالبات و بدهی‌ها' },
  { id: 'vat', title: 'مالیات بر ارزش افزوده' },
  { id: 'purchases', title: 'خرید' },
  { id: 'inventory-value', title: 'ارزش انبار' },
  { id: 'project-profit', title: 'سود پروژه‌ها' },
  { id: 'production-cost', title: 'هزینهٔ تولید' },
  { id: 'budget', title: 'بودجه' },
  { id: 'cost-centers', title: 'مرکز هزینه' },
] as const;

export type ManagementReportTabId = typeof MANAGEMENT_REPORT_TABS[number]['id'];

export function managementReportPath(id: string): string {
  return `${MANAGEMENT_REPORTS_PATH}/${id}`;
}
