import { wasPriceOf } from '../lib/compareAt';
import { faDigits, formatPrice } from '../lib/format';

type Priced = { retailPrice: string; compareAtPrice?: unknown; discountPercent?: unknown };

/**
 * v12 phase 10h: the «٪ تخفیف» label of an item that has a «قیمت پیش از تخفیف» above its price; nothing otherwise.
 * The percent is the ERP's own (whole, rounded down, at least 1).
 */
export function DiscountBadge({ item, className = '' }: { item: Priced; className?: string }) {
  const was = wasPriceOf(item);
  if (!was) return null;
  return (
    <span data-discount className={`inline-flex items-center rounded-control bg-brand px-2.5 py-0.5 text-sm font-bold leading-6 text-brand-foreground ${className}`}>
      {`${faDigits(was.discountPercent)}٪ تخفیف`}
    </span>
  );
}

/** The price before, struck through, beside the price; a screen reader hears what it is */
export function WasPrice({ item, className = '' }: { item: Priced; className?: string }) {
  const was = wasPriceOf(item);
  if (!was) return null;
  return (
    <span data-was-price className={`text-muted-foreground ${className}`}>
      <span className="sr-only">قیمت پیش از تخفیف: </span>
      <del>{formatPrice(was.compareAtPrice)}</del>
    </span>
  );
}
