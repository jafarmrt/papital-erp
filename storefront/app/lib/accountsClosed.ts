/**
 * v12 (owner's report of 10 Azar 1405): the ERP opens buyer accounts only while the site takes orders («ثبت سفارش»);
 * while it does not, the account pages say so with this sentence instead of the ERP's bare «پیدا نشد».
 */
export const ACCOUNTS_CLOSED = 'ساختن حساب و ورود به حساب فعلاً بسته است، چون فروشگاه فعلاً سفارش آنلاین نمی‌گیرد. برای خرید یا هر پرسشی با ما تماس بگیرید.';

/** The account routes whose only 404 is the ERP's «accounts closed» (a page read with settings up to a minute old) */
export const ACCOUNTS_OPEN_ONLY = new Set(['/auth/register', '/auth/login', '/auth/set-password', '/wholesale/apply']);
