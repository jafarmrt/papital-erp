/**
 * v9.0.387 (TD-624، تصمیم ت۷ الف): فهرست یگانه جدول‌های خروجی داده‌ها، مشترک سرور (`dataExport.service.ts`) و کارت
 * تنظیمات (`DataExportCard`). هر جدول طرح Drizzle یا در خروجی است، یا جدول اختیاری سجل ممیزی، یا با دلیل کنار گذاشته
 * شده؛ Vitest `dataExportTables.test.ts` جدول ردبندی‌نشده را رد می‌کند، پس جدول تازه در همان تغییر ردبندی می‌شود.
 * متن کارت از برچسب گروه‌های همین فهرست ساخته می‌شود تا همان را بگوید که در فایل هست.
 */

export type DataExportGroup =
  | 'people' | 'inventory' | 'documents' | 'customers' | 'dailyLogs' | 'projects' | 'procurement'
  | 'accounting' | 'payroll' | 'workflow' | 'attachments' | 'media' | 'settings';

export const DATA_EXPORT_GROUP_LABELS: Readonly<Record<DataExportGroup, string>> = {
  people: 'کاربران، نقش‌ها و پرسنل',
  inventory: 'کالاها، قیمت‌ها، انبارها، موجودی و کاردکس',
  documents: 'اسناد فروش و انبار و سفارش‌های سایت',
  customers: 'طرف حساب‌ها، پرونده‌های فروش و پیگیری‌ها',
  dailyLogs: 'گزارش‌های روزانه کار',
  projects: 'پروژه‌ها، مراحل، تخصیص و رزرو مواد',
  procurement: 'درخواست‌های خرید',
  accounting: 'دفاتر حسابداری، دوره‌های مالی، خزانه و چک',
  payroll: 'کارمزدی: کارها، نرخ‌ها، کارکردها و فیش‌ها',
  workflow: 'گردش کار و قاعده‌های رویداد',
  attachments: 'فهرست پیوست‌ها (بی خود فایل‌ها)',
  media: 'فهرست کتابخانه تصاویر و فیلم‌ها (بی خود فایل‌ها)',
  settings: 'تنظیمات (بی کلیدهای محرمانه)، کالاهای منتشرشده و روش‌های ارسال سایت',
};

