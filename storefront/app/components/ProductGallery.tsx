import { useEffect, useRef, useState } from 'react';
import type { StorefrontImage } from '@erp/storefront/storefrontContracts';
import { faNumber } from '../lib/format';
import { lessMotion } from '../lib/motion';
import { usePhotoRow } from '../lib/usePhotoRow';
import { ProductImage } from './ProductCard';
import { PhotoArrows } from './PhotoArrows';
import { ProductLightbox } from './ProductLightbox';

/** the address of one photo in the row, for a small photo's link before the script has loaded */
export const photoId = (index: number) => `photo-${index + 1}`;

/**
 * The product page's photos: one large photo at a time, and under it a row of small ones, so the gallery is the same
 * height whether the product has two photos or ten (before this every photo after the first was a large tile of its own,
 * half the column wide, and the page grew with each one).
 *
 * The large photos are a row the browser itself scrolls and snaps, one photo wide, so a phone swipes through them before
 * any script has loaded and no library is needed. A small photo is a link to its large one: without the script the
 * browser itself brings that photo into view, and with it only the row moves (never the page). The arrows and the
 * «۲ از ۵» mark are drawn only once the script that makes them work has loaded, and so is (design piece 3) the button over
 * each large photo that opens it on the whole screen. A product with one photo shows that photo alone, and one with none
 * the same empty white frame its card shows.
 */
export function ProductGallery({ images }: { images: readonly StorefrontImage[] }) {
  const row = usePhotoRow(images.length, images.map(image => image.sha256).join(' '));
  const { track, current, go } = row;
  const strip = useRef<HTMLUListElement>(null);
  // the controls are drawn once the script that makes them work has loaded
  const [ready, setReady] = useState(false);
  // design piece 3: the photo the full-screen view opened on, while it is open
  const [zoomAt, setZoomAt] = useState<number | null>(null);
  const zoomButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const many = images.length > 1;
  useEffect(() => { if (images.length) setReady(true); }, [images.length]);
  // on a phone the small photos are one row that scrolls: the current one is kept in view
  useEffect(() => {
    const list = strip.current;
    const item = list?.children[current] as HTMLElement | undefined;
    if (!list || !item || list.scrollWidth <= list.clientWidth) return;
    const offset = item.getBoundingClientRect().left - list.getBoundingClientRect().left - (list.clientWidth - item.clientWidth) / 2;
    list.scrollTo({ left: list.scrollLeft + offset, behavior: lessMotion() ? 'auto' : 'smooth' });
  }, [current]);
  // the full-screen view closed on the photo seen last: the gallery shows it, and the focus is back on its photo
  const zoomClosed = (index: number) => {
    setZoomAt(null);
    go(index, true);
    zoomButtons.current[index]?.focus({ preventScroll: true });
  };
  return (
    <section aria-label="تصویرهای محصول" className="min-w-0 lg:col-span-7" data-product-gallery>
      <div className="relative">
        <ul ref={track} className="scrollbar-none flex snap-x snap-mandatory gap-3 overflow-x-auto">
          {images.map((image, i) => (
            <li key={image.sha256} id={many ? photoId(i) : undefined} data-photo={i} className="relative w-full shrink-0 snap-center scroll-mt-28">
              {/* design piece 3: a press on the photo opens it on the whole screen, once the script has loaded; the photo itself
                  stays what the pointer is on, so a long press or a right click still offers to save or open it */}
              <div className={`overflow-hidden rounded-surface border border-border bg-card${ready ? ' cursor-zoom-in' : ''}`} onClick={ready ? () => setZoomAt(i) : undefined}>
                <ProductImage image={image} eager={i === 0} sizes="(min-width: 1024px) 680px, 100vw" />
              </div>
              {/* for the keyboard, a button over the photo that the pointer passes through (a photo, not a button, without the script) */}
              {ready ? (
                <button
                  type="button" ref={(button) => { zoomButtons.current[i] = button; }} aria-label="بزرگ‌نمایی تصویر" data-photo-zoom-open
                  // only the photo in view takes a Tab: the focus would otherwise scroll the row to a photo out of sight; the ring
                  // is drawn inside, as the row clips anything outside the photo
                  tabIndex={i === current ? 0 : -1} onClick={() => setZoomAt(i)}
                  className="pointer-events-none absolute inset-0 rounded-surface focus-visible:outline-offset-[-4px]"
                />
              ) : null}
            </li>
          ))}
          {/* a product with no photo yet shows the same empty white frame its card does */}
          {images.length ? null : (
            <li aria-hidden className="w-full shrink-0">
              <div className="overflow-hidden rounded-surface border border-border bg-card"><ProductImage image={null} sizes="" /></div>
            </li>
          )}
        </ul>
        {many && ready ? (
          <>
            <PhotoArrows row={row} count={images.length} />
            {/* which photo this is, for a phone: there the small photos may run past the screen's edge */}
            <p aria-hidden data-photo-count className="pointer-events-none absolute bottom-3 start-3 rounded-control bg-primary/80 px-2.5 py-1 text-sm font-medium text-primary-foreground lg:hidden">
              {`${faNumber(current + 1)} از ${faNumber(images.length)}`}
            </p>
          </>
        ) : null}
      </div>
      {many ? (
        // one row that scrolls on a phone, rows of eight on a wide screen; the room around is for the focus ring
        <ul ref={strip} aria-label="همهٔ تصویرها" className="scrollbar-none mt-2 flex gap-2 overflow-x-auto p-1 lg:grid lg:grid-cols-8 lg:gap-3 lg:overflow-visible">
          {images.map((image, i) => (
            <li key={image.sha256} className="w-14 shrink-0 lg:w-auto">
              <a
                href={`#${photoId(i)}`} aria-label={`تصویر ${faNumber(i + 1)} از ${faNumber(images.length)}`} aria-current={i === current ? 'true' : undefined}
                onClick={(event) => { event.preventDefault(); go(i); }}
                className={`block overflow-hidden rounded-control border bg-card ${i === current ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-brand'}`}
              >
                {/* the link names the photo; the small copy of it says nothing more */}
                <ProductImage image={{ ...image, alt: '' }} sizes="80px" />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {zoomAt === null ? null : <ProductLightbox images={images} start={zoomAt} onClosed={zoomClosed} />}
    </section>
  );
}
