/**
 * نگه‌داشت سجل (v9.0.212، TD-522، یافته B02-07، تصمیم ت۴ الف)، مشترک سرور (`purgeOldAuditLogs` در `src/lib/auditLogger.ts`)
 * و فرم پاک‌سازی (`SystemOperationsTab.tsx`). پاک‌سازی فقط سجل `PURGEABLE_AUDIT_ENTITIES` را، با اقدامی جز
 * `CRITICAL_AUDIT_ACTIONS` و قدیمی‌تر از دوره نگه‌داشت، پاک می‌کند؛ هر نام دیگری نگه داشته می‌شود.
 */

/**
 * کمینه ثابت نگه‌داشت سجل (سیاست D-2؛ v9.0.212، TD-522، تصمیم ت۴ الف): هیچ درخواستی رویداد تازه‌تر از این را پاک نمی‌کند
 * و گزینه‌ای برای دور زدن آن نیست.
 */
export const MIN_AUDIT_RETENTION_DAYS = 90;

/** اقدام‌هایی که پاک‌سازی، در هر بخشی، هرگز پاک نمی‌کند */
export const CRITICAL_AUDIT_ACTIONS = [
  'DELETE',
  'RESTORE',
  'AUDIT_APPLY',
  'RECONCILIATION_EXECUTE',
  'SETTING_CHANGE',
  'SEED',
  'LOGIN_FAILED',
  'PURGE'
] as const;

/**
 * v9.0.212 (TD-522، یافته B02-07، تصمیم ت۴ الف): نام‌های واقعی موجودیت سجل که پاک‌سازی هرگز پاک نمی‌کند: رویدادهای مالی
 * (سند، خزانه، چک، حقوق، انبار و کالا، طرف حساب)، امنیتی (ورود، تنظیمات، خروجی داده، گردش کار)، نقش و کاربر. فهرست از
 * نام‌هایی ساخته شده که کد می‌نویسد؛ Vitest `auditEntityRetention.test.ts` هر نامی را که کد بنویسد و در این فهرست یا
 * فهرست پاک‌شدنی نباشد رد می‌کند.
 */
export const CRITICAL_AUDIT_ENTITIES = [
  // کاربر، نقش و امنیت
  'احراز هویت',
  'کاربران سیستم',
  'پروفایل کاربر',
  'نقش و دسترسی',
  'تنظیمات سیستم',
  // 10.3 package 5 (ت۴۷ item 5): a change of the treasury high-value threshold, and migration 0135's masking of old event rows
  'آستانه تراکنش کلان خزانه',
  'رویدادهای سامانه',
  'سیستم:تنظیمات_محیطی',
  'سیستم:خروجی_داده‌ها',
  'سیستم:بازنشانی کامل',
  'سیستم:ممیزی_و_تطبیق_داده‌ها',
  'سیستم:پیوست‌ها',
  'تصویرهای بارگذاری‌شده',
  'سیستم:قیدهای_پایگاه‌داده',
  'رویدادهای سیستم',
  'صف خطاهای قرنطینه (DLQ)',
  'طرح گردش کار',
  'وظیفه فرآیند کاری',
  'تفویض اختیار ورکفلو',
  // v10.1.38: staff messenger bots and each user's link to them
  'ربات پیام‌رسان',
  'اتصال پیام‌رسان',
  // حسابداری و خزانه
  'journal_voucher',
  'account',
  'cheque',
  'bank_account',
  'bank_reconciliation',
  'treasury_transaction',
  'treasury_transfer',
  'treasury_reconciliation',
  'colleague_expense',
  'credit_purchase',
  'purchase_correction',
  'opening_correction',
  'sales_correction',
  'fixed_asset',
  'fixed_asset_group',
  'fixed_asset_depreciation',
  // v12 colleague sales: a colleague's or partner's invoice settled from their running account
  'تسویه از حساب جاری',
  'حسابداری:کدینگ_پیش‌فرض',
  'حسابداری:نگاشت_مفهومی_سرفصل‌ها',
  'سال مالی',
  // v12: the lock date of the accounts, and what was recorded up to it with a reason
  'تاریخ قفل حساب‌ها',
  // v12: the budget of a year, the list of cost centres and the centre of recorded voucher rows
  'بودجه',
  'مرکز هزینه',
  'مرکز هزینهٔ ردیف سند',
  // حقوق و پرسنل
  'پرسنل',
  'فیش حقوقی',
  'پرداخت حقوق',
  'کارکرد پرکیسی',
  'عنوان پرکیسی',
  'عناوین پرکیسی',
  'نرخ اختصاصی پرسنل',
  // v10.0.210 (TD-1087): نرخ‌های سالانه بیمه و مالیات حقوق
  'نرخ بیمه و مالیات حقوق',
  'نرخ عیدی سالانه',
  // v12 evaluation: the percent, target and bonus of a seller
  'هدف و پورسانت فروش',
  // طرف حساب
  'مشتری',
  'طرف حساب',
  // v10.1.23 (N-02 بخش ۳): برچسب‌های طرف حساب
  'برچسب مشتری',
  'تامین‌کننده',
  // سند، انبار و کالا
  // v9.0.458 (TD-917): ردیف تحویل سفارش تدارکات که با نام «document» نوشته می‌شد اکنون ردیف نهایی‌سازی «اسناد انبار» است؛
  // ردیف‌های قدیمی «document» نام ناشناخته‌اند و پاک‌سازی آن‌ها را هرگز پاک نمی‌کند
  'اسناد انبار',
  'اسناد انبار / پیش‌فاکتور',
  'سند انبار',
  'رسید خرید مواد و کالا',
  'رسید تولید و تحویل محصول',
  'فاکتور فروش',
  'پیش‌فاکتور',
  'سند مرجوعی',
  'سند انبارگردانی',
  'حواله انتقال',
  'حواله خروج',
  'سند ضایعات',
  'سند برگشت از خرید',
  'سند تبدیل کالا',
  'حواله انتقال انبار',
  'ترنسفر',
  'انبارداری و موجودی',
  'کالا',
  'دسته‌بندی کالا',
  'کالاها_و_محصولات',
  'ورود اطلاعات اکسل',
  'قیمت کالا',
  'درخواست خرید',
  'پروژه تولید',
  'مرحله پروژه تولید',
  'کنترل موجودی پروژه',
  'تخصیص مواد BOM پروژه',
  'آزادسازی تخصیص BOM',
  // v10.0.21 (N-05): کتابخانه تصاویر و فیلم‌ها؛ حذف یک فایل شرکت هرگز از سجل پاک نمی‌شود
  'کتابخانه تصاویر',
  // v10.1.39 (N-01): گزارش پایان کار کارگاه (تأیید آن کارکرد کارمزدی می‌سازد) و پاسخ دریافت کالا هرگز پاک نمی‌شوند
  'گزارش کار کارگاه',
  'تأیید دریافت کالای کارگاه',
  // v11 phase 8.1: the new site's card, IBAN, key, delivery methods and published items are never purged from the log
  'فروشگاه سایت',
  // v11 phase 8.2a: a site order, its receipts and their review are never purged from the log
  'سفارش سایت',
  // v11 phase 8.2b: a site buyer account, its approval, suspension and set-password links are never purged from the log
  'حساب خریدار سایت',
  // v12 phase 8c: a site buyer's address book (kept, made the default, removed) is never purged from the log
  'نشانی خریدار سایت',
  // v12 phase 12c: a product a buyer account keeps or takes off («علاقه‌مندی‌ها») is never purged from the log
  'علاقه‌مندی خریدار سایت',
  // v12 phase 12d: a request «موجود شد خبرم کن» a buyer account makes or cancels is never purged from the log
  'خبر موجود شدن سایت',
  // v12 phase 12e: a buyer's review written, edited or removed, and a colleague's decision or reply (never the words)
  'نظر خریدار سایت',
  // v12 phase 9b: a save of one of the site's menus (before and after) is never purged from the log
  'منوی سایت',
  // v12 phase 10b: a page of the site made, saved, published, taken off the site or removed is never purged from the log
  'صفحهٔ سایت',
  // v12 phase 10d: a news item of the site made, saved, published, taken off the site or removed is never purged from the log
  'خبر سایت',
  // v12 phase 10e: the words and image of a collection of the site written or changed are never purged from the log
  'کالکشن سایت',
  // v12 phase 10f: a form of the site made, saved, switched or removed is never purged from the log
  'فرم سایت',
  'اعلان سایت',
  // v12 phase 10f: a message of the site arrived, got a status or was removed (the row never holds what the visitor wrote)
  'پیام سایت'
] as const;

