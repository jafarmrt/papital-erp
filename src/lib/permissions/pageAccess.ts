import { isSystemAdminRole } from './permissionCatalog';

/**
 * v9.0.131 (TD-668، یافته B16-04، تصمیم ت۲ الف بسته ۱۶): جدول یکتای دسترسی صفحه‌ها و زبانه‌های تنظیمات. منو، مسیر صفحه
 * (`ProtectedRoute`)، میانبرهای پیشخوان، زبانه‌های تنظیمات و زبانه‌های صفحه حسابداری فقط از این جدول می‌خوانند، و
 * آزمون `sec_page_access_matches_api_td_668` هر کلید هر صفحه را با گارد API اصلی همان صفحه می‌سنجد: کلیدی که صفحه را باز
 * می‌کند باید از گارد همه APIهای اصلی آن بگذرد (صفحه‌ای که باز شود و داده‌اش ۴۰۳ بدهد دیگر ساخته نمی‌شود).
 * صفحه تازه ردیفی در این جدول با API اصلی‌اش می‌گیرد.
 */

/** چه کسی باز می‌کند: یکی از کلیدها، فقط مدیر سیستم، یا هر کاربر واردشده */
export type PageGate = { readonly anyOf: readonly string[] } | 'system_admin' | 'login';

export interface PageAccessRule {
  readonly gate: PageGate;
  /** API اصلی صفحه به شکل «METHOD /api/path» همان‌طور که در روتر Express آمده؛ صفحه بی API (ایستا) فهرست خالی دارد */
  readonly api: readonly string[];
}

export interface ViewerAccess {
  permissions?: readonly string[] | null;
  isAdmin?: boolean | null;
  role?: string | null;
}

const anyOf = (...keys: string[]): { readonly anyOf: readonly string[] } => ({ anyOf: keys });

/** زبانه‌های صفحه تنظیمات؛ هر زبانه با API ذخیره (و خواندن) خودش */
export const SETTINGS_TAB_ACCESS = {
  general: { gate: anyOf('settings.manage'), api: ['GET /api/settings', 'POST /api/settings'] },
  pricing: { gate: anyOf('settings.manage'), api: ['GET /api/settings', 'POST /api/settings'] },
  accounting: { gate: anyOf('accounting.coa'), api: ['GET /api/accounting/mappings', 'POST /api/accounting/mappings', 'GET /api/accounting/accounts'] },
  chart_of_accounts: { gate: anyOf('accounting.coa'), api: ['GET /api/accounting/accounts/tree', 'POST /api/accounting/accounts'] },
  categories: { gate: anyOf('products.create', 'products.edit'), api: ['GET /api/categories', 'POST /api/categories'] },
  warehouses: { gate: anyOf('warehouse.manage'), api: ['GET /api/warehouses', 'POST /api/warehouses'] },
  inventory_control: { gate: anyOf('settings.manage'), api: ['GET /api/settings', 'POST /api/settings'] },
  projects: { gate: anyOf('settings.manage'), api: ['GET /api/settings', 'POST /api/settings', 'GET /api/piecework/tasks'] },
  // v9.0.320 (TD-805): زبانه عناوین و دسته‌های کاری همان کلید نوشتن آن‌ها را می‌پرسد
  task_titles: { gate: anyOf('piecework.manage_tasks'), api: ['GET /api/piecework/tasks', 'POST /api/piecework/tasks'] },
  // v10.0.210 (TD-1087، طرح حقوق ت۴ الف): نرخ‌های سالانه بیمه و مالیات حقوق
  payroll_rates: { gate: anyOf('payroll.rates_manage'), api: ['GET /api/piecework/statutory-rates', 'PUT /api/piecework/statutory-rates/:year'] },
  woocommerce: { gate: anyOf('woocommerce.view'), api: ['GET /api/woocommerce/synced-orders', 'GET /api/woocommerce/order-logs'] },
  health: { gate: 'system_admin', api: ['GET /api/system/health'] },
  system_config: { gate: 'system_admin', api: [] },
  system: { gate: 'system_admin', api: ['GET /api/system/conditional-constraints', 'POST /api/system/conditional-constraints/build'] },
  // v10.1.38 (messenger plan part 1): the staff bots of Bale and Telegram
  messenger: { gate: 'system_admin', api: ['GET /api/messenger/bots', 'PUT /api/messenger/bots/:messenger', 'GET /api/messenger/links'] },
} as const satisfies Record<string, PageAccessRule>;

