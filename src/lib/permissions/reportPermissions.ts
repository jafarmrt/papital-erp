/**
 * v10.1.8 (D-03، طرح گزارش‌های مدیریتی ت۲ و ت۳): کلیدهای زبانه‌های «گزارش‌های مدیریتی»، مشترک API و صفحه.
 */
/** زبانه «فروش» و `GET /reports/sales` */
export const SALES_REPORT_PERMISSION = 'reports.sales';
/** سطر هم‌خوانی گزارش فروش با دفتر کل: همان کلیدهای گزارش‌های دفتر (TD-547) */
export const LEDGER_CHECK_PERMISSIONS = ['accounting.reports', 'accounting.view'] as const;
/** زبانه «سن مطالبات و بدهی‌ها» و `GET /reports/aging` (v10.1.10، ت۲): همان کلید گزارش‌های حسابداری */
export const AGING_REPORT_PERMISSION = 'accounting.reports';
/** زبانه «مالیات بر ارزش افزوده» و `GET /reports/vat` (v10.1.14، ت۲): همان کلید گزارش‌های حسابداری */
export const VAT_REPORT_PERMISSION = 'accounting.reports';
/** زبانه «خرید» و `GET /reports/purchases` (v10.1.15، ت۱۵): کلید تازه، چون بهای خرید هر کالا را نشان می‌دهد */
export const PURCHASE_REPORT_PERMISSION = 'reports.purchases';
/** v12: the tab «ارزش انبار» and `GET /reports/inventory-value`; its own key, because it shows the cost of every item */
export const INVENTORY_VALUE_PERMISSION = 'reports.inventory_value';
/** v12: the tab «سود پروژه‌ها», the card of a project's page and `GET /reports/project-profit`; it shows the cost and the wages total of a project */
export const PROJECT_PROFIT_PERMISSION = 'reports.project_profit';
/** v12: the tab «هزینهٔ تولید» and `GET /reports/production-cost`; figures of the ledger alone, so the key of the accounting reports */
export const PRODUCTION_COST_PERMISSION = 'accounting.reports';
/** v12: the tabs «بودجه» and «مرکز هزینه»: the sales and every kind of expense of the business by month, wages too */
export const BUDGET_REPORT_PERMISSION = 'reports.budget';
/** v12: writing the budget of a year (`PUT /accounting/budget/:year`) */
export const BUDGET_WRITE_PERMISSION = 'reports.budget_write';
/**
 * «عددهای مهم» پیشخوان و `GET /reports/dashboard-summary` (v10.1.15، ت۱۴): بخش فروش با کلید گزارش فروش و بخش مطالبات با
 * کلید گزارش سن؛ v12: «وصول» و «نقد» با کلیدهایی که همین دو عدد را در خزانه و پیشخوان مالی باز می‌کنند. «عددهای مهم» برای
 * دارنده هر یک از این کلیدها دیده می‌شود و فقط بخش خودش را می‌گیرد.
 */
export const DASHBOARD_MONEY_PERMISSIONS = ['accounting.treasury', 'accounting.view'] as const;
export const DASHBOARD_NUMBERS_PERMISSIONS = [SALES_REPORT_PERMISSION, AGING_REPORT_PERMISSION, ...DASHBOARD_MONEY_PERMISSIONS] as const;
