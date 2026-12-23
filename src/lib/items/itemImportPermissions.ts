/**
 * v9.0.154 (TD-648، تصمیم ت۲ الف): مجوز هر بخش از ورود اکسل کالا، مشترک میان سرور و پیش‌نمایش مرورگر. پیش‌تر هر دارنده
 * «تعریف کالا» یا «ویرایش کالا» با یک ردیف اکسل قیمت فروش و موجودی انبار را هم عوض می‌کرد.
 * - کالای تازه: `products.create`؛ کالای تازه با موجودی اولیه `warehouse.in` هم می‌خواهد (v11 6.1j S8، مثل فرم کالا)
 * - مشخصات کالای موجود: `products.edit`
 * - قیمت فروش: `products.edit_price`
 * - موجودی کالای موجود، چه بیشتر و چه کمتر: `audit.apply`، همان مجوز سند انبارگردانی (v12 full review, package 5: the same act
 *   on two paths asks one key; before, `warehouse.in` / `warehouse.out` were enough here)
 * بخشی که مجوزش نیست فقط وقتی چیزی را عوض کند خطای ردیف می‌گیرد و نادیده گرفته می‌شود؛ بقیه ردیف ثبت می‌شود.
 */
export interface ItemImportPermissions {
  createItems: boolean;
  editItems: boolean;
  editPrices: boolean;
  /** opening stock of a new item */
  stockIn: boolean;
  /** stock of an existing item, as a stock count */
  countStock: boolean;
}

/** کلید مجوز هر بخش، به ترتیب فیلدهای `ItemImportPermissions` */
export const ITEM_IMPORT_PERMISSION_KEYS: Readonly<Record<keyof ItemImportPermissions, string>> = {
  createItems: 'products.create',
  editItems: 'products.edit',
  editPrices: 'products.edit_price',
  stockIn: 'warehouse.in',
  countStock: 'audit.apply',
};

/** همه مجوزها؛ فقط برای فراخوانی داخلی سرور (آزمون‌ها و ابزارها)، هرگز از درخواست کاربر */
export const ALL_ITEM_IMPORT_PERMISSIONS: Readonly<ItemImportPermissions> = {
  createItems: true,
  editItems: true,
  editPrices: true,
  stockIn: true,
  countStock: true,
};

export const ITEM_IMPORT_DENIED_MESSAGES: Readonly<Record<Exclude<keyof ItemImportPermissions, 'stockIn'>, string>> = {
  createItems: 'برای تعریف کالای تازه از اکسل مجوز «تعریف کالای جدید» لازم است؛ این ردیف ثبت نشد.',
  editItems: 'برای تغییر مشخصات کالای موجود مجوز «ویرایش اطلاعات کالا» لازم است؛ مشخصات این کالا تغییر نکرد.',
  editPrices: 'برای تغییر قیمت مجوز «ویرایش قیمت‌ها» لازم است؛ قیمت‌های این ردیف ثبت نشد.',
  countStock: 'برای تغییر موجودی کالای موجود مجوز «اعمال و تسویه مغایرت» (انبارگردانی) لازم است؛ موجودی این ردیف تغییر نکرد.',
};

/** v11 6.1j (S8): a new item with opening stock needs `warehouse.in` as well, as in the item form; the row is not created */
export const ITEM_IMPORT_OPENING_DENIED_MESSAGE = 'برای تعریف کالای تازه با موجودی اولیه مجوز «ثبت ورود کالا (رسید)» لازم است؛ این ردیف ثبت نشد. موجودی را خالی بگذارید یا از دارنده این مجوز بخواهید.';

/** مجوزهای کاربر از فهرست کلیدهای نقش (مرورگر)؛ مدیر سیستم همه را دارد */
export function itemImportPermissionsFromKeys(isAdmin: boolean, keys: readonly string[]): ItemImportPermissions {
  const has = (k: keyof ItemImportPermissions) => isAdmin || keys.includes(ITEM_IMPORT_PERMISSION_KEYS[k]);
  return {
    createItems: has('createItems'),
    editItems: has('editItems'),
    editPrices: has('editPrices'),
    stockIn: has('stockIn'),
    countStock: has('countStock'),
  };
}

/**
 * یادآوری پیش‌نمایش: بخش‌هایی از ورود که کاربر مجوزشان را ندارد. سرور همین را خودش می‌سنجد؛ این فقط برای آگاه‌کردن
 * کاربر پیش از ثبت است.
 */
export function itemImportPermissionNotices(perms: ItemImportPermissions): string[] {
  const notices: string[] = [];
  if (!perms.createItems) notices.push('مجوز «تعریف کالای جدید» را ندارید: ردیف کالاهای تازه ثبت نمی‌شود.');
  if (!perms.editItems) notices.push('مجوز «ویرایش اطلاعات کالا» را ندارید: مشخصات کالاهای موجود تغییر نمی‌کند.');
  if (!perms.editPrices) notices.push('مجوز «ویرایش قیمت‌ها» را ندارید: ستون‌های قیمت ثبت نمی‌شوند.');
  if (!perms.stockIn) notices.push('مجوز «ثبت ورود کالا (رسید)» را ندارید: کالای تازه با موجودی اولیه تعریف نمی‌شود.');
  if (!perms.countStock) notices.push('مجوز «اعمال و تسویه مغایرت» را ندارید: موجودی کالاهای موجود از فایل عوض نمی‌شود.');
  return notices;
}
