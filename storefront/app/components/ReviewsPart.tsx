import { Link } from 'react-router';
import type { SitePageSection } from '../lib/pages';
import { productPath } from '../lib/brand';
import { faDay } from '../lib/format';
import { Stars } from './ReviewStars';
import { Title } from './PagePieces';

/**
 * Site design piece 18 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.14): «نظر خریداران», the newest accepted reviews
 * the shop's switch lets the site show, each a card on white (as the product cards are, on any ground): its stars, its
 * text (a long one cut after six lines on the screen, read whole by a screen reader), the buyer's first name with
 * «خریدار» and the day, and a link to the product's own reviews. Nothing here is written by the site.
 */
type Part = Extract<SitePageSection, { kind: 'reviews' }>;

export function ReviewsPart({ section, lead, deep }: { section: Part; lead: boolean; deep: boolean }) {
  return (
    <div className="space-y-6">
      <Title lead={lead}>{section.title}</Title>
      <ul data-tone="light" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-page-reviews>
        {section.reviews.map((review, i) => (
          <li key={`${review.product.slug}-${review.day}-${i}`} className={`flex flex-col rounded-surface border bg-card p-5 text-foreground ${deep ? 'border-transparent' : 'border-border'}`}>
            <figure className="flex flex-1 flex-col gap-3">
              <Stars value={review.stars} />
              <blockquote className="flex-1"><p className="line-clamp-6 whitespace-pre-line break-words leading-7">{review.text}</p></blockquote>
              <figcaption className="space-y-1 text-sm">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-base font-bold">{review.name}</span>
                  <span className="rounded-control bg-muted px-2 py-0.5 font-medium">خریدار</span>
                  {review.day ? <span className="text-muted-foreground">{faDay(review.day)}</span> : null}
                </p>
                <Link to={`${productPath(review.product.slug)}#reviews`} className="inline-flex min-h-11 items-center font-medium text-brand underline-offset-4 hover:underline">
                  {`دربارهٔ ${review.product.name}`}
                </Link>
              </figcaption>
            </figure>
          </li>
        ))}
      </ul>
    </div>
  );
}