export type SettingsTabId = keyof typeof SETTINGS_TAB_ACCESS;

/** صفحه تنظیمات برای کسی باز است که دست‌کم یک زبانه‌اش را باز می‌کند */
const SETTINGS_PAGE_KEYS = [...new Set(Object.values(SETTINGS_TAB_ACCESS).flatMap(r => (typeof r.gate === 'object' ? r.gate.anyOf : [])))];

const ACCOUNTING_TABS = {
  '/accounting/dashboard': { gate: anyOf('accounting.view'), api: ['GET /api/accounting/summary'] },
  '/accounting/explorer': { gate: anyOf('accounting.reports'), api: ['GET /api/accounting/accounts/tree', 'GET /api/accounting/reports/ledger'] },
  '/accounting/vouchers': { gate: anyOf('accounting.vouchers'), api: ['GET /api/accounting/vouchers'] },
  '/accounting/treasury': { gate: anyOf('accounting.treasury'), api: ['GET /api/accounting/treasury', 'GET /api/accounting/bank-accounts'] },
  '/accounting/cheques': { gate: anyOf('accounting.cheques'), api: ['GET /api/accounting/cheques'] },
  '/accounting/fixed-assets': { gate: anyOf('accounting.fixed_assets'), api: ['GET /api/accounting/fixed-assets', 'GET /api/accounting/fixed-assets/setup', 'GET /api/accounting/fixed-assets/depreciation'] },
  '/accounting/reports': { gate: anyOf('accounting.reports'), api: ['GET /api/accounting/reports/trial-balance', 'GET /api/accounting/reports/party-ledger', 'GET /api/accounting/reports/parties', 'GET /api/accounting/reports/journal-book'] },
  '/accounting/fiscal-closing': { gate: anyOf('accounting.vouchers'), api: ['GET /api/accounting/fiscal-closing/preview', 'GET /api/accounting/lock'] },
} as const satisfies Record<string, PageAccessRule>;

const ACCOUNTING_KEYS = [...new Set(Object.values(ACCOUNTING_TABS).flatMap(r => r.gate.anyOf))];

/** v10.1.8 (D-03، طرح گزارش‌های مدیریتی §۵، ت۲): زبانه‌های «گزارش‌های مدیریتی»، هر کدام با کلید API خودش و فهرست‌های انتخاب پالایه‌ها */
const MANAGEMENT_REPORT_TABS = {
  '/management-reports/sales': {
    gate: anyOf('reports.sales'),
    // v10.1.15: نمودار روند فروش و سهم دسته‌ها (ت۱۶)
    api: ['GET /api/reports/sales', 'GET /api/reports/sales/charts', 'GET /api/customers/options', 'GET /api/items/options', 'GET /api/projects/options', 'GET /api/categories'],
  },
  /** v10.1.10: سن مطالبات و بدهی‌ها با کلید گزارش‌های حسابداری (ت۲) */
  '/management-reports/aging': { gate: anyOf('accounting.reports'), api: ['GET /api/reports/aging', 'GET /api/customers/options'] },
  /** v10.1.14: مالیات بر ارزش افزوده با همان کلید (ت۲) */
  '/management-reports/vat': { gate: anyOf('accounting.reports'), api: ['GET /api/reports/vat'] },
  /** v10.1.15: خرید به تفکیک تأمین‌کننده و کالا با کلید تازه `reports.purchases` (ت۱۵) */
  '/management-reports/purchases': {
    gate: anyOf('reports.purchases'),
    api: ['GET /api/reports/purchases', 'GET /api/customers/options', 'GET /api/items/options', 'GET /api/categories'],
  },
  /** v12: the stock value of a day, with its own key */
  '/management-reports/inventory-value': { gate: anyOf('reports.inventory_value'), api: ['GET /api/reports/inventory-value', 'GET /api/categories'] },
  /** v12: the cost, sales and profit of each project, with their own key */
  '/management-reports/project-profit': { gate: anyOf('reports.project_profit'), api: ['GET /api/reports/project-profit'] },
  /** v12: what production cost against the cost of its products, by month, with the key of the accounting reports */
  '/management-reports/production-cost': { gate: anyOf('accounting.reports'), api: ['GET /api/reports/production-cost'] },
  /** v12: the sales and expenses of each month beside the budget */
  '/management-reports/budget': { gate: anyOf('reports.budget'), api: ['GET /api/accounting/budget/:year'] },
  '/management-reports/cost-centers': { gate: anyOf('reports.budget'), api: ['GET /api/accounting/cost-centers/report/:year'] },
} as const satisfies Record<string, PageAccessRule>;