/**
 * سرآغاز نام‌های متغیر موجودیت (مثل «قانون واکنش خودکار #۱۲» یا «دامنه:journal_voucher»). این نام‌ها در فهرست پاک‌شدنی
 * نیستند، پس هرگز پاک نمی‌شوند؛ فهرست فقط برای آزمون رده‌بندی است.
 */
export const CRITICAL_AUDIT_ENTITY_PREFIXES = [
  'قانون واکنش خودکار',
  'قانون:',
  'صف خطاهای قرنطینه #',
  'اشتراک وب‌هوک: ',
  'اکشن_هندلر:',
  'دامنه:',
  'ورکفلو ('
] as const;

/**
 * فقط سجل این بخش‌های عملیاتی پس از دوره نگه‌داشت پاک‌شدنی است. هر نام دیگری، نام‌های قدیمی، متغیر یا ناشناخته هم،
 * نگه داشته می‌شود، و رویدادی با اقدام بحرانی در این بخش‌ها هم پاک نمی‌شود.
 */
export const PURGEABLE_AUDIT_ENTITIES = [
  'فرصت فروش CRM',
  'اقدام و تماس CRM',
  'گزارش کار روزانه',
  'پیشرفت به تفکیک کد کالا',
  'دسته‌بندی کاری',
  'ماده اولیه',
  'کد کالا',
  'انبار',
  // 10.2 package 6 (D-04): catalog refreshes and stock pushes to the online shop (counts only, no prices)
  'فروشگاه اینترنتی',
  // v10.2 package 9: a colleague's birthday reaction or greeting
  'تبریک تولد'
] as const;

export type PurgeableAuditEntity = (typeof PURGEABLE_AUDIT_ENTITIES)[number];

/** نام فارسی هر بخش پاک‌شدنی در فرم پاک‌سازی (نام ذخیره‌شده، مثل «فرصت فروش CRM»، متن خودش را نگه می‌دارد) */
export const PURGEABLE_AUDIT_ENTITY_LABELS: Record<PurgeableAuditEntity, string> = {
  'فرصت فروش CRM': 'پرونده‌های فروش',
  'اقدام و تماس CRM': 'اقدام‌ها و پیگیری‌های فروش',
  'گزارش کار روزانه': 'گزارش کار روزانه',
  'پیشرفت به تفکیک کد کالا': 'پیشرفت پروژه به تفکیک کد کالا',
  'دسته‌بندی کاری': 'دسته‌بندی کارها',
  'ماده اولیه': 'درخواست ماده اولیه',
  'کد کالا': 'گرفتن شماره کد کالا',
  'انبار': 'تعریف انبار',
  'فروشگاه اینترنتی': 'همگام‌سازی با ووکامرس سایت قدیم',
  'تبریک تولد': 'تبریک‌های تولد همکاران'
};
