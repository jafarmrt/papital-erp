const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * v8.0.40 (TD-296): کلید تطبیق تلفن مشتری. ارقام فارسی و عربی لاتین می‌شوند، هر نویسه غیررقمی حذف می‌شود و از شماره‌های
 * ده‌رقمی یا بلندتر فقط ده رقم آخر می‌ماند؛ پس ۰۹۱۲…، ‎+۹۸۹۱۲…، ۰۰۹۸۹۱۲…، ۹۱۲… و «۰۹۱۲ ۷۴۱ ۲۰۳۲» یک کلید دارند. شماره
 * کوتاه‌تر از ده رقم با همه ارقامش تطبیق می‌شود. خالی یعنی تلفنی برای تطبیق نیست.
 *
 * Its own file, without the database library, so the browser reads the same key (party Excel preview).
 */
export function phoneMatchKey(phone: unknown): string {
  const digits = String(phone ?? '')
    .replace(/[۰-۹]/g, d => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}
