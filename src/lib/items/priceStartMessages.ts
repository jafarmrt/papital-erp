import { formatPersianDate } from '../../utils/dateUtils.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';
import type { PriceHistoryStatus } from './priceTimeline.js';

/** v12 (request 25): the Persian words of a price's start day, on the price page and in its history */
export const PRICE_STATUS_LABELS: Record<PriceHistoryStatus, string> = {
  current: 'قیمت جاری',
  upcoming: 'از روز شروعش جاری می‌شود',
  past: 'قیمت دورهٔ گذشته',
  replaced: 'قیمت دیگری برای همان روز ثبت شد',
  corrected: 'تاریخ شروعش اصلاح شد',
  withdrawn: 'از تاریخچه برداشته شد',
  deleted: 'حذف‌شده',
};

/** What the chosen start day does, under the date field; '' for today */
export function priceStartHint(effectiveFrom: string, today: string): string {
  if (!effectiveFrom || effectiveFrom === today) return '';
  return effectiveFrom > today
    ? 'تا آن روز قیمت امروز می‌ماند و این قیمت در آن روز خودش جاری می‌شود؛ سایت هم تا آن روز قیمت امروز را نشان می‌دهد.'
    : 'این قیمت از آن روز تا شروع قیمت بعدی همان فهرست به حساب می‌آید. فهرستی که قیمت تازه‌تری دارد، قیمت امروزش عوض نمی‌شود.';
}

export interface PriceSaveCounts {
  /** prices sent */
  count: number;
  /** prices that differed from the price of their day */
  changed: number;
  /** price lists whose price of today is another one now */
  current: number;
}

export function pricesSavedMessage(saved: PriceSaveCounts, effectiveFrom: string, today: string): string {
  if (saved.changed === 0) return 'قیمت آن روز همین بود و چیزی عوض نشد.';
  const n = formatPersianNumber;
  const start = `${n(saved.changed)} تغییر قیمت با شروع از ${formatPersianDate(effectiveFrom)} ثبت شد`;
  if (effectiveFrom > today) return `${start} و در آن روز خودش جاری می‌شود.`;
  return saved.current > 0 ? `${start} و قیمت امروز ${n(saved.current)} فهرست عوض شد.` : `${start}؛ قیمت امروز عوض نشد.`;
}
