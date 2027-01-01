/**
 * v9.0.86 (TD-880، مدل مجوز §۴.۲، تصمیم ت۱ و مدل مجوز تأییدشده): کاتالوگ مجوز یک فایل مشترک سرور و مرورگر است.
 * هر کلید عنوان، توضیح و گروه دارد و کلیدی که بی کلید دیگری بی‌معناست آن را در `requires` نام می‌برد (هر کار یک بخش
 * به «مشاهده» همان بخش نیاز دارد). سرور هنگام ذخیره نقش نیازها را می‌افزاید (`withRequiredPermissions`) و فرم نقش با
 * تیک زدن یک مجوز نیازهایش را می‌زند و با برداشتن آن، مجوزهای وابسته را برمی‌دارد (`withoutPermission`).
 * این فایل به چیزی از سرور یا مرورگر وابسته نیست.
 */

/** تنها نقشی که کد برنامه به نامش می‌شناسد: «مدیر سیستم» همیشه همه مجوزها را دارد (مدل مجوز §۴.۱ قاعده ۳) */
export const SYSTEM_ADMIN_ROLE = 'admin';

/** کد نقش «مدیر سیستم» است، بی‌توجه به فاصله و بزرگی حروف */
export function isSystemAdminRole(role: string | null | undefined): boolean {
  return (role ?? '').trim().toLowerCase() === SYSTEM_ADMIN_ROLE;
}

export interface PermissionDefinition {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  /** کلیدهایی که این مجوز بی آن‌ها کار نمی‌کند؛ ذخیره نقش آن‌ها را هم می‌افزاید */
  readonly requires?: readonly string[];
}

export interface PermissionGroupDefinition {
  readonly category: string;
  readonly permissions: readonly PermissionDefinition[];
}