/** Exported tables in file order (database names) */
export const DATA_EXPORT_TABLES: ReadonlyArray<{ table: string; group: DataExportGroup }> = [
  { table: 'users', group: 'people' },
  { table: 'roles', group: 'people' },
  { table: 'personnel', group: 'people' },
  { table: 'personnel_salary_terms', group: 'people' },
  { table: 'sales_commission_terms', group: 'people' },
  { table: 'birthday_greetings', group: 'people' },
  { table: 'categories', group: 'inventory' },
  { table: 'warehouses', group: 'inventory' },
  { table: 'items', group: 'inventory' },
  { table: 'item_prices', group: 'inventory' },
  { table: 'item_code_history', group: 'inventory' },
  { table: 'item_warehouse_stocks', group: 'inventory' },
  { table: 'transactions', group: 'inventory' },
  { table: 'transfers', group: 'inventory' },
  { table: 'documents', group: 'documents' },
  { table: 'document_items', group: 'documents' },
  { table: 'invoice_approvals', group: 'documents' },
  { table: 'history_import_refs', group: 'documents' },
  { table: 'history_import_purchase_refs', group: 'documents' },
  { table: 'storefront_orders', group: 'documents' },
  { table: 'storefront_payment_receipts', group: 'documents' },
  { table: 'storefront_order_refunds', group: 'documents' },
  { table: 'storefront_sms_messages', group: 'documents' },
  { table: 'storefront_discount_redemptions', group: 'documents' },
  { table: 'customer_groups', group: 'customers' },
  { table: 'customers', group: 'customers' },
  { table: 'crm_leads', group: 'customers' },
  { table: 'crm_activities', group: 'customers' },
  { table: 'crm_lead_stage_history', group: 'customers' },
  { table: 'customer_tags', group: 'customers' },
  { table: 'customer_tag_links', group: 'customers' },
  { table: 'daily_work_logs', group: 'dailyLogs' },
  { table: 'production_projects', group: 'projects' },
  { table: 'project_stages', group: 'projects' },
  { table: 'project_product_stage_progress', group: 'projects' },
  { table: 'project_bom_allocations', group: 'projects' },
  { table: 'production_receipt_costs', group: 'projects' },
  { table: 'project_reservation_releases', group: 'projects' },
  { table: 'pending_materials', group: 'projects' },
  { table: 'project_managers', group: 'projects' },
  { table: 'stock_receipt_confirmations', group: 'projects' },
  { table: 'workshop_task_reports', group: 'projects' },
  { table: 'purchase_requisitions', group: 'procurement' },
  { table: 'accounts', group: 'accounting' },
  { table: 'fiscal_periods', group: 'accounting' },
  { table: 'accounting_lock', group: 'accounting' },
  { table: 'journal_vouchers', group: 'accounting' },
  { table: 'journal_voucher_items', group: 'accounting' },
  { table: 'item_opening_voucher_items', group: 'accounting' },
  { table: 'bank_accounts', group: 'accounting' },
  { table: 'cheques', group: 'accounting' },
  { table: 'treasury_transactions', group: 'accounting' },
  { table: 'petty_cash_expense_lines', group: 'accounting' },
  { table: 'colleague_expenses', group: 'accounting' },
  { table: 'colleague_expense_lines', group: 'accounting' },
  { table: 'credit_purchases', group: 'accounting' },
  { table: 'purchase_corrections', group: 'accounting' },
  { table: 'purchase_correction_lines', group: 'accounting' },
  { table: 'purchase_correction_shares', group: 'accounting' },
  { table: 'cost_centers', group: 'accounting' },
  { table: 'budgets', group: 'accounting' },
  { table: 'budget_amounts', group: 'accounting' },
  { table: 'sales_corrections', group: 'accounting' },
  { table: 'sales_correction_lines', group: 'accounting' },
  { table: 'fixed_asset_groups', group: 'accounting' },
  { table: 'fixed_assets', group: 'accounting' },
  { table: 'fixed_asset_vouchers', group: 'accounting' },
  { table: 'fixed_asset_depreciation_runs', group: 'accounting' },
  { table: 'fixed_asset_depreciations', group: 'accounting' },
  { table: 'statutory_remittance_lines', group: 'accounting' },
  { table: 'settlement_allocations', group: 'accounting' },
  { table: 'purchase_advance_refs', group: 'accounting' },
  { table: 'accounting_settings', group: 'accounting' },
  { table: 'task_categories', group: 'payroll' },
  { table: 'piecework_tasks', group: 'payroll' },
  { table: 'piecework_personnel_rates', group: 'payroll' },
  { table: 'piecework_task_rate_history', group: 'payroll' },
  { table: 'piecework_logs', group: 'payroll' },
  { table: 'piecework_payrolls', group: 'payroll' },
  { table: 'payroll_statutory_rates', group: 'payroll' },
  { table: 'payroll_eidi_rates', group: 'payroll' },
  { table: 'workflow_definitions', group: 'workflow' },
  { table: 'workflow_definition_versions', group: 'workflow' },
  { table: 'workflow_states', group: 'workflow' },
  { table: 'workflow_transitions', group: 'workflow' },
  { table: 'workflow_instances', group: 'workflow' },
  { table: 'workflow_history_logs', group: 'workflow' },
  { table: 'workflow_tasks', group: 'workflow' },
  { table: 'workflow_pending_approvals', group: 'workflow' },
  { table: 'workflow_delegations', group: 'workflow' },
  { table: 'event_action_rules', group: 'workflow' },
  { table: 'file_attachments', group: 'attachments' },
  { table: 'media_sections', group: 'media' },
  { table: 'media_assets', group: 'media' },
  { table: 'app_settings', group: 'settings' },
  // v11 phase 8.1: the new site's published items and delivery methods
  { table: 'storefront_products', group: 'settings' },
  { table: 'storefront_shipping_methods', group: 'settings' },
  { table: 'storefront_shipping_rates', group: 'settings' },
  // v11 phase 8.2b: the site's buyer groups (price policies) and buyer accounts
  { table: 'storefront_buyer_groups', group: 'settings' },
  { table: 'storefront_discount_codes', group: 'settings' },
  { table: 'storefront_buyer_accounts', group: 'customers' },
  // v12 phase 8c: the buyer accounts' address books
  { table: 'storefront_buyer_addresses', group: 'customers' },
  // v12 phase 12c: the products each buyer account keeps in «علاقه‌مندی‌ها»
  { table: 'storefront_wishlist_items', group: 'customers' },
  // v12 phase 12d: the buyer accounts' requests «موجود شد خبرم کن»
  { table: 'storefront_stock_alerts', group: 'customers' },
  // v12 phase 12e: the buyers' reviews of the items they received
  { table: 'storefront_reviews', group: 'customers' },
  // v11 phase 8.5: the old addresses of the WooCommerce site and where each goes
  { table: 'storefront_redirects', group: 'settings' },
  // v11 phase 8.5b: «صفحه‌های ویژه», the site's campaign pages
  { table: 'storefront_campaigns', group: 'settings' },
  // v12 phase 9b: the site's menus, a switch per place and its items
  { table: 'storefront_menus', group: 'settings' },
  { table: 'storefront_menu_items', group: 'settings' },
  // v12 phase 10b: the site's pages (draft and published copy) and the library images published content names
  { table: 'storefront_pages', group: 'settings' },
  { table: 'storefront_content_assets', group: 'settings' },
  // v12 phase 10d: the news of the site (draft and published copy)
  { table: 'storefront_news', group: 'settings' },
  // v12 phase 10e: the shop's own words for a collection of the site
  { table: 'storefront_collections', group: 'settings' },
  // v12 phase 10f: the forms the shop builds for its site (their fields and words; no answer of anyone)
  { table: 'storefront_forms', group: 'settings' },
  { table: 'storefront_notices', group: 'settings' },
  // v12 phase 11a: the timed sales of the site
  { table: 'storefront_sales', group: 'settings' },
  // v12 phase 10f: what visitors sent through the forms of the site (names and numbers of people)
  { table: 'storefront_messages', group: 'customers' },
];

