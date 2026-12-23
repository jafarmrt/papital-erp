import { toEnglishDigits, jalaliToIsoDate } from '../../../utils';

/**
 * TD-151 (V6 Sub-phase 4.2):
 * نرمال‌سازی انواع تاریخ ورودی (شمسی، میلادی، ISO با ساعت، یا پیوسته ۸ رقمی) به تاریخ استاندارد میلادی ISO (YYYY-MM-DD).
 * این تابع مانع از خطای تفاضل روز نجومی میان تاریخ‌های شمسی اکسل بانک (مثلاً 1405/06/15) و تاریخ‌های میلادی دیتابیس (2026-09-06) می‌شود.
 */
export function normalizeDateToIso(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  let clean = toEnglishDigits(String(dateStr)).trim();
  if (!clean) return null;

  // حذف بخش زمان در صورت وجود (مثلاً "1405/06/15 14:30:00" یا "2026-09-06T12:00:00.000Z")
  clean = clean.split(/[ T]/)[0].trim();

  // اگر فرمت پیوسته عددی ۸ رقمی باشد مانند 14050615 یا 20260906
  if (/^\d{8}$/.test(clean)) {
    const y = parseInt(clean.slice(0, 4), 10);
    if (y >= 1300 && y <= 1500) {
      return jalaliToIsoDate(`${clean.slice(0, 4)}/${clean.slice(4, 6)}/${clean.slice(6, 8)}`);
    } else if (y >= 1900 && y <= 2100) {
      return `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
    }
  }

  // اگر تاریخ میلادی استاندارد با خط‌تیره یا اسلش است (مثلاً 2026-09-06 یا 2026/09/06)
  const gMatch = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (gMatch) {
    const y = parseInt(gMatch[1], 10);
    const m = gMatch[2].padStart(2, '0');
    const d = gMatch[3].padStart(2, '0');
    if (y >= 1900 && y <= 2100) {
      return `${y}-${m}-${d}`;
    }
  }

  // اگر تاریخ جلالی باشد (مثلاً 1405/06/15 یا 1405-06-15 یا 1405/6/5)
  const iso = jalaliToIsoDate(clean);
  if (iso) return iso;

  return null;
}