export const PERMISSION_CATALOG: readonly PermissionGroupDefinition[] = [
  {
    category: 'مدیریت کالا و محصولات',
    permissions: [
      { key: 'products.view', title: 'مشاهده کالاها و موجودی', description: 'دسترسی به فهرست کالاها، جزئیات و قیمت‌ها، و مبلغ رسید، حواله و سندهای خرید برای کسی که سندها را می‌بیند' },
      { key: 'products.create', title: 'تعریف کالای جدید', description: 'امکان اضافه کردن کالا و محصول جدید به انبار', requires: ['products.view'] },
      { key: 'products.edit', title: 'ویرایش اطلاعات کالا', description: 'تغییر عنوان، وزن، رنگ و تصویر کالاها', requires: ['products.view'] },
      { key: 'products.change_code', title: 'تغییر کد کالا', description: 'تغییر کد کالای ثبت‌شده با دلیل، با سابقه کدهای قبلی؛ سفارش سایت با کد قدیم هم کالا را پیدا می‌کند', requires: ['products.edit'] },
      { key: 'products.edit_price', title: 'ویرایش قیمت‌ها', description: 'تغییر قیمت‌های خرید و فروش کالا', requires: ['products.view'] },
      { key: 'products.delete', title: 'حذف کالا', description: 'امکان حذف نرم کالا از سیستم', requires: ['products.view'] },
    ]
  },
  {
    category: 'کتابخانه تصاویر و فیلم‌ها',
    permissions: [
      { key: 'media.view', title: 'مشاهده کتابخانه تصاویر', description: 'دیدن تصویرها و فیلم‌های محصولات و بخش‌های دیگر و دانلود نسخه سبک و اصلی آن‌ها' },
      { key: 'media.upload', title: 'بارگذاری در کتابخانه تصاویر', description: 'بارگذاری تصویر و فیلم و ویرایش و حذف فایل‌هایی که خود کاربر فرستاده', requires: ['media.view'] },
      { key: 'media.manage', title: 'مدیریت کتابخانه تصاویر', description: 'ویرایش و حذف همه فایل‌ها و ساخت دوباره نسخه سبک تصویرها', requires: ['media.view'] },
    ],
  },
  {
    category: 'انبارداری و جابجایی',
    permissions: [
      { key: 'warehouse.view', title: 'مشاهده انبارها', description: 'مشاهده لیست انبارها و موجودی تفکیکی' },
      { key: 'warehouse.manage', title: 'تعریف و ویرایش انبارها', description: 'افزودن، ویرایش و حذف انبارها', requires: ['warehouse.view'] },
      { key: 'warehouse.in', title: 'ثبت ورود کالا (رسید)', description: 'افزایش موجودی و ثبت رسیدهای ورودی', requires: ['warehouse.view'] },
      // v10.1.6 (N-06، TD-1262، تصمیم ت۲۶): ورود محصول ساخته‌شده بی پروژه با سند حسابداری در برابر هزینه؛ پیش‌فرض به هیچ نقشی داده نمی‌شود
      { key: 'warehouse.production_receipt', title: 'ثبت تولید بدون پروژه', description: 'ورود محصول ساخته‌شده بی پروژه به انبار از صفحه «ورود و خروج انبار»، با سند حسابداری در برابر «مصرف مواد بی پروژه»', requires: ['warehouse.in'] },
      { key: 'warehouse.out', title: 'ثبت خروج کالا (حواله)', description: 'کاهش موجودی، ثبت حواله‌های خروجی و برگشت کالا به تأمین‌کننده', requires: ['warehouse.view'] },
      { key: 'warehouse.transfer', title: 'جابجایی بین انبارها', description: 'انتقال کالا از یک انبار به انبار دیگر', requires: ['warehouse.view'] },
      // v11 history import (1405 replay, tool 2): posting a month of past warehouse movements from Excel at once; given to no role by default
      { key: 'warehouse.history_import', title: 'ورود سابقهٔ گردش انبار از اکسل', description: 'ثبت یک‌جای موجودی اولیه، رسیدهای خرید و تولید، حواله‌های مصرف، ضایعات و انتقال‌های گذشته از پروندهٔ اکسل، به ترتیب روز و پس از پیش‌نمایش؛ سندهای حسابداری پیش‌نویس می‌مانند', requires: ['warehouse.in', 'warehouse.out'] },
      // v8.0.4 (TD-257، تصمیم مالک محصول): استثنای قاعده تاریخ سند انبار؛ پیش‌فرض به هیچ نقشی داده نمی‌شود
      { key: 'warehouse.backdate', title: 'ثبت سند انبار با تاریخ گذشته', description: 'ثبت گردش با تاریخی پیش از آخرین گردش کالا، فقط وقتی موجودی انبار در آن تاریخ و پس از آن منفی نشود', requires: ['warehouse.view'] },
      { key: 'inventory.reconcile', title: 'ممیزی کاردکس و بازسازی انبار', description: 'اجرای بازسازی انبار و تطبیق تراکنش‌ها با دفتر کاردکس', requires: ['warehouse.view'] },
      // v9.0.90 (TD-487، تصمیم ت۳): اصلاح WAC از بازپخش کاردکس با سند پیش‌نویس اختلاف ارزش؛ پیش‌فرض به هیچ نقشی داده نمی‌شود
      { key: 'inventory.wac_correct', title: 'اصلاح میانگین بها از کاردکس', description: 'برابر کردن میانگین بهای کالا با بازپخش کاردکس، همراه با سند پیش‌نویس اختلاف ارزش در برابر «کسری و اضافات انبار»', requires: ['warehouse.view'] },
    ]
  },
  {
    category: 'اسناد و فاکتورها',
    permissions: [
      { key: 'documents.view', title: 'مشاهده فاکتورها', description: 'مشاهده فهرست فاکتورها، پیش‌فاکتورها و سندهای انبار. مبلغ رسید، حواله و سندهای خرید با «مشاهده کالاها و موجودی» دیده می‌شود' },
      { key: 'documents.create', title: 'صدور فاکتور و پیش‌فاکتور', description: 'ثبت پیش‌نویس و پیش‌فاکتور فروش و برگشت از فروش', requires: ['documents.view'] },
      // v9.0.125 (TD-541 / TD-771، تصمیم ت۱ بسته ۸): جای قاعده «کاربر فروش فقط پیش‌فاکتور» که با کد نقش نوشته شده بود
      { key: 'documents.finalize', title: 'قطعی کردن سند فروش', description: 'ثبت قطعی یا نهایی کردن فاکتور، پیش‌فاکتور و برگشت از فروش، با کسر یا افزایش موجودی و صدور سند حسابداری', requires: ['documents.view'] },
      { key: 'documents.edit', title: 'ویرایش فاکتورها', description: 'اصلاح اقلام و مشخصات فاکتورهای صادرشده', requires: ['documents.view'] },
      { key: 'documents.delete', title: 'حذف فاکتور', description: 'ابطال فاکتور فروش و خرید، پیش‌فاکتور و برگشت از فروش، با برگشت خودکار موجودی کالاها', requires: ['documents.view'] },
      // v11 phase 6.1j (S7، کارت ت۵۶-۷): به هر نقشی که «حذف فاکتور» داشت داده شد تا دسترسی کسی کم نشود
      { key: 'documents.void_stock', title: 'باطل کردن سند انبار', description: 'ابطال رسید، رسید تولید، حواله، ضایعات، برگشت از خرید، حواله انتقال و انبارگردانی، با برگشت گردش کالا و سند حسابداری آن', requires: ['documents.view'] },
    ]
  },
  {
    category: 'انبارگردانی',
    permissions: [
      { key: 'audit.view', title: 'مشاهده انبارگردانی', description: 'مشاهده دوره‌ها و سوابق انبارگردانی' },
      { key: 'audit.apply', title: 'اعمال و تسویه مغایرت', description: 'تأیید نهایی و اصلاح خودکار موجودی انبار', requires: ['audit.view'] },
    ]
  },
  {
    category: 'مدیریت مشتریان',
    permissions: [
      { key: 'customers.view', title: 'مشاهده لیست مشتریان', description: 'مشاهده اطلاعات تماس و سوابق خریداران' },
      { key: 'customers.manage', title: 'مدیریت کامل مشتریان', description: 'افزودن و ویرایش خریداران و برچسب‌ها', requires: ['customers.view'] },
      { key: 'customers.delete', title: 'حذف طرف حساب', description: 'حذف مشتری یا تأمین‌کننده‌ای که کار باز ندارد', requires: ['customers.view'] },
    ]
  },
  {
    category: 'کنترل پروژه‌های تولید',
    permissions: [
      { key: 'projects.view', title: 'مشاهده پروژه‌ها و مراحل', description: 'دسترسی به فهرست پروژه‌ها، نمودار گانت، تخته پروژه‌ها و مراحل تولید' },
      { key: 'projects.create', title: 'تعریف پروژه تولید جدید', description: 'ایجاد پروژه، تعیین کد مشتری و کد کالا و مراحل پیش‌فرض', requires: ['projects.view'] },
      { key: 'projects.edit', title: 'ویرایش پروژه و مراحل تولید', description: 'تغییر وضعیت، پیشرفت، زمان‌بندی، تخصیص پرسنل و منابع هر مرحله', requires: ['projects.view'] },
      { key: 'projects.delete', title: 'حذف پروژه تولید', description: 'حذف پروژه و مراحل مرتبط با آن', requires: ['projects.view'] },
    ]
  },
  {
    category: 'گردش کار و کارتابل تأییدها',
    permissions: [
      { key: 'workflow.view', title: 'مشاهده فرآیندها و کارتابل تأییدها', description: 'دسترسی به کارتابل وظایف، مشاهده وضعیت فرآیندها و سوابق امضاها' },
      { key: 'workflow.execute', title: 'شروع و اجرای فرآیندها', description: 'امکان شروع نمونه فرآیند کاری جدید بر روی اسناد و موجودیت‌ها', requires: ['workflow.view'] },
      { key: 'workflow.approve', title: 'تأیید و رد درخواست‌ها در کارتابل', description: 'امکان امضا، تأیید یا رد درخواست‌ها در کارتابل و فرآیندهای مجاز', requires: ['workflow.view'] },
      { key: 'workflow.manage', title: 'مدیریت و طراحی جریان‌های کاری', description: 'طراحی گرافیکی فرآیندها، نسخه‌بندی طرح، قاعده‌های شرطی و تحلیل مهلت انجام', requires: ['workflow.view'] },
      { key: 'workflow.admin', title: 'مدیریت ارشد و همگام‌سازی فرآیندها', description: 'همگام‌سازی الگوهای پیش‌فرض و مدیریت تنظیمات ساختاری فرآیندها', requires: ['workflow.view'] },
    ]
  },
  {
    category: 'گذرگاه رویدادها، صف ارسال و وب‌هوک‌ها',
    permissions: [
      { key: 'events.view', title: 'مشاهده رویدادها و صف ارسال', description: 'مشاهده رویدادهای دامنه، پیام‌های صف ارسال و پیام‌های قرنطینه' },
      { key: 'events.manage', title: 'مدیریت قوانین رویدادها و وب‌هوک‌ها', description: 'تعریف اقدام‌های خودکار، تنظیم اشتراک‌های وب‌هوک و ارسال دوباره پیام‌های قرنطینه', requires: ['events.view'] },
    ]
  },
  {
    category: 'گزارش کار روزانه و اعلان‌ها',
    permissions: [
      { key: 'daily_logs.view', title: 'مشاهده گزارش کارهای روزانه', description: 'مشاهده گزارش کارهای خود و گزارش‌هایی که در آن‌ها به کاربر اشاره شده یا کاربر مجاز است' },
      { key: 'daily_logs.create', title: 'ثبت و ویرایش گزارش کار روزانه', description: 'امکان ثبت، ویرایش و حذف گزارش کار روزانه خود', requires: ['daily_logs.view'] },
      { key: 'daily_logs.manage_all', title: 'مدیریت و نظارت کامل گزارش‌ها', description: 'مشاهده همه گزارش‌های کار (شخصی هم)، ثبت بازخورد مدیریتی و ویرایش و حذف گزارش دیگران', requires: ['daily_logs.view'] },
    ]
  },
  {
    category: 'ارتباط با مشتری و فروش',
    permissions: [
      { key: 'crm.view', title: 'مشاهده ارتباط با مشتری و قیف فروش', description: 'دسترسی به پرونده‌های فروش، قیف فروش، دفترچه تماس‌ها و پیگیری‌ها' },
      { key: 'crm.manage', title: 'مدیریت پرونده‌ها و تماس‌های ارتباط با مشتری', description: 'امکان ثبت، ویرایش، تغییر مراحل فروش و ثبت تماس‌ها و پیگیری‌ها', requires: ['crm.view'] },
      { key: 'crm.delete', title: 'حذف پرونده‌های فروش', description: 'امکان حذف پرونده‌های فروش و سوابق آن‌ها', requires: ['crm.view'] },
    ]
  },
  {
    category: 'مدیریت پرسنل و منابع انسانی',
    permissions: [
      { key: 'personnel.view', title: 'مشاهده لیست و پرونده پرسنل', description: 'دسترسی به مشاهده مشخصات فردی، شغلی و مهارت‌های پرسنل؛ اطلاعات بانکی با پوشش' },
      { key: 'personnel.manage', title: 'مدیریت کامل پرسنل', description: 'امکان ثبت، ویرایش، قطع همکاری و حذف مشخصات پرسنل؛ اطلاعات بانکی پرونده و فیش را بی پوشش می‌بیند', requires: ['personnel.view'] },
      // v9.0.126 (TD-882، مدل مجوز §۴.۲): پیش‌تر بیرون از کاتالوگ بود و کد نقش «مدیر» جای آن را می‌گرفت
      { key: 'personnel.view_sensitive', title: 'مشاهده اطلاعات بانکی پرسنل', description: 'شماره کارت، شبا، شماره حساب و نام کاربری نوبیتکس پرونده پرسنل بدون پوشش', requires: ['personnel.view'] },
    ]
  },
  {
    category: 'دستمزد و کارهای کارمزدی',
    permissions: [
      { key: 'piecework.view', title: 'مشاهده تعرفه‌ها و گزارش‌های کارمزدی', description: 'مشاهده لیست عناوین کاری، نرخ‌ها، ثبت کارکردها و فیش‌های حقوقی' },
      // v9.0.320 (TD-805، B12P-02، تصمیم ت۲ الف): هر کار حقوق کلید هم‌نام خودش را می‌پرسد؛ «مدیریت کامل پرسنل» فقط پرونده پرسنل است
      { key: 'piecework.manage_tasks', title: 'مدیریت عناوین کاری و نرخ‌های پایه', description: 'تعریف، ویرایش، حذف و بازیابی عناوین کاری و دسته‌بندی‌ها، بارگذاری اکسل عناوین، نرخ پایه و نرخ اختصاصی هر پرسنل؛ نرخ دستی در فرم کارکرد', requires: ['piecework.view'] },
      { key: 'piecework.log', title: 'ثبت و ویرایش کارکرد پرسنل', description: 'ثبت، ویرایش و حذف کارکردی که هنوز در فیشی نیامده، و تخصیص آن به پروژه', requires: ['piecework.view'] },
      { key: 'piecework.log_import', title: 'ورود کارکرد پرسنل از اکسل', description: 'ثبت یک‌جای کارکرد همکاران از برگهٔ «کارکرد و پروژه» در روز آخر هر ماه، پس از پیش‌نمایش؛ کارکرد ماهی که فیشش صادر شده رد می‌شود و فی دیگر از نرخ برنامه «مدیریت عناوین کاری و نرخ‌های پایه» را می‌خواهد', requires: ['piecework.log'] },
      { key: 'piecework.payroll', title: 'محاسبه و صدور فیش حقوقی', description: 'صدور فیش پیش‌نویس با کسر مساعده، ثبت سند حسابداری و ابطال فیش', requires: ['piecework.view'] },
      // v10.0.193 (TD-1083، طرح حقوق ت۱ الف): تأیید جدا از صدور؛ مهاجرت 0101 آن را به هر نقش دارای piecework.payroll داد
      { key: 'piecework.payroll_approve', title: 'تأیید فیش حقوق', description: 'تأیید فیش پیش‌نویس و بازگرداندن فیش تأییدشده بی پرداخت به پیش‌نویس (تا وقتی سند آن پیش‌نویس است)؛ صادرکننده فیش و آخرین ویرایشگر مبلغ آن را تأیید نمی‌کنند و پس از تأیید کاربر دیگری آن را می‌پردازند؛ هیچ‌کس فیش خودش را تأیید یا پرداخت نمی‌کند', requires: ['piecework.view'] },
      { key: 'piecework.pay', title: 'پرداخت و ابطال پرداخت فیش', description: 'ثبت پرداخت خزانه‌ای فیش تأییدشده و ابطال پرداخت آن', requires: ['piecework.view'] },
      // v9.0.126 (TD-882): پیش‌تر بیرون از کاتالوگ بود و کد نقش «مدیر» جای آن را می‌گرفت
      // v10.0.210 (TD-1087، طرح حقوق ت۴ الف): نرخ‌های سالانه بیمه و مالیات حقوق؛ روز انتشار به هیچ نقشی داده نمی‌شود
      { key: 'payroll.rates_manage', title: 'نرخ‌های بیمه و مالیات حقوق', description: 'ورود و ویرایش درصدهای بیمه سهم کارگر و کارفرما، سقف دستمزد مشمول بیمه و پله‌های مالیات حقوق هر سال', requires: ['piecework.view'] },
      // v12 evaluation: nobody but the admin has them at the release; a seller sees their own numbers without either
      { key: 'sales_commission.view', title: 'مشاهده پورسانت همه فروشندگان', description: 'صفحهٔ «پورسانت فروش»: فروش، هدف، پول دریافت‌شده و پورسانت هر فروشنده در هر ماه، با فاکتورهای آن؛ هر فروشنده پورسانت خودش را بی این مجوز می‌بیند' },
      { key: 'sales_commission.manage', title: 'تعیین هدف و پورسانت فروشنده', description: 'ورود و ویرایش درصد پورسانت، هدف فروش ماهانه و پاداش رسیدن به هدف هر فروشنده، هر کدام از یک تاریخ', requires: ['sales_commission.view'] },
      { key: 'payroll.view_sensitive', title: 'مشاهده اطلاعات بانکی فیش‌ها', description: 'شماره کارت، شبا و نام کاربری نوبیتکس فیش‌های حقوق بدون پوشش', requires: ['piecework.view'] },
    ]
  },
  {
    // v10.1.37 (N-01، TD-1283، طرح کارتابل کارگاه): کارتابل گوشی پرسنل کارگاه و بررسی گزارش‌های کار؛ به هیچ نقش موجودی داده نمی‌شود
    category: 'کارتابل کارگاه',
    permissions: [
      { key: 'workshop.self', title: 'کارتابل کارگاه خودم', description: 'دیدن کارهای سپرده‌شده و حواله‌های تحویلی خود، تأیید دریافت و ثبت تعداد پایان هر کار؛ فقط برای کاربری که به پرونده پرسنلی وصل است' },
      { key: 'workshop.review', title: 'بررسی گزارش‌های کار کارگاه', description: 'تأیید با امکان اصلاح تعداد یا رد گزارش پایان کار پرسنل در پروژه‌هایی که کاربر مسئول آن‌هاست؛ تأیید، کارکرد کارمزدی می‌سازد', requires: ['projects.view'] },
      { key: 'workshop.long_session', title: 'ماندن ورود تا ۷ روز', description: 'ورود این کاربر روی گوشی ۷ روز می‌ماند و هر روز دوباره نمی‌پرسد، فقط وقتی نقش جز «کارتابل کارگاه خودم» مجوز دیگری ندارد؛ ورود دیگران ۲۴ ساعت است', requires: ['workshop.self'] },
    ]
  },
  {
    category: 'مواد اولیه در انتظار تأیید',
    permissions: [
      { key: 'pending_materials.view', title: 'مشاهده درخواست‌های مواد اولیه', description: 'مشاهده پیشنهادها و ثبت مواد اولیه توسط کاربران' },
      { key: 'pending_materials.create', title: 'ثبت درخواست ماده اولیه', description: 'فرستادن ماده سفارشی کنترل پروژه به صف بررسی انبار (کالا فقط با تأیید ساخته می‌شود)', requires: ['pending_materials.view'] },
      { key: 'pending_materials.approve', title: 'تأیید و تبدیل به کالا/انبار', description: 'تأیید درخواست‌های مواد اولیه و انتقال به انبار اصلی یا رد درخواست', requires: ['pending_materials.view'] },
      { key: 'pending_materials.delete', title: 'حذف درخواست مواد اولیه', description: 'حذف درخواست‌های مواد اولیه ثبت‌شده', requires: ['pending_materials.view'] },
    ]
  },
  {
    category: 'خرید و تدارکات',
    permissions: [
      { key: 'procurement.view', title: 'مشاهده درخواست‌های خرید و کارتابل تدارکات', description: 'مشاهده لیست درخواست‌های خرید، نیازمندی‌های پروژه‌ها و وضعیت تامین' },
      { key: 'procurement.create', title: 'ثبت درخواست خرید جدید', description: 'ثبت درخواست خرید دستی یا کسری کالا مستقل از پروژه‌ها', requires: ['procurement.view'] },
      { key: 'procurement.manage', title: 'مدیریت و استعلام تدارکات', description: 'بررسی درخواست‌ها، ثبت برآورد قیمت، تفکیک اقلام و تخصیص تامین‌کننده', requires: ['procurement.view'] },
      { key: 'procurement.order', title: 'صدور سفارش خرید قطعی و فاکتور خرید', description: 'تبدیل درخواست‌های خرید تأییدشده به اسناد و فاکتورهای خرید رسمی انبار', requires: ['procurement.view'] },
      { key: 'procurement.approve', title: 'تأیید کارتابلی درخواست‌های خرید', description: 'تأیید مراحل گردش کار درخواست‌های خرید جهت صدور سفارش قطعی', requires: ['procurement.view'] },
    ]
  },
  {
    category: 'حسابداری، اسناد مالی و خزانه‌داری',
    permissions: [
      { key: 'accounting.view', title: 'مشاهده اسناد و دفاتر حسابداری', description: 'دسترسی به اسناد حسابداری، دفتر روزنامه، کل، معین و گزارش‌ها' },
      { key: 'accounting.vouchers', title: 'صدور و ویرایش اسناد حسابداری', description: 'ثبت، ویرایش و حذف پیش‌نویس، سند برگشتی و سند اصلاحی', requires: ['accounting.view'] },
      // v10.0.27 (TD-965، طرح حقوق ت۹): تأیید جدا از ثبت؛ مهاجرت 0098 آن را به هر نقش دارای accounting.vouchers داد
      { key: 'accounting.vouchers_approve', title: 'تأیید و قطعی کردن سند حسابداری', description: 'تأیید سند پیش‌نویس، بازگرداندن سند تأییدشده به پیش‌نویس و قطعی کردن سند؛ ثبت‌کننده سند دستی آن را تأیید نمی‌کند', requires: ['accounting.vouchers', 'workflow.approve'] },
      // v11 phase 6.1b (M3, decision ت۵۶-۳): پیش‌فرض به هیچ نقشی داده نمی‌شود؛ مدیر سیستم همیشه دارد
      { key: 'accounting.control_adjustment', title: 'اصلاح حساب کنترلی', description: 'ثبت سند دستی و سند اصلاحی روی حساب‌های کنترلی (بانک و صندوق، موجودی کالا، بدهکاران و بستانکاران تجاری، حقوق، بیمه، مالیات و عیدی پرداختنی، مساعده و حساب‌های چک) با نوشتن دلیل؛ ثبت عادی این حساب‌ها از دفتر خودشان است', requires: ['accounting.vouchers'] },
      { key: 'accounting.coa', title: 'مدیریت کدینگ حساب‌ها', description: 'تعریف، ویرایش و حذف حساب‌های گروه، کل، معین و تفصیلی', requires: ['accounting.view'] },
      { key: 'accounting.treasury', title: 'عملیات خزانه‌داری (دریافت و پرداخت)', description: 'ثبت و پیگیری نقدینگی، حساب‌های بانکی، پوز و حواله‌ها', requires: ['accounting.view'] },
      { key: 'accounting.cheques', title: 'مدیریت دفتر چک صیادی', description: 'ثبت چک‌های دریافتی/پرداختی، تغییر وضعیت وصول، برگشت و واگذاری', requires: ['accounting.view'] },
      // v12 (full review fixes, package 7): given to no role by default, the system admin always holds it
      { key: 'accounting.cheque_undo_clearing', title: 'لغو وصول چک', description: 'برگرداندن چکی که اشتباهی «وصول شده» ثبت شده به گام پیش از وصول، با نوشتن دلیل؛ مانده حساب و سند حسابداری هم برمی‌گردد', requires: ['accounting.cheques'] },
      // v12 (full review fixes, package 7): given to no role by default, the system admin always holds it
      { key: 'accounting.purchase_correction', title: 'اصلاح بهای خرید', description: 'اصلاح قیمت رسید یا فاکتور خریدی که کالایش وارد انبار شده، با نوشتن دلیل؛ طلب تأمین‌کننده، بهای موجودی و بهای کالای خارج‌شده را عوض می‌کند. ثبت و لغو هزینه‌های خرید (مثل کرایه) و نوشتن بهای کالای پیداشده در شمارش انبار و اصلاح بهای موجودی اولیه هم با همین مجوز است', requires: ['accounting.view'] },
      // v12 request 9: given to no role by default, the system admin always holds it
      { key: 'accounting.sales_correction', title: 'اصلاح قیمت فروش', description: 'اصلاح قیمت و تخفیف فاکتور فروش نهایی با یک سند جدا و نوشتن دلیل؛ بدهی مشتری، فروش و مالیات فاکتور عوض می‌شود و شماره، تاریخ و موجودی انبار نه. مازاد پول دریافت‌شده علی‌الحساب مشتری می‌ماند', requires: ['accounting.view'] },
      // v12 evaluation: given to no role by default, the system admin always holds it
      { key: 'accounting.fixed_assets', title: 'دارایی‌های ثابت و استهلاک', description: 'ثبت دارایی‌های ثابت و گروه‌هایشان، ساختن و لغو سند استهلاک ماهانه، و فروش یا کنار گذاشتن دارایی؛ سندها پیش‌نویس می‌مانند تا حسابدار تأیید کند', requires: ['accounting.view'] },
      // v8.0.118 (TD-409، تصمیم مالک محصول): برای مانده‌های افتتاحیه؛ پیش‌فرض به هیچ نقشی داده نمی‌شود
      { key: 'accounting.treasury_no_voucher', title: 'ثبت خزانه و چک بدون سند حسابداری', description: 'ثبت دریافت، پرداخت، انتقال وجه یا چک بدون صدور سند حسابداری (مثلاً مانده افتتاحیه)؛ این موارد در بررسی سلامت مالی فهرست می‌شوند', requires: ['accounting.treasury'] },
      // v11 history import (1405 replay): posting a month of past receipts and payments from Excel at once; given to no role by default
      { key: 'accounting.history_import', title: 'ورود سابقهٔ دریافت و پرداخت از اکسل', description: 'ثبت یک‌جای دریافت‌ها، پرداخت‌ها، انتقال‌ها و پرداخت فیش‌های گذشته از پروندهٔ اکسل، پس از پیش‌نمایش؛ سندهای حسابداری پیش‌نویس می‌مانند', requires: ['accounting.treasury'] },
      { key: 'accounting.reports', title: 'مشاهده تراز آزمایشی و صورت‌های مالی', description: 'مشاهده تراز آزمایشی، ترازنامه، صورت سود و زیان و کارت حساب', requires: ['accounting.view'] },
      { key: 'accounting.fiscal_close', title: 'اجرای بستن سال مالی', description: 'بستن حساب‌های موقت و دائم سال مالی و صدور اسناد اختتامیه و افتتاحیه سال بعد؛ و قفل کردن حساب‌ها تا یک تاریخ', requires: ['accounting.view'] },
      // v9.0.161 (TD-543، تصمیم ت۲ مالک محصول): پیش‌فرض به هیچ نقشی داده نمی‌شود؛ مدیر سیستم آن را به نقشی می‌دهد
      { key: 'accounting.fiscal_reopen', title: 'بازگشایی سال مالی', description: 'بازگشایی آخرین سال مالی بسته با دلیل؛ اسناد بستن همان سال بی‌اثر می‌شوند. عقب بردن یا برداشتن تاریخ قفل حساب‌ها هم با همین مجوز است', requires: ['accounting.vouchers'] },
      // v12 (full review fixes, package 7): given to no role by default, the system admin always holds it
      { key: 'accounting.locked_period_write', title: 'ثبت پیش از تاریخ قفل', description: 'ثبت، تأیید یا حذف سند با تاریخی که حساب‌ها تا آن قفل است، هر بار با نوشتن دلیل؛ دلیل و نام کاربر در تاریخچهٔ فعالیت‌ها می‌ماند', requires: ['accounting.view'] },
    ]
  },
  {
    category: 'ووکامرس (سایت قدیم)',
    permissions: [
      { key: 'woocommerce.view', title: 'مشاهده وضعیت اتصال و سفارشات ووکامرس', description: 'مشاهده همگام‌سازی محصولات، کد کالاها و سوابق سفارش‌های واردشده' },
      { key: 'woocommerce.manage', title: 'تنظیمات اتصال و همگام‌سازی دستی', description: 'تنظیم کلیدهای اتصال ووکامرس، وب‌هوک‌ها و اجرای همگام‌سازی خودکار', requires: ['woocommerce.view'] },
    ]
  },
  {
    category: 'فروشگاه سایت',
    permissions: [
      { key: 'storefront.view', title: 'مشاهده تنظیمات فروشگاه سایت', description: 'دیدن کالاهای منتشرشده روی سایت، روش‌ها و نرخ‌های ارسال، کارت و شبای دریافت پول و لیست‌های قیمت سایت' },
      { key: 'storefront.manage', title: 'مدیریت فروشگاه سایت', description: 'انتشار و برداشتن کالا از سایت، نشانی و متن جست‌وجوی کالا، روش‌ها و نرخ‌های ارسال و سقف ارسال رایگان؛ عوض کردن کارت، شبا و حساب دریافت پول افزون بر این مجوز خزانه را هم می‌خواهد', requires: ['storefront.view'] },
      // given to no role by default: a new key stops the site until it is put on the site's server
      { key: 'storefront.key', title: 'ساخت کلید برنامه سایت', description: 'ساخت کلید تازه برای برنامه سایت؛ کلید پیشین همان دم از کار می‌افتد و سایت تا گذاشتن کلید تازه روی سرور آن، کالایی نشان نمی‌دهد', requires: ['storefront.view'] },
      // v12 phase 9b (V12_SITE_NEXT_START_PLAN.md §6): menus now, news, pages and banners from phase 10; apart from
      // storefront.manage, so an editor of content never reaches the card, the prices or the site's key
      { key: 'site_content.view', title: 'مشاهده منوها و محتوای سایت', description: 'دیدن منوی بالا، منوی همبرگری، پاورقی و نوار پایین گوشی سایت و آنچه هر پیوند به آن می‌رود، و دیدن صفحه‌ها و خبرهای سایت و پیش‌نویس آن‌ها، و متن و تصویر کالکشن‌ها' },
      { key: 'site_content.manage', title: 'ویرایش منوها و محتوای سایت', description: 'ساخت و ویرایش منوهای سایت و روشن و خاموش کردن هر منو روی سایت؛ ساخت، ویرایش، انتشار و حذف صفحه‌ها و خبرهای سایت؛ نوشتن متن و تصویر کالکشن‌ها', requires: ['site_content.view'] },
    ]
  },
  {
    category: 'سفارش‌های سایت',
    permissions: [
      { key: 'site_orders.view', title: 'مشاهده سفارش‌های سایت', description: 'دیدن سفارش‌های سایت، نشانی و شماره خریدار، رسیدهای کارت‌به‌کارت و وضعیت ارسال' },
      { key: 'site_orders.manage', title: 'رسیدگی به سفارش‌های سایت', description: 'رد رسید، لغو سفارش و ثبت ارسال و تحویل؛ تأیید پرداخت افزون بر این مجوز خزانه و قطعی کردن سند را هم می‌خواهد', requires: ['site_orders.view'] },
    ]
  },
  {
    category: 'خریداران سایت',
    permissions: [
      { key: 'site_buyers.view', title: 'مشاهده خریداران سایت', description: 'دیدن حساب‌های خریداران سایت، درخواست‌های خرید عمده، نام شرکت، شناسهٔ ملی و شمارهٔ همراه' },
      { key: 'site_buyers.manage', title: 'رسیدگی به خریداران عمدهٔ سایت', description: 'تأیید یا رد درخواست خرید عمده، انتخاب گروه خریدار و طرف حساب، تعلیق حساب و ساخت پیوند تعیین رمز', requires: ['site_buyers.view'] },
    ]
  },
  {
    // v12 phase 10f (V12_SITE_NEXT_START_PLAN.md §7.5, 9): apart from site_content.*, because a message holds the name
    // and the number of a person; an editor of the site's pages does not read them
    category: 'پیام‌های سایت',
    permissions: [
      { key: 'site_messages.view', title: 'مشاهده پیام‌های سایت', description: 'دیدن پیام‌هایی که بازدیدکنندگان با فرم‌های سایت فرستاده‌اند، با نام، شماره و متنی که نوشته‌اند' },
      { key: 'site_messages.manage', title: 'رسیدگی به پیام‌های سایت', description: 'نشانه‌گذاری پیام به «دیده‌شده» و «پاسخ داده شد» و حذف پیام', requires: ['site_messages.view'] },
    ]
  },
  {
    // v12 phase 12e (V12_SITE_NEXT_START_PLAN.md §9.6): apart from site_content.*, as for the messages: each review is tied
    // to a buyer account, and the page shows the account's name and the order it stands on
    category: 'نظرهای خریداران سایت',
    permissions: [
      { key: 'site_reviews.view', title: 'مشاهده نظرهای خریداران سایت', description: 'دیدن نظر و امتیازی که خریداران برای کالاهای رسیده نوشته‌اند، با نام حساب و شمارهٔ سفارش' },
      { key: 'site_reviews.manage', title: 'رسیدگی به نظرهای خریداران سایت', description: 'پذیرفتن یا رد نظر، نوشتن «پاسخ پاپیتال» و روشن یا خاموش کردن نظر خریداران روی سایت', requires: ['site_reviews.view'] },
    ]
  },
  {
    category: 'گزارش‌ها و سجل رویدادها',
    permissions: [
      { key: 'reports.view', title: 'مشاهده گزارش‌ها و آمار', description: 'دسترسی به نمودارها، گزارش تراکنش‌ها و پیشخوان' },
      { key: 'audit_logs.view', title: 'مشاهده دفترچه سوابق تغییرات', description: 'مشاهده رویدادهای ثبت، ویرایش، حذف و فعالیت‌های همه کاربران سامانه' },
      { key: 'reports.sales', title: 'مشاهده گزارش فروش', description: 'گزارش فروش به تفکیک کالا، مشتری، دسته، دوره، پروژه، کانال فروش و فروشنده در «گزارش‌های مدیریتی»؛ بها و سود ناخالص فقط برای دارنده مجوز دیدن بهای کالا' },
      { key: 'reports.purchases', title: 'مشاهده گزارش خرید', description: 'گزارش خرید به تفکیک تأمین‌کننده، کالا، دسته و دوره در «گزارش‌های مدیریتی»، با بهای خرید هر کالا' },
      { key: 'reports.inventory_value', title: 'مشاهده ارزش انبار', description: 'موجودی، بهای تمام‌شده و ارزش هر کالا در هر روز و انبار، و کالاهای بی خروج، در «گزارش‌های مدیریتی»' },
      { key: 'reports.project_profit', title: 'مشاهده سود پروژه', description: 'هزینهٔ مواد، هزینه‌های ثبت‌شده، جمع کارمزد، فروش و سود هر پروژه، در صفحهٔ پروژه و در «گزارش‌های مدیریتی»' },
      { key: 'reports.budget', title: 'مشاهده بودجه و مرکز هزینه', description: 'فروش و هر نوع هزینه در هر ماه (حقوق هم) در برابر بودجه، و هزینهٔ هر مرکز هزینه، در «گزارش‌های مدیریتی»' },
      { key: 'reports.budget_write', title: 'نوشتن بودجه', description: 'نوشتن و عوض کردن بودجهٔ ماه‌های هر سال؛ بودجه جلوی هیچ پرداختی را نمی‌گیرد', requires: ['reports.budget'] },
    ]
  },
  {
    category: 'مدیریت سیستم و دسترسی‌ها',
    permissions: [
      { key: 'users.manage', title: 'مدیریت کاربران', description: 'تعریف کاربران جدید و تغییر رمز عبور' },
      { key: 'roles.manage', title: 'مدیریت نقش‌ها و ماتریس دسترسی', description: 'تعریف نقش‌های جدید و تنظیم مجوزهای تفکیکی' },
      { key: 'settings.manage', title: 'مدیریت تنظیمات عمومی', description: 'تنظیمات شرکت، لوگو و عیب‌یابی سلامت سرور' },
    ]
  }
];

