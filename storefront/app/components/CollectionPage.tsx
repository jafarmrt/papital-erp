import { Link } from 'react-router';
import { collectionPath, mediaPath } from '../lib/brand';
import type { SiteCollectionPage } from '../lib/collections';
import type { SitePageImage } from '../lib/pages';
import { ImageTile } from './ImageTile';
import { NewsCover } from './NewsCover';

/**
 * Site design piece 15 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.11): the parts of a collection's own page (its first
 * page, with no filter or search), each written in «کالکشن‌های سایت» of the ERP. The large head: the collection's image the
 * width of the page (on a computer from 320 to 480 pixels high as the screen widens, about 21 by 9; 16 by 9 on a tablet;
 * 4 by 5 on a phone, or the phone's own crop) with a card over its lower corner that holds the page's title, the first
 * paragraph and «آشنایی بیشتر». On a computer the image and the card share one cell, so a long first paragraph makes the
 * image taller instead of running out of it; below a computer the card is under the image. Other paragraphs follow.
 */
const srcSetOf = (image: SitePageImage) => (image.thumb ? `${mediaPath(image.sha256, true)} 400w, ${mediaPath(image.sha256)} ${image.width ?? 1600}w` : mediaPath(image.sha256));
/** the width under which a phone's own crop is drawn: below Tailwind's `sm` (40rem), in rem as it is, whatever the visitor's font size */
const PHONE_MEDIA = '(max-width: 39.99rem)';

export function CollectionHead({ page, title }: { page: SiteCollectionPage; title: string }) {
  const text = page.text;
  const image = text?.image;
  if (!text || !image) return null;
  const [first, ...rest] = text.paragraphs;
  const more = text.moreHref ? (
    <Link to={text.moreHref} className="inline-flex min-h-11 items-center font-medium text-brand underline-offset-4 hover:underline">آشنایی بیشتر</Link>
  ) : null;
  return (
    <header className="mt-3" data-collection-head="large">
      <div className="lg:grid lg:grid-cols-1">
        <picture className="relative block overflow-hidden rounded-surface bg-muted lg:col-start-1 lg:row-start-1 lg:min-h-[clamp(20rem,38vw,30rem)] lg:self-stretch">
          {/* a phone's own upright crop, when the shop gave one */}
          {page.mobileImage ? <source media={PHONE_MEDIA} srcSet={srcSetOf(page.mobileImage)} sizes="100vw" width={page.mobileImage.width ?? 1080} height={page.mobileImage.height ?? 1350} /> : null}
          <img
            src={mediaPath(image.sha256)} srcSet={image.thumb ? srcSetOf(image) : undefined} sizes={image.thumb ? '(min-width: 1280px) 1216px, 100vw' : undefined}
            alt={image.alt} width={image.width ?? 2000} height={image.height ?? 860} loading="eager" fetchPriority="high" decoding="async"
            className="block aspect-[4/5] w-full object-cover sm:aspect-[16/9] lg:absolute lg:inset-0 lg:aspect-auto lg:h-full"
          />
        </picture>
        <div className="relative mt-4 space-y-3 rounded-surface border border-border bg-card p-5 text-foreground lg:col-start-1 lg:row-start-1 lg:m-6 lg:w-[min(28rem,calc(100%-3rem))] lg:self-end lg:justify-self-start lg:p-6 lg:shadow-md">
          <h1 className="text-3xl font-extrabold text-balance break-words lg:text-4xl">{title}</h1>
          {first ? <p className="text-lg leading-9 whitespace-pre-line break-words text-muted-foreground">{first}</p> : null}
          {more ? <p>{more}</p> : null}
        </div>
      </div>
      {rest.length ? (
        <div className="mt-6 max-w-3xl space-y-4 text-lg leading-9 text-muted-foreground">
          {rest.map((paragraph, index) => <p key={index} className="whitespace-pre-line break-words">{paragraph}</p>)}
        </div>
      ) : null}
    </header>
  );
}

/** «عکس میان محصولات»: one wide image among the cards, as wide as two of them, with its short line; not a link */
export function CollectionGridImage({ image, caption }: { image: SitePageImage; caption: string }) {
  return (
    // on a phone the image keeps its own 16 by 9 over its line; beside the cards it fills the height of their row (it never
    // sets that height itself) and its line sits at its foot
    <figure className="relative flex flex-col overflow-hidden rounded-surface bg-brand-soft sm:h-full sm:min-h-60" data-collection-grid-image>
      <NewsCover image={image} sizes="(min-width: 1024px) 50vw, 100vw" className="aspect-[16/9] w-full object-cover sm:absolute sm:inset-0 sm:aspect-auto sm:h-full" />
      {caption ? <figcaption className="relative mt-auto bg-primary px-4 py-3 font-medium break-words text-primary-foreground">{caption}</figcaption> : null}
    </figure>
  );
}

/** «کالکشن‌های دیگر»: up to four other collections on the site with an image, each a tile to its page */
export function OtherCollections({ others }: { others: SiteCollectionPage['others'] }) {
  if (others.length === 0) return null;
  return (
    <section aria-labelledby="other-collections" className="mt-14 lg:mt-20" data-other-collections>
      <h2 id="other-collections" className="text-2xl font-extrabold lg:text-3xl">کالکشن‌های دیگر</h2>
      <ul className="mt-6 grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
        {others.map(other => (
          <li key={other.name} className="min-w-0">
            <ImageTile href={collectionPath(other.name)} title={`کالکشن ${other.name}`}
              // the link already names the collection, so its image is not read out again
              picture={<NewsCover image={{ ...other.image, alt: '' }} sizes="(min-width: 1024px) 300px, 48vw" />} />
          </li>
        ))}
      </ul>
    </section>
  );
}
