import { Star } from 'lucide-react';
import type { StorefrontRating } from '@erp/storefront/storefrontReviewContracts';
import { faNumber } from '../lib/format';
import { faRating } from '../lib/reviews';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): the stars of «نظر خریداران». `Stars` shows a whole number
 * of them (a review's, or an average rounded), read aloud as its number, or as `label` (an average as it is written);
 * `CardRating` is the small star and count of a card, only when the product has an accepted review, read aloud whole.
 */
export function Stars({ value, size = 'size-4', label }: { value: number; size?: string; label?: string }) {
  const whole = Math.max(0, Math.min(5, Math.round(value)));
  return (
    <span role="img" aria-label={label ?? `${faNumber(whole)} ستاره از ۵`} className="inline-flex items-center gap-0.5" data-stars={whole}>
      {[1, 2, 3, 4, 5].map(n => (
        <Star key={n} className={`${size} ${n <= whole ? 'fill-current text-brand' : 'text-border'}`} strokeWidth={1.75} aria-hidden />
      ))}
    </span>
  );
}

export function CardRating({ rating }: { rating: StorefrontRating | undefined }) {
  if (!rating || !(rating.count > 0) || !(rating.average >= 1 && rating.average <= 5)) return null;
  return (
    <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground" data-card-rating>
      <span className="sr-only">{`امتیاز ${faRating(rating.average)} از ۵ از ${faNumber(rating.count)} نظر`}</span>
      <Star className="size-4 fill-current text-brand" strokeWidth={1.75} aria-hidden />
      <span aria-hidden className="font-medium text-foreground">{faRating(rating.average)}</span>
      <span aria-hidden>{`(${faNumber(rating.count)})`}</span>
    </p>
  );
}
