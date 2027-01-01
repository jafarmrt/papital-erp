import { QueryClient, InvalidateQueryFilters } from '@tanstack/react-query';
import { QUERY_KEYS, QueryDomain } from './queryKeys';

export interface InvalidateOptions {
  exact?: boolean;
  refetchType?: 'active' | 'all' | 'none';
}

/**
 * Standardized function to invalidate a single domain's query hierarchy.
 */
export async function invalidateDomain(
  queryClient: QueryClient,
  domain: QueryDomain,
  options: InvalidateOptions = {}
): Promise<void> {
  const domainKey = QUERY_KEYS[domain]?.all;
  if (!domainKey) return;

  const filters: InvalidateQueryFilters = {
    queryKey: domainKey,
    exact: options.exact ?? false,
    refetchType: options.refetchType ?? 'active',
  };

  await queryClient.invalidateQueries(filters);
}

/**
 * Standardized function to invalidate multiple query domains simultaneously.
 */
export async function invalidateDomains(
  queryClient: QueryClient,
  domains: QueryDomain[],
  options: InvalidateOptions = {}
): Promise<void> {
  await Promise.all(domains.map((domain) => invalidateDomain(queryClient, domain, options)));
}

/**
 * Predefined cross-domain invalidation presets for common ERP/CRM events.
 */
export const INVALIDATION_PRESETS = {
  // Triggered when raw materials or inventory items change. v12: the reports too (the stock value list)
  inventoryChange: ['items', 'dashboard', 'transfers', 'pendingMaterials', 'reports'] as QueryDomain[],

  // v10.0.204 (OBS-R1-75): ذخیره کالا یا ورود اکسل کالا: فهرست و جزئیات کالا، صفحه قیمت‌گذاری (کالا و قیمت)، طرح‌های
  // ترنسفر (کالاهای متصل) و پیشخوان؛ پیش‌تر فقط همان صفحه فهرست کالا دوباره خوانده می‌شد
  // v12: گزارش‌ها هم (نام، دسته و موجودی اول کالا در «ارزش انبار»)
  itemChange: ['items', 'prices', 'transfers', 'dashboard', 'reports'] as QueryDomain[],

  // Triggered when customers or sales leads are modified
  customerChange: ['customers', 'crm', 'dashboard'] as QueryDomain[],

  // v12 (request 24): a recorded invoice is put on a sales file, which closes it
  leadInvoiceLink: ['crm', 'documents', 'customers', 'dashboard'] as QueryDomain[],

  // Triggered when transfers or designs are updated
  transferChange: ['transfers', 'items', 'dashboard'] as QueryDomain[],

  // Triggered when pending materials are approved or rejected
  pendingMaterialChange: ['pendingMaterials', 'items', 'dashboard'] as QueryDomain[],

  // Triggered when system settings are modified
  settingsChange: ['settings', 'categories', 'warehouses', 'dashboard'] as QueryDomain[],

  // Triggered when notifications are updated
  notificationChange: ['notifications'] as QueryDomain[],

  // Triggered when a workflow state transition is executed. TD-469 (یافته B14-27): اقدام گردش کار سند را قطعی، وضعیت سند
  // حسابداری را عوض، درخواست خرید را دریافت و سند افتتاحیه صادر می‌کند؛ پیش‌تر این فهرست‌ها تا پنج دقیقه کهنه می‌ماندند
  // v10.1.8 (D-03): گزارش فروش هم، چون تأیید سند فروش را قطعی و سند حسابداری را تأیید می‌کند
  workflowChange: ['workflow', 'dashboard', 'notifications', 'items', 'documents', 'procurement', 'accounting', 'inventory', 'reports'] as QueryDomain[],

  // v9.0.341 (TD-796، یافته B08-27): ثبت، ویرایش و ابطال هر سند (فاکتور، پیش‌فاکتور، سند انبار): کاردکس، سند حسابداری،
  // کالاها، پیشخوان، رزروها، پروژه (کسر و بازگشت رزرو)، پرونده فروش (آزاد شدن پرونده با ابطال، TD-423) و طرف حساب.
  // پیش‌تر ثبت سند انبار و ابطال فقط بخشی از این‌ها را باطل می‌کردند و بقیه تا پنج دقیقه کهنه می‌ماندند
  documentChange: [
    'documents', 'transactions', 'accounting', 'inventory', 'items', 'dashboard', 'transfers', 'pendingMaterials', 'crm', 'projects', 'customers',
    // v10.1.8 (D-03): گزارش فروش (فاکتور، برگشت و ابطال)
    'reports',
    // v10.2 package 11 part 5d (TD-1363): ابطال یا ویرایش سفارش خرید پیوسته، مقدار سفارش‌داده و دریافت‌شده درخواست خرید را
    // عوض می‌کند (TD-912 / TD-913)؛ پیش‌تر میز تدارکات باز تا پنج دقیقه کهنه می‌ماند
    'procurement',
  ] as QueryDomain[],

  // v12: a recorded sales document is put on a project or taken off it: its lists and the reports that group by project
  documentProjectChange: ['documents', 'reports'] as QueryDomain[],

  // v12: the payment due day of a recorded document moves: its lists and the overdue part of the aging report
  documentDueDateChange: ['documents', 'reports'] as QueryDomain[],

  // v12: the seller of a recorded sales document is named or taken off: its lists and the sales report
  documentSellerChange: ['documents', 'reports'] as QueryDomain[],

  // v12: the paper invoice number of a recorded sales document is written or taken off: its lists
  documentPaperNumberChange: ['documents'] as QueryDomain[],

  // v12 request 23: an invoice waits for its approval or is approved: its lists and the voucher that waits with it
  invoiceApprovalChange: ['documents', 'accounting'] as QueryDomain[],

  // v9.0.341 (TD-796): تسویه فاکتور: حساب‌های بانکی، خزانه و سند حسابداری، مانده و وضعیت سند، کارت حساب طرف حساب و پیشخوان
  // v10.1.10 (D-03): سن مطالبات و بدهی‌ها (مانده و آخرین دریافت طرف حساب)
  settlementChange: ['documents', 'accounting', 'customers', 'dashboard', 'reports'] as QueryDomain[],
} as const;

/**
 * Standardized function to invalidate queries based on a preset event name.
 */
export async function invalidatePreset(
  queryClient: QueryClient,
  preset: keyof typeof INVALIDATION_PRESETS,
  options: InvalidateOptions = {}
): Promise<void> {
  const domains = INVALIDATION_PRESETS[preset];
  if (domains) {
    await invalidateDomains(queryClient, [...domains], options);
  }
}
