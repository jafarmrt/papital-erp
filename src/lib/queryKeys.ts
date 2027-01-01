/**
 * Standardized Query Key Factory for React Query.
 * Ensures hierarchical, type-safe, and consistent query keys across all domains.
 */

export const QUERY_KEYS = {
  // Customers
  customers: {
    all: ['customers'] as const,
    list: (params?: Record<string, unknown> | object) => ['customers', 'list', params ?? {}] as const,
    /** فهرست انتخاب طرف حساب‌ها (`GET /customers/options`، TD-887) */
    options: (params?: Record<string, unknown> | object) => ['customers', 'options', params ?? {}] as const,
    detail: (id: number) => ['customers', 'detail', id] as const,
    /** v10.1.23 (N-02 بخش ۳): برچسب‌های طرف حساب (`GET /customers/tags`) */
    tags: ['customers', 'tags'] as const,
  },

  // Inventory Items & Catalog
  items: {
    all: ['items'] as const,
    list: (params?: Record<string, unknown> | object) => ['items', 'list', params ?? {}] as const,
    detail: (id: number) => ['items', 'detail', id] as const,
    // صفحه نقطه سفارش (GET /items/reorder-alerts): زیر items تا ذخیره کالا و هر تغییر موجودی (preset inventoryChange) تازه‌اش کند
    reorderAlerts: () => ['items', 'reorder-alerts'] as const,
    /** 10.3 (ARCH review finding 3): an item's earlier codes, under its detail key so its code change refreshes them */
    codeHistory: (id: number) => ['items', 'detail', id, 'code-history'] as const,
    /** 10.3: the stock of the item a stock window picked, read again whenever a stock change invalidates `items` */
    pickedStocks: (ids: readonly number[]) => ['items', 'picked-stocks', ids.join(',')] as const,
  },

  // Transfers
  transfers: {
    all: ['transfers'] as const,
    list: () => ['transfers', 'list'] as const,
    detail: (code: string) => ['transfers', 'detail', code] as const,
  },

  // Pending Raw Materials
  pendingMaterials: {
    all: ['pending-materials'] as const,
    list: () => ['pending-materials', 'list'] as const,
  },

  // Notifications
  notifications: {
    all: ['notifications'] as const,
    unreadCount: () => ['notifications', 'unread-count'] as const,
    list: () => ['notifications', 'list'] as const,
  },

  // Settings
  settings: {
    all: ['settings'] as const,
    list: () => ['settings', 'list'] as const,
  },

  // Dashboard & BI Statistics
  dashboard: {
    all: ['stats'] as const,
    general: () => ['stats', 'general'] as const,
    bi: () => ['stats', 'bi'] as const,
    myWork: () => ['stats', 'my-work'] as const,
  },

  // Categories
  categories: {
    all: ['categories'] as const,
    list: (type?: string) => ['categories', 'list', type ?? 'all'] as const,
  },

  // Warehouses
  warehouses: {
    all: ['warehouses'] as const,
    list: () => ['warehouses', 'list'] as const,
    inactive: () => ['warehouses', 'inactive'] as const,
  },

  // تدارکات: درخواست‌های خرید و سفارش‌ها (صفحه نقطه سفارش درخواست خرید ثبت می‌کند)
  procurement: {
    all: ['procurement'] as const,
    summary: () => ['procurement', 'summary'] as const,
    // one page of requisitions or orders with its server filters (TD-1363)
    list: (url: string, query: Record<string, string | number | undefined>) => ['procurement', 'list', url, query] as const,
    requisition: (id: number) => ['procurement', 'requisition', id] as const,
    workflowActions: (id: number, status: string) => ['procurement', 'workflow-actions', id, status] as const,
  },

  // Projects & Production
  /** v11 «افزودن پیوست»: the files of one recorded document, treasury row, cheque or voucher */
  recordAttachments: {
    all: ['record-attachments'] as const,
    detail: (entityType: string, id: number) => ['record-attachments', entityType, id] as const,
  },

  /** v11 history import, tool 9: whether «پایان ورود سابقه» closed the Excel imports (`GET /history-import/status`) */
  historyImport: {
    all: ['history-import'] as const,
    status: () => ['history-import', 'status'] as const,
  },

  projects: {
    all: ['projects'] as const,
    list: () => ['projects', 'list'] as const,
    /** فهرست انتخاب پروژه (`GET /projects/options`، TD-889) */
    options: () => ['projects', 'options'] as const,
    detail: (id: number) => ['projects', 'detail', id] as const,
  },

  // Accounting
  accounting: {
    all: ['accounting'] as const,
    summary: () => ['accounting', 'summary'] as const,
    /** v12: the cost centres by name */
    costCenters: ['accounting', 'cost-centers'] as const,
    // پیشوند فهرست و درخت حساب‌ها
    accounts: () => ['accounting', 'accounts'] as const,
    accountsList: () => ['accounting', 'accounts', 'list'] as const,
    accountsTree: () => ['accounting', 'accounts', 'tree'] as const,
    // vouchers() / cheques() بدون فیلتر ({}) پیشوند همه فهرست‌های فیلترشده هم هست
    vouchers: (filters?: Record<string, unknown> | object) => ['accounting', 'vouchers', filters ?? {}] as const,
    voucherDetail: (id: number) => ['accounting', 'voucher-detail', id] as const,
    cheques: (filters?: Record<string, unknown> | object) => ['accounting', 'cheques', filters ?? {}] as const,
    // پیشوند حساب‌های بانکی و تراکنش‌های خزانه
    treasury: () => ['accounting', 'treasury'] as const,
    bankAccounts: () => ['accounting', 'treasury', 'bank-accounts'] as const,
    /** v9.0.97 (TD-505): زیر کلید فهرست کامل، پس هر باطل‌سازی آن این را هم تازه می‌کند */
    bankAccountOptions: () => ['accounting', 'treasury', 'bank-accounts', 'options'] as const,
    treasuryTransactions: () => ['accounting', 'treasury', 'transactions'] as const,
    chequeFunds: () => ['accounting', 'treasury', 'cheque-funds'] as const,
    // v9.0.82 (TD-507): سرفصل‌های مجاز طرف مقابل «متفرقه» و «سایر» (زیر پیشوند خزانه، چون سرفصل بانک‌ها کنار می‌رود)
    contraAccounts: () => ['accounting', 'treasury', 'contra-accounts'] as const,
    controlAccounts: () => ['accounting', 'control-accounts'] as const,
    treasuryRelinkOptions: (id: number) => ['accounting', 'treasury', 'relink-options', id] as const,
    /** v11 phase 6.1t (M11): the documents a receipt or cheque can settle, and the parts of a recorded one */
    settlementOptions: (query: object | null) => ['accounting', 'treasury', 'settlement-options', query ?? {}] as const,
    sourceAllocations: (kind: string, id: number) => ['accounting', 'treasury', 'source-allocations', kind, id] as const,
    // v10.1.32 (D-16): حساب‌های هزینه صورت‌هزینه تنخواه و ردیف‌های یک صورت‌هزینه
    pettyCashExpenseAccounts: () => ['accounting', 'treasury', 'petty-cash-expense-accounts'] as const,
    pettyCashLines: (id: number) => ['accounting', 'treasury', 'petty-cash-lines', id] as const,
    /** v12 request 18: under `treasury`, so every treasury change reads the waiting advances again */
    purchaseAdvances: () => ['accounting', 'treasury', 'purchase-advances'] as const,
    /** v12 request 20: under `treasury` too, so a payment put on a purchase on credit shows in its list */
    creditPurchases: () => ['accounting', 'treasury', 'credit-purchases'] as const,
    purchaseAccounts: () => ['accounting', 'treasury', 'purchase-accounts'] as const,
    colleagueExpenses: () => ['accounting', 'treasury', 'colleague-expenses'] as const,
    /** 10.3 (ARCH review finding 3): who has approved insurance or tax in a Jalali month, and what each one still owes (statutory remittance form) */
    statutoryRemittanceOptions: (kind: string, year: number, month: number) => ['accounting', 'treasury', 'statutory-remittance-options', kind, year, month] as const,
    // گزارش‌های مالی (تراز آزمایشی، دفتر کل، صورت‌ها، جریان نقد، ...): پارامترها بخشی از کلیدند
    reports: () => ['accounting', 'reports'] as const,
    report: (kind: string, params?: Record<string, unknown> | object) => ['accounting', 'reports', kind, params ?? {}] as const,
    fiscalClosingPreview: (params: Record<string, unknown> | object) => ['accounting', 'fiscal-closing', params] as const,
    /** v9.0.161 (TD-543): سال‌های تمام‌شده و وضعیتشان (فرم بستن سال و بازگشایی) */
    fiscalClosingYears: () => ['accounting', 'fiscal-closing-years'] as const,
    /** v12: the lock date of the accounts */
    lock: () => ['accounting', 'lock'] as const,
    /** v12 evaluation: the fixed assets; with no part, all of them */
    fixedAssets: (part?: string, params?: object) => ['accounting', 'fixed-assets', ...(part ? [part] : []), ...(params ? [params] : [])] as const,
  },

  // CRM
  crm: {
    all: ['crm'] as const,
    /** v12 evaluation: the cards of one set of the page's search conditions; without it, of every set */
    stats: (filterQuery?: string) => (filterQuery === undefined ? ['crm', 'stats'] : ['crm', 'stats', filterQuery]) as readonly string[],
    leads: (filters?: Record<string, unknown> | object) => ['crm', 'leads', filters ?? {}] as const,
    activities: (filters?: Record<string, unknown> | object) => ['crm', 'activities', filters ?? {}] as const,
  },

  // Personnel & Payroll
  personnel: {
    all: ['personnel'] as const,
    list: () => ['personnel', 'list'] as const,
    // فهرست انتخاب پرسنل با پارامترهای درخواست (مثلاً GET /personnel?limit=1000 صفحه حسابداری)
    lookup: (params: Record<string, unknown> | object) => ['personnel', 'list', params] as const,
    // OBS-R2-57: one page of the personnel table (`GET /personnel?page=`)
    page: (params: Record<string, unknown> | object) => ['personnel', 'page', params] as const,
  },

  // Piecework & Work Logs
  piecework: {
    all: ['piecework'] as const,
    tasks: (status?: string) => (status ? ['piecework', 'tasks', status] : ['piecework', 'tasks']) as readonly string[],
    logs: (filters?: Record<string, unknown> | object) => ['piecework', 'logs', filters ?? {}] as const,
    /** the page cards and project labor costs (`GET /piecework/logs/summary`; v10.2 package 11 part 5c, TD-1361) */
    logSummary: () => ['piecework', 'logs', 'summary'] as const,
    payrolls: () => ['piecework', 'payrolls'] as const,
    categories: () => ['piecework', 'categories'] as const,
    personnelRates: (personnelId: number) => ['piecework', 'personnel-rates', personnelId] as const,
    // 10.3 (ARCH review finding 3): the payroll windows read through the shared cache, so a payment, void, approval or
    // treasury change (which invalidates `piecework`) refreshes an open window too
    payrollPayments: (payrollId: number) => ['piecework', 'payrolls', payrollId, 'payments'] as const,
    /** 10.3 (part 15): one payslip as its window shows it (`GET /piecework/payrolls/:id`) */
    payroll: (payrollId: number) => ['piecework', 'payrolls', payrollId] as const,
    /** the signed-in user's own payslips (`GET /piecework/payrolls/mine`) */
    myPayrolls: () => ['piecework', 'payrolls', 'mine'] as const,
    /** the payslips a month would give with the amounts typed so far (`POST /piecework/payrolls/month/preview`) */
    payrollMonth: (year: number, month: number, entries: ReadonlyArray<object>) => ['piecework', 'payroll-month', year, month, entries] as const,
    advanceBalance: (personnelId: number) => ['piecework', 'advance-balance', personnelId] as const,
    eidiPreview: (personnelId: number, year: number) => ['piecework', 'eidi-preview', personnelId, year] as const,
    statutoryPreview: (params: Record<string, unknown> | object) => ['piecework', 'statutory-preview', params] as const,
    /** v12 evaluation: «پورسانت فروش»: of a payslip, of everyone in a month, of one seller, and the numbers of one seller */
    commissionPreview: (params: Record<string, unknown> | object) => ['piecework', 'commission-preview', params] as const,
    commissionMonth: (year: number, month: number) => ['piecework', 'commission', year, month] as const,
    commissionSeller: (seller: number | 'mine', year: number, month: number) => ['piecework', 'commission', 'seller', seller, year, month] as const,
    commissionTerms: (personnelId: number) => ['piecework', 'commission', 'terms', personnelId] as const,
    statutoryReport: (year: number, month: number) => ['piecework', 'reports', 'statutory', year, month] as const,
    eidiReport: (year: number) => ['piecework', 'reports', 'eidi', year] as const,
    /** a title's rate history, or every title's when `taskId` is null */
    taskRateHistory: (taskId: number | null) => ['piecework', 'tasks-history', taskId ?? 'all'] as const,
    /** 10.3 (part 13): every Jalali year's insurance and payroll tax rates, and its eidi method (payroll rate settings) */
    statutoryRates: () => ['piecework', 'statutory-rates'] as const,
    eidiRates: () => ['piecework', 'eidi-rates'] as const,
  },

  // Daily Logs
  dailyLogs: {
    all: ['daily-logs'] as const,
    list: (filters?: Record<string, unknown> | object) => ['daily-logs', 'list', filters ?? {}] as const,
    stats: () => ['daily-logs', 'stats'] as const,
    summary: (params?: Record<string, unknown> | object) => ['daily-logs', 'summary', params ?? {}] as const,
    /** the dashboard's calendar, mention widget and statistics (v10.2 package 11 part 5b, TD-1360) */
    dashboard: (name: string) => ['daily-logs', 'dashboard', name] as const,
  },

  // Workflow Engine
  workflow: {
    all: ['workflow'] as const,
    inbox: (params?: Record<string, unknown> | object) => ['workflow', 'inbox', params ?? {}] as const,
    instance: (entityType: string, entityId: string | number) => ['workflow', 'instance', entityType, String(entityId)] as const,
    // TD-469: فهرست، جزئیات و نسخه‌های تعریف زیر یک پیشوند، تا ذخیره طرح یا مختصات همه را تازه کند
    definitions: () => ['workflow', 'definitions'] as const,
    definition: (id: number | undefined) => ['workflow', 'definitions', 'detail', id ?? 0] as const,
    definitionVersions: (id: number | undefined) => ['workflow', 'definitions', 'versions', id ?? 0] as const,
    definitionDraft: (id: number | undefined) => ['workflow', 'definitions', 'draft', id ?? 0] as const,
  },

  // V9 Phase 5.1 — Documents & Invoices
  documents: {
    all: ['documents'] as const,
    list: (filters?: Record<string, unknown> | object) => ['documents', 'list', filters ?? {}] as const,
    summary: (filters: object) => ['documents', 'summary', filters] as const,
    detail: (id: number) => ['documents', 'detail', id] as const,
    // صفحه صدور فاکتور: شماره بعدی سند و پیش‌فاکتورهای باز (زیر documents تا ابطال دامنه اسناد آن‌ها را هم تازه کند)
    nextRef: (type: string) => ['documents', 'next-ref', type] as const,
    openProformas: () => ['documents', 'open-proformas'] as const,
    sellers: () => ['documents', 'sellers'] as const,
  },

  // رزرو موجودی (پیش‌فاکتورها و پروژه‌ها) — فرم رسید/حواله انبار
  inventory: {
    all: ['inventory'] as const,
    reservedItems: () => ['inventory', 'reserved-items'] as const,
    /** 10.3 (ARCH review finding 3): the warehouse stock against the stock ledger (stock reconciliation panel) */
    warehouseReconciliation: () => ['inventory', 'warehouse-stock-reconciliation'] as const,
    // صفحه انبارگردانی: گزارش سلامت سه‌طرفه و یک صفحه از اقلام شمارش یک انبار (زیر inventory تا هر تغییر موجودی تازه‌شان کند)
    integrityAudit: () => ['inventory', 'integrity-audit'] as const,
    auditItems: (location: string, params: { page: number; search: string; category: string }) => ['inventory', 'audit-items', location, params] as const,
    /** 10.3 (ARCH review finding 3): one page of the material allocation list; under inventory, so a stock change refreshes it */
    allocations: (params: object) => ['inventory', 'allocations', params] as const,
    /** v12 (request 10): what a warehouse holds, for a transfer of all of it */
    transferGoods: (warehouse: string) => ['inventory', 'transfer-goods', warehouse] as const,
  },

  // V9 Phase 5.1 — Activity / Audit Logs
  activityLogs: {
    all: ['activity-logs'] as const,
    list: (filters?: Record<string, unknown> | object) => ['activity-logs', 'list', filters ?? {}] as const,
    filters: () => ['activity-logs', 'filter-options'] as const,
  },

  // V9 Phase 5.1 — Users, Roles & Permissions Catalog
  users: {
    all: ['users'] as const,
    list: () => ['users', 'list'] as const,
    detail: (id: number) => ['users', 'detail', id] as const,
  },
  roles: {
    all: ['roles'] as const,
    list: () => ['roles', 'list'] as const,
  },
  permissions: {
    all: ['permissions'] as const,
    catalog: () => ['permissions', 'catalog'] as const,
  },

  // V9 Phase 5.1 — Warehouse Transactions (Kardex)
  transactions: {
    all: ['transactions'] as const,
    list: (filters?: Record<string, unknown> | object) => ['transactions', 'list', filters ?? {}] as const,
    // کاردکس تفصیلی یک کالا (مودال کاردکس صفحه کاردکس و انبارگردانی): زیر transactions تا هر ابطال کاردکس تازه‌اش کند
    itemKardex: (itemId: number) => ['transactions', 'item-kardex', itemId] as const,
  },

  // V9 Phase 5.1 — Item Pricing
  prices: {
    all: ['prices'] as const,
    /** the prices of an item for the day of a document; without a day, today's */
    byItem: (itemId?: number | null, day?: string) => ['prices', 'by-item', itemId ?? 'none', day || 'today'] as const,
    forItems: (ids: readonly number[]) => ['prices', 'for-items', ids.join(',')] as const,
    lowest: (ids: readonly number[], day: string, currency: string) => ['prices', 'lowest', ids.join(','), day || 'today', currency] as const,
  },

  // v10.1.8 (D-03): گزارش‌های مدیریتی؛ پارامترهای هر گزارش بخشی از کلیدند
  reports: {
    all: ['reports'] as const,
    sales: (params: Record<string, unknown> | object) => ['reports', 'sales', params] as const,
    aging: (params: Record<string, unknown> | object) => ['reports', 'aging', params] as const,
    vat: (params: Record<string, unknown> | object) => ['reports', 'vat', params] as const,
    // v10.1.15 (D-03 بخش ۴): نمودارهای فروش، گزارش خرید و ابزارک فروش پیشخوان
    salesCharts: (params: Record<string, unknown> | object) => ['reports', 'sales-charts', params] as const,
    purchases: (params: Record<string, unknown> | object) => ['reports', 'purchases', params] as const,
    // v12: the stock value of a day
    inventoryValue: (params: Record<string, unknown> | object) => ['reports', 'inventory-value', params] as const,
    // v12: what production cost against the cost of its products, by month
    productionCost: (params: Record<string, unknown> | object) => ['reports', 'production-cost', params] as const,
    // v12: the profit of the projects, and of one as it was read (its status and plan are part of the figures)
    projectProfit: (params: Record<string, unknown> | object) => ['reports', 'project-profit', params] as const,
    projectProfitOf: (projectId: number, readAs: string) => ['reports', 'project-profit-of', projectId, readAs] as const,
    // v12: the budget of a year beside the actual figures, and the past months its first numbers come from
    budget: (year: number, includeDrafts: boolean) => ['reports', 'budget', year, includeDrafts] as const,
    budgets: ['reports', 'budget'] as const,
    budgetPast: ['reports', 'budget-past'] as const,
    // v12: the expenses of a year by cost centre, the voucher rows behind a figure, and the centres of the old Excel files
    costCenters: ['reports', 'cost-centers'] as const,
    costCenterReport: (year: number, includeDrafts: boolean) => ['reports', 'cost-centers', 'year', year, includeDrafts] as const,
    costCenterRows: (choice: object) => ['reports', 'cost-centers', 'rows', choice] as const,
    importedCostCenters: ['reports', 'cost-centers', 'imported'] as const,
    dashboardSummary: ['reports', 'dashboard-summary'] as const,
  },

  // Domain Events & Outbox
  events: {
    all: ['events'] as const,
    list: (filter?: string) => ['events', 'list', filter ?? 'ALL'] as const,
    outbox: (status?: string, page?: number, search?: string) => ['events', 'outbox', status ?? 'ALL', page ?? 1, search ?? ''] as const,
    outboxStats: () => ['events', 'outbox-stats'] as const,
    actionRules: () => ['events', 'action-rules'] as const,
    actionLogs: (page?: number) => ['events', 'action-logs', page ?? 1] as const,
    actionStats: () => ['events', 'action-stats'] as const,
  },
} as const;

export type QueryDomain = keyof typeof QUERY_KEYS;

// Aliases for blueprint compatibility
export const queryKeys = QUERY_KEYS;
export const settingsKeys = QUERY_KEYS.settings;
export const customerKeys = QUERY_KEYS.customers;
export const itemKeys = QUERY_KEYS.items;
export const personnelKeys = QUERY_KEYS.personnel;