const MANAGEMENT_REPORT_KEYS = [...new Set(Object.values(MANAGEMENT_REPORT_TABS).flatMap(r => r.gate.anyOf))];

const DOCUMENT_ENTRY = ['GET /api/customers/options', 'GET /api/items/options', 'GET /api/items/:id/prices', 'GET /api/documents/next-ref', 'POST /api/documents'];

export const PAGE_ACCESS = {
  '/': { gate: 'login', api: [] },
  '/my-payslips': { gate: 'login', api: [] },
  // v12 evaluation: a seller sees their own month; the month of everyone needs its permission
  '/my-commission': { gate: 'login', api: [] },
  '/sales-commission': { gate: anyOf('sales_commission.view'), api: ['GET /api/sales-commission'] },
  // v10.1.40 (N-01 part 3): the worker's cartable and the project manager's review page, one page with tabs
  '/workshop': { gate: anyOf('workshop.self'), api: ['GET /api/workshop/my-tasks', 'GET /api/workshop/my-deliveries'] },
  '/workshop/review': { gate: anyOf('workshop.review'), api: ['GET /api/workshop/review/reports'] },
  '/approval-inbox': { gate: anyOf('workflow.view', 'workflow.approve', 'workflow.execute', 'workflow.manage', 'workflow.admin'), api: ['GET /api/workflow/tasks/my-tasks', 'GET /api/workflow/tasks/stats'] },
  '/inventory-status': { gate: anyOf('reports.view', 'warehouse.view'), api: ['GET /api/stats', 'GET /api/dashboard-bi-stats'] },
  '/products': { gate: anyOf('products.view'), api: ['GET /api/items'] },
  '/gallery': { gate: anyOf('products.view'), api: ['GET /api/items'] },
  // v10.0.25 (N-05 PR 2): کتابخانه تصاویر و فیلم‌ها و نمای یک محصول آن
  '/media-library': { gate: anyOf('media.view'), api: ['GET /api/media/products', 'GET /api/media/products/filters', 'GET /api/media/sections', 'GET /api/media/assets', 'GET /api/media/tags'] },
  '/media-library/products/:itemId': { gate: anyOf('media.view'), api: ['GET /api/media/products/:itemId'] },
  // v9.0.277 (TD-668 باقی‌مانده، B16-04 با بسته ۸ TD-791): صفحه را کسی باز می‌کند که یکی از نوع‌های آن را ثبت می‌کند
  '/receipts': { gate: anyOf('warehouse.in', 'warehouse.out', 'documents.finalize'), api: ['GET /api/documents/next-ref', 'GET /api/customers/options', 'GET /api/items/options', 'GET /api/projects/options', 'POST /api/documents'] },
  '/pending-materials': { gate: anyOf('pending_materials.view', 'products.view'), api: ['GET /api/pending-materials'] },
  '/transfers': { gate: anyOf('products.view'), api: ['GET /api/transfers', 'GET /api/items/options'] },
  '/reorder-alerts': { gate: anyOf('products.view', 'warehouse.view'), api: ['GET /api/items/reorder-alerts'] },
  '/pricing': { gate: anyOf('products.edit_price', 'products.view'), api: ['GET /api/items/pricing-page'] },
  '/audit': { gate: anyOf('audit.view'), api: ['GET /api/documents/audit-items', 'GET /api/documents', 'GET /api/documents/:id', 'GET /api/documents/next-ref', 'GET /api/items/options'] },
  '/crm': { gate: anyOf('crm.view'), api: ['GET /api/crm/leads', 'GET /api/items/options', 'GET /api/customers/:id/documents'] },
  '/customers': { gate: anyOf('customers.view'), api: ['GET /api/customers', 'GET /api/customers/:id/documents'] },
  '/invoices/create': { gate: anyOf('documents.create'), api: [...DOCUMENT_ENTRY, 'GET /api/projects/options'] },
  '/projects': { gate: anyOf('projects.view'), api: ['GET /api/projects', 'GET /api/items/options'] },
  // v10.2.1 (10.2 package 2, review U1): a project's own page, one tab of five in its address
  '/projects/:projectId/:tab?': { gate: anyOf('projects.view'), api: ['GET /api/projects/:id', 'GET /api/projects/:id/steps', 'GET /api/items/options'] },
  '/project-inventory': { gate: anyOf('projects.view', 'warehouse.view'), api: ['GET /api/projects/options', 'GET /api/projects/:id', 'GET /api/items/options'] },
  '/procurement': { gate: anyOf('procurement.view', 'projects.view'), api: ['GET /api/procurement/inbox/summary', 'GET /api/procurement/requisitions', 'GET /api/procurement/orders', 'GET /api/items/options'] },
  '/personnel': { gate: anyOf('personnel.view'), api: ['GET /api/personnel'] },
  '/daily-logs': { gate: anyOf('daily_logs.view'), api: ['GET /api/daily-logs', 'GET /api/projects/options'] },
  '/piecework': { gate: anyOf('piecework.view'), api: ['GET /api/piecework/logs', 'GET /api/projects/options'] },
  // v11 phase 8.2a: the new site's orders; actions need site_orders.manage (confirm also treasury and finalize)
  '/site-orders': { gate: anyOf('site_orders.view'), api: ['GET /api/storefront/orders', 'GET /api/storefront/orders/:id'] },
  // v11 phase 8.2b: the new site's buyer accounts and wholesale requests; actions need site_buyers.manage
  '/site-buyers': { gate: anyOf('site_buyers.view'), api: ['GET /api/storefront/buyers', 'GET /api/storefront/buyers/:id'] },
  // v12 phase 9a (start plan §6): the sections of the former settings tab «فروشگاه سایت»; writes need storefront.manage
  '/site-settings': { gate: anyOf('storefront.view'), api: ['GET /api/storefront/products', 'GET /api/storefront/settings', 'GET /api/storefront/shipping-methods', 'GET /api/storefront/buyer-groups'] },
  // v12 phase 9b: the menu builder; saving needs site_content.manage
  '/site-menus': { gate: anyOf('site_content.view'), api: ['GET /api/storefront/menus/', 'GET /api/storefront/menus/link-options'] },
  // v12 phase 10b: the page builder; every change needs site_content.manage (a new image also media.view)
  '/site-pages': { gate: anyOf('site_content.view'), api: ['GET /api/storefront/pages/', 'GET /api/storefront/pages/:id', 'GET /api/storefront/menus/link-options'] },
  // v12 phase 10d: «خبرهای سایت», under the same keys as the pages
  '/site-news': { gate: anyOf('site_content.view'), api: ['GET /api/storefront/news/', 'GET /api/storefront/news/:id'] },
  // v12 phase 10e: «کالکشن‌های سایت»: the words and image of each collection, under the same keys
  '/site-collections': { gate: anyOf('site_content.view'), api: ['GET /api/storefront/collections/'] },
  // v12 phase 10f: «فرم‌های سایت»: the forms the shop builds for its site, under the same keys
  '/site-forms': { gate: anyOf('site_content.view'), api: ['GET /api/storefront/forms/', 'GET /api/storefront/forms/:id'] },
  // v12 phase 10g: «اعلان‌های سایت»: the notice bar and the pop-up of the site, under the same keys
  '/site-notices': { gate: anyOf('site_content.view'), api: ['GET /api/storefront/notices/', 'GET /api/storefront/notices/:id'] },
  // v12 phase 10f: «پیام‌های سایت»: what visitors sent through the forms; their own keys (a message holds a person's name and number)
  '/site-messages': { gate: anyOf('site_messages.view'), api: ['GET /api/storefront/messages/', 'GET /api/storefront/messages/:id'] },
  // v12 phase 12e: «نظرهای خریداران»: the buyers' reviews; their own keys (each review is tied to a buyer account)
  '/site-reviews': { gate: anyOf('site_reviews.view'), api: ['GET /api/storefront/reviews/'] },
  '/reserved-items': { gate: anyOf('products.view', 'reports.view', 'warehouse.view', 'documents.view'), api: ['GET /api/inventory/reserved-items'] },
  '/transactions': { gate: anyOf('warehouse.view', 'accounting.view'), api: ['GET /api/transactions'] },
  '/accounting': { gate: { anyOf: ACCOUNTING_KEYS }, api: [] },
  ...ACCOUNTING_TABS,
  '/management-reports': { gate: { anyOf: MANAGEMENT_REPORT_KEYS }, api: [] },
  ...MANAGEMENT_REPORT_TABS,
  '/invoices': { gate: anyOf('documents.view'), api: ['GET /api/documents'] },
  '/domain-events': { gate: anyOf('events.view'), api: ['GET /api/events/action-rules'] },
  '/workflow-designer': { gate: anyOf('workflow.manage', 'workflow.admin'), api: ['GET /api/workflow/definitions'] },
  '/users': { gate: anyOf('users.manage', 'roles.manage'), api: ['GET /api/users', 'GET /api/roles', 'GET /api/permissions'] },
  '/settings': { gate: { anyOf: SETTINGS_PAGE_KEYS }, api: ['GET /api/settings'] },
  '/activity-logs': { gate: anyOf('audit_logs.view'), api: ['GET /api/activity-logs', 'GET /api/activity-logs/filters'] },
} as const satisfies Record<string, PageAccessRule>;

