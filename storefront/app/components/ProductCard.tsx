import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { StorefrontImage, StorefrontProductCard } from '@erp/storefront/storefrontContracts';
import { mediaPath, productPath } from '../lib/brand';
import { formatPrice } from '../lib/format';
import { StockBadge } from './StockBadge';
import { DiscountBadge, WasPrice } from './WasPrice';
import type { GroupPriced } from '../lib/groupPrices';
import { WishlistHeart } from './WishlistHeart';
import { CardRating } from './ReviewStars';

export function ProductImage({ image, sizes, eager = false, className = '' }: { image: StorefrontImage | null; sizes: string; eager?: boolean; className?: string }) {
  if (!image) return <div className={`aspect-[4/5] bg-card ${className}`} aria-hidden />;
  const lightWidth = image.width ?? 1600;
  return (
    <img
      src={mediaPath(image.sha256, true)}
      srcSet={`${mediaPath(image.sha256, true)} 400w, ${mediaPath(image.sha256)} ${lightWidth}w`}
      sizes={sizes}
      alt={image.alt}
      width={image.width ?? 1280}
      height={image.height ?? 1600}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : undefined}
      decoding="async"
      data-product-photo
      className={`aspect-[4/5] w-full bg-card object-contain ${className}`}
    />
  );
}

const CARD_SIZES = '(min-width: 1280px) 300px, (min-width: 1024px) 24vw, (min-width: 640px) 32vw, 48vw';

/**
 * Site design piece 7 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §4.7): the product's second photo laid over the cover,
 * seen only while a pointer is on the card (Tailwind's `group-hover:` is for a device that hovers). On a device that does
 * not hover (a phone) it is not laid out at all, so the browser never fetches it there; on one that hovers it is fetched
 * lazily, as the card nears the screen. It says nothing to a screen reader (the cover already names the product).
 */
function HoverImage({ image }: { image: StorefrontImage }) {
  return (
    <img
      src={mediaPath(image.sha256, true)}
      srcSet={`${mediaPath(image.sha256, true)} 400w, ${mediaPath(image.sha256)} ${image.width ?? 1600}w`}
      sizes={CARD_SIZES}
      alt=""
      loading="lazy"
      decoding="async"
      data-card-hover
      data-product-photo
      className="absolute inset-0 hidden h-full w-full bg-card object-contain opacity-0 [@media(hover:hover)]:block transition-opacity duration-300 ease-motion group-hover:opacity-100"
    />
  );
}

/**
 * One product in a grid: the photo, the name and the price in plain sight (Instagram finding: show the price); v12 phase
 * 10h: with the «قیمت پیش از تخفیف» struck through and its «٪» when the item has one; 11d: for a group's buyer, the
 * group's price with whose it is, or «در خرید عمدهٔ شما نیست» for a product the group does not buy (`groupPrices.ts`)
 */
export function ProductCard({ product, eager = false, badge = '' }: { product: StorefrontProductCard & GroupPriced; eager?: boolean; badge?: string }) {
  // only with a cover under it, and never the cover again (an ERP before the piece sends none)
  const hover = product.cover && product.hover && product.hover.sha256 !== product.cover.sha256 ? product.hover : null;
  return (
    <article className="group relative flex flex-col">
      <div className="relative overflow-hidden rounded-surface border border-border bg-card">
        <ProductImage
          image={product.cover}
          eager={eager}
          sizes={CARD_SIZES}
          // site design piece 7: a card with a second photo shows it under a pointer instead of zooming the first; the
          // cover fades out under it, since both photos are multiplied onto the card (app.css) and would mix otherwise
          className={hover ? 'transition-opacity duration-300 ease-motion [@media(hover:hover)]:group-hover:opacity-0' : 'transition-transform duration-500 ease-motion group-hover:scale-[1.03]'}
        />
        {hover ? <HoverImage image={hover} /> : null}
        {product.stock.status !== 'in_stock' ? (
          <StockBadge stock={product.stock} className="absolute start-2 top-2" />
        ) : null}
        {/* site design piece 16: the row's own label («پرفروش») stands above the sale's in the same corner, so on a phone's
            narrow card neither covers the other; a long one wraps at its spaces */}
        {badge ? (
          <div className="absolute inset-x-2 bottom-2 flex flex-col items-start gap-1">
            <span data-row-badge className="max-w-full rounded-control bg-primary px-2.5 py-0.5 text-sm font-bold leading-6 break-words text-primary-foreground">{badge}</span>
            <DiscountBadge item={product} />
          </div>
        ) : <DiscountBadge item={product} className="absolute bottom-2 start-2" />}
      </div>
      {/* v12 phase 12c: the heart of «علاقه‌مندی‌ها», above the card's link (only while the shop has it on) */}
      <WishlistHeart slug={product.slug} name={product.name} />
      <h3 className="mt-3 line-clamp-2 text-sm font-medium leading-6 sm:text-base">
        <Link to={productPath(product.slug)} className="after:absolute after:inset-0" prefetch="intent">{product.name}</Link>
      </h3>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className="font-bold text-foreground sm:text-lg">{formatPrice(product.retailPrice)}</span>
        <WasPrice item={product} className="text-sm" />
      </p>
      {product.groupLabel ? <p data-group-price className="text-sm text-muted-foreground">{product.groupLabel}</p> : null}
      {product.notForGroup ? <p data-not-for-group className="text-sm text-muted-foreground">در خرید عمدهٔ شما نیست</p> : null}
      {/* v12 phase 12e: the small stars and count, once the product has an accepted review (only while the shop shows them) */}
      <CardRating rating={product.rating} />
    </article>
  );
}

/** `insert` (site design piece 15, «عکس میان محصولات»): one wide cell, two cards wide, after the first `after` cards, only when more follow */
export function ProductGrid({ products, eagerCount = 0, insert, badge = '' }: {
  products: Array<StorefrontProductCard & GroupPriced>; eagerCount?: number; insert?: { after: number; node: ReactNode };
  /** site design piece 16: a label on every card of the grid (a row of the page builder's own) */
  badge?: string;
}) {
  const at = insert && products.length > insert.after ? insert.after : -1;
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4">
      {products.map((p, i) => (
        <Fragment key={p.slug}>
          {i === at ? <li className="col-span-2">{insert?.node}</li> : null}
          <li><ProductCard product={p} eager={i < eagerCount} badge={badge} /></li>
        </Fragment>
      ))}
    </ul>
  );
}