export const PERMISSION_KEYS: readonly string[] = PERMISSION_CATALOG.flatMap(g => g.permissions.map(p => p.key));

const KEY_SET = new Set(PERMISSION_KEYS);
const DEFINITIONS = new Map(PERMISSION_CATALOG.flatMap(g => g.permissions.map(p => [p.key, p] as const)));

export function isCatalogPermission(key: string): boolean {
  return KEY_SET.has(key);
}

export function permissionDefinition(key: string): PermissionDefinition | undefined {
  return DEFINITIONS.get(key);
}

/** همه نیازهای یک کلید، مستقیم و غیرمستقیم، به ترتیب کاتالوگ (خود کلید نه) */
export function requiredPermissionsOf(key: string): string[] {
  const found = new Set<string>();
  const visit = (k: string) => {
    for (const r of DEFINITIONS.get(k)?.requires ?? []) {
      if (!found.has(r)) {
        found.add(r);
        visit(r);
      }
    }
  };
  visit(key);
  found.delete(key);
  return PERMISSION_KEYS.filter(k => found.has(k));
}

/** همه کلیدهایی که مستقیم یا غیرمستقیم به این کلید نیاز دارند، به ترتیب کاتالوگ */
export function dependentPermissionsOf(key: string): string[] {
  return PERMISSION_KEYS.filter(k => k !== key && requiredPermissionsOf(k).includes(key));
}

/**
 * فهرست مجوز با همه نیازهایش: ترتیب ورودی می‌ماند، تکراری حذف و نیازهای نبوده به ترتیب کاتالوگ افزوده می‌شوند.
 * کلید بیرون از کاتالوگ (ردیف قدیمی، TD-304) دست نمی‌خورد.
 */
export function withRequiredPermissions(keys: readonly string[]): string[] {
  const out = [...new Set(keys)];
  const have = new Set(out);
  const needed = new Set(out.flatMap(requiredPermissionsOf));
  for (const k of PERMISSION_KEYS) {
    if (needed.has(k) && !have.has(k)) out.push(k);
  }
  return out;
}

/** نیازهایی که در فهرست نیستند و ذخیره نقش می‌افزاید */
export function missingRequiredPermissions(keys: readonly string[]): string[] {
  const have = new Set(keys);
  return withRequiredPermissions(keys).filter(k => !have.has(k));
}

/** برداشتن یک مجوز همراه همه مجوزهای وابسته به آن */
export function withoutPermission(keys: readonly string[], key: string): string[] {
  const drop = new Set([key, ...dependentPermissionsOf(key)]);
  return [...new Set(keys)].filter(k => !drop.has(k));
}
