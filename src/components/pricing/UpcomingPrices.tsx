import { CalendarClock } from 'lucide-react';
import { formatPersianDate, formatPersianPrice, getStrategyCanonicalKey } from '../../utils';
import type { PricingPagePrice } from '../../lib/items/pricingPage';

/** v12 (request 25): the prices of a list that start on a coming day, beside today's price */
export function UpcomingPrices({ prices, title, className = '' }: { prices: PricingPagePrice[] | undefined; title: string; className?: string }) {
  const key = getStrategyCanonicalKey(title);
  const rows = (prices ?? []).filter(p => getStrategyCanonicalKey(p.title) === key);
  if (rows.length === 0) return null;
  return (
    <ul aria-label={`قیمت‌های آیندهٔ «${title}»`} className={`text-[11px] text-indigo-700 space-y-0.5 ${className}`}>
      {rows.map(p => (
        <li key={p.id} className="flex items-center gap-1">
          <CalendarClock size={12} className="shrink-0" aria-hidden="true" />
          <span>از {formatPersianDate(p.effectiveFrom)}: <strong>{p.isRemoval === 1 ? 'بی قیمت' : formatPersianPrice(p.price, p.currency || 'IRR')}</strong></span>
        </li>
      ))}
    </ul>
  );
}