/** Exported only on request, for a business-day range */
export const DATA_EXPORT_ACTIVITY_LOG_TABLE = 'activity_logs';

/** Tables left out of the export, each with its reason (written to the manifest) */
export const DATA_EXPORT_EXCLUDED_TABLES: Readonly<Record<string, string>> = {
  migrations_log: 'سابقه فنی مهاجرت‌های پایگاه‌داده',
  idempotency_keys: 'کلیدهای موقت جلوگیری از ثبت دوباره درخواست',
  form_drafts: 'پیش‌نویس‌های موقت فرم‌ها',
  notifications: 'اعلان‌های موقت هر کاربر',
  document_ref_counters: 'شمارنده فنی شماره‌گذاری اسناد',
  item_code_counters: 'شمارنده فنی کدگذاری کالا',
  outbox_events: 'صف فنی ارسال رویدادها',
  dead_letter_events: 'صف فنی رویدادهای ناموفق',
  event_action_logs: 'سابقه فنی اجرای قاعده‌های رویداد',
  webhook_subscriptions: 'کلید امضای وبهوک دارد',
  webhook_deliveries: 'سابقه فنی ارسال وبهوک‌ها',
  integration_delivery_jobs: 'صف فنی ارسال به سامانه‌های بیرونی',
  messenger_bots: 'نشانه ربات‌های پیام‌رسان را دارد',
  user_messenger_links: 'شناسه گفت‌وگوی پیام‌رسان همکاران را دارد',
  messenger_link_codes: 'کدهای موقت اتصال به پیام‌رسان',
  storefront_sms_codes: 'کدهای موقت ورود پیامکی سایت',
  storefront_email_codes: 'کدهای موقت تأیید ایمیل سایت',
  user_sessions: 'نشست‌های ورود دستگاه‌ها، نشانی IP و شناسه نشست را دارد',
  user_second_steps: 'کلید رمزشدهٔ برنامهٔ کدساز برای ورود دومرحله‌ای همکاران',
  storefront_buyer_sessions: 'نشست‌های ورود خریداران سایت که با ورود دوباره ساخته می‌شوند',
  storefront_password_tokens: 'پیوندهای یک‌بارمصرف و کوتاه‌عمر تعیین رمز خریداران سایت',
  user_notification_preferences: 'انتخاب‌های شخصی همکاران برای اعلان در پیام‌رسان',
  event_action_rule_retirements: 'پیکربندی قاعده‌های بازنشسته که ممکن است کلید داشته باشد',
  webhook_event_pattern_repairs: 'سابقه تبدیل یک‌باره الگوی رویداد اشتراک‌های وبهوک',
  woocommerce_order_logs: 'سابقه فنی همگام‌سازی سفارش‌های ووکامرس',
  wc_product_links: 'پیوند فنی کالاها با محصولات فروشگاه اینترنتی که با بازخوانی دوباره ساخته می‌شود',
  wc_sync_runs: 'سابقه فنی همگام‌سازی با فروشگاه اینترنتی',
  legacy_date_repairs: 'سابقه اصلاح یک‌باره تاریخ‌ها',
  ref_fiscal_year_corrections: 'سابقه اصلاح یک‌باره سال شماره اسناد',
  daily_log_visibility_repairs: 'سابقه اصلاح یک‌باره دید گزارش‌های روزانه',
  inventory_reconciliation_anomalies: 'سابقه فنی تطبیق موجودی',
  item_price_title_cleanup: 'سابقه پاک‌سازی یک‌باره عنوان قیمت‌ها',
  workflow_task_reopen_log: 'سابقه بازگشایی یک‌باره کارهای گردش کار',
};

/** Labels of the groups the export holds, in order (the card's content line) */
export function dataExportGroupLabels(): string[] {
  const groups: DataExportGroup[] = [];
  for (const { group } of DATA_EXPORT_TABLES) if (!groups.includes(group)) groups.push(group);
  return groups.map(g => DATA_EXPORT_GROUP_LABELS[g]);
}