export type PagePath = keyof typeof PAGE_ACCESS;

export function isSystemAdminViewer(viewer: ViewerAccess | null | undefined): boolean {
  return Boolean(viewer?.isAdmin) || isSystemAdminRole(viewer?.role);
}

export function passesGate(gate: PageGate, viewer: ViewerAccess | null | undefined): boolean {
  if (isSystemAdminViewer(viewer)) return true;
  if (gate === 'login') return true;
  if (gate === 'system_admin') return false;
  const held = Array.isArray(viewer?.permissions) ? viewer.permissions : [];
  return gate.anyOf.some(key => held.includes(key));
}

const PAGE_RULES = PAGE_ACCESS as Record<string, PageAccessRule>;

/** بخش‌های یک کلید جدول: `:name` هر بخشی را می‌پذیرد و `:name?` بخشی که می‌تواند نباشد */
function keyMatchesPath(key: string, path: string): boolean {
  const keyParts = key.split('/').filter(Boolean);
  if (!path.startsWith('/')) return false;
  const pathParts = path.slice(1).split('/');
  if (pathParts[pathParts.length - 1] === '' && pathParts.length > 1) pathParts.pop();
  // an address of odd shape never reaches a rule: an empty segment («//»), «.» / «..», an encoded character or a backslash
  if (pathParts.some(part => part === '' || part === '.' || part === '..' || /[%\\]/.test(part))) return false;
  if (pathParts.length > keyParts.length) return false;
  return keyParts.every((part, i) => {
    const given = pathParts[i];
    if (part.startsWith(':')) return given !== undefined || part.endsWith('?');
    return given === part;
  });
}

