import { useId } from 'react';
import { Link } from 'react-router';
import { productPath } from '../lib/brand';
import { faNumber, formatPrice } from '../lib/format';
import type { GroupPriced } from '../lib/groupPrices';
import { isBlank, type SitePageSection } from '../lib/pages';
import { ProductImage } from './ProductCard';
import { StockBadge } from './StockBadge';
import { PageButton, PageImg, Title } from './PagePieces';
import { WasPrice } from './WasPrice';

/**
 * Site design piece 13 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.9): «خرید از روی عکس». The photo is drawn
 * uncut, so each numbered spot stays where the owner put it (a whole percent from the photo's left and top edges); a
 * spot is a link to the card of its product in the list beside the photo, so it works without a script. On a phone the
 * list is under the photo; on a computer the photo takes the side the owner chose. The small cards are white on any
 * ground, as every product card is.
 */
type Part = Extract<SitePageSection, { kind: 'shopPhoto' }>;
type Spot = Part['spots'][number] & { product: Part['spots'][number]['product'] & GroupPriced };
/** a spot's centre, kept half a spot inside the photo, so a spot on its very edge never sticks out past the page (a phone's gutter) */
const inside = (value: number) => `clamp(1.125rem, ${value}%, calc(100% - 1.125rem))`;

export function ShopPhotoPart({ section, lead, deep }: { section: Part; lead: boolean; deep: boolean }) {
  // an anchor of its own for each part, so two such parts on a page never share one
  const base = `shop-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const spots = section.spots as Spot[];
  return (
    <div className="space-y-6">
      {!isBlank(section.title) || !isBlank(section.text) ? (
        <div className="max-w-3xl space-y-3">
          <Title lead={lead}>{section.title}</Title>
          {!isBlank(section.text) ? <p className="text-lg leading-9 break-words opacity-90">{section.text}</p> : null}
        </div>
      ) : null}
      <div className={`grid items-start gap-6 lg:gap-10 ${section.imageSide === 'left' ? 'lg:grid-cols-[2fr_3fr]' : 'lg:grid-cols-[3fr_2fr]'}`}>
        <div className={`relative min-w-0 ${section.imageSide === 'left' ? 'lg:order-last' : ''}`}>
          <PageImg image={section.image} eager={lead} sizes="(min-width: 1024px) 720px, 100vw" className="block w-full rounded-surface" />
          {spots.map((spot, i) => (
            <a key={spot.product.slug} href={`#${base}-${i + 1}`} style={{ left: inside(spot.x), top: inside(spot.y) }} aria-label={`قطعهٔ ${faNumber(i + 1)}: ${spot.product.name}`}
              className="absolute flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-control border border-primary bg-card font-bold text-primary shadow-sm transition-colors duration-(--motion) hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              {faNumber(i + 1)}
            </a>
          ))}
        </div>
        {/* the cards are white on any ground, so their focus ring is the light one (as a products row's) */}
        <ol data-tone="light" className="min-w-0 space-y-3">
          {spots.map((spot, i) => (
            <li key={spot.product.slug} id={`${base}-${i + 1}`} className="relative flex scroll-mt-24 items-center gap-3 rounded-surface border border-border bg-card p-3 text-foreground target:ring-2 target:ring-brand">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-primary font-bold text-primary" aria-hidden>{faNumber(i + 1)}</span>
              <ProductImage image={spot.product.cover} sizes="80px" className="w-20! shrink-0 rounded-control" />
              <div className="min-w-0 space-y-1">
                <h3 className="line-clamp-2 font-medium leading-7">
                  <Link to={productPath(spot.product.slug)} className="after:absolute after:inset-0" prefetch="intent">{spot.product.name}</Link>
                </h3>
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-bold">{formatPrice(spot.product.retailPrice)}</span>
                  <WasPrice item={spot.product} className="text-sm" />
                </p>
                {spot.product.stock.status !== 'in_stock' ? <StockBadge stock={spot.product.stock} /> : null}
                {spot.product.groupLabel ? <p data-group-price className="text-sm text-muted-foreground">{spot.product.groupLabel}</p> : null}
                {spot.product.notForGroup ? <p data-not-for-group className="text-sm text-muted-foreground">در خرید عمدهٔ شما نیست</p> : null}
              </div>
            </li>
          ))}
        </ol>
      </div>
      <PageButton label={section.buttonLabel} href={section.buttonHref} deep={deep} />
    </div>
  );
}