/**
 * قاعده دسترسی صفحه؛ مسیر ناشناخته `undefined`. نخست خود کلید جدول (کلیدی مانند `/projects/:projectId/:tab?` نشانه «?»
 * بخش اختیاری را دارد و نباید رشته پرس‌وجو خوانده شود؛ 10.2 بسته ۱۰، TD-1311)، سپس مسیر بی رشته پرس‌وجو و در پایان
 * مسیری واقعی مانند `/projects/7/progress` در برابر کلیدهای پارامتردار.
 */
export function pageAccessRule(path: string): PageAccessRule | undefined {
  const exact = PAGE_RULES[path];
  if (exact) return exact;
  const bare = path.split(/[?#]/)[0];
  if (PAGE_RULES[bare]) return PAGE_RULES[bare];
  const key = Object.keys(PAGE_RULES).find(k => k.includes(':') && keyMatchesPath(k, bare));
  return key ? PAGE_RULES[key] : undefined;
}

/** صفحه برای این کاربر باز است؛ مسیری که در جدول نیست برای هیچ کس جز مدیر سیستم باز نیست */
export function canOpenPage(path: string, viewer: ViewerAccess | null | undefined): boolean {
  const rule = pageAccessRule(path);
  if (!rule) return isSystemAdminViewer(viewer);
  return passesGate(rule.gate, viewer);
}

export function canOpenSettingsTab(tabId: string, viewer: ViewerAccess | null | undefined): boolean {
  const rule = (SETTINGS_TAB_ACCESS as Record<string, PageAccessRule>)[tabId];
  if (!rule) return isSystemAdminViewer(viewer);
  return passesGate(rule.gate, viewer);
}

/** زبانه‌ای که فقط مدیر سیستم باز می‌کند (برچسب «مدیر سیستم» در فهرست زبانه‌ها) */
export function isSystemAdminSettingsTab(tabId: string): boolean {
  return (SETTINGS_TAB_ACCESS as Record<string, PageAccessRule>)[tabId]?.gate === 'system_admin';
}
