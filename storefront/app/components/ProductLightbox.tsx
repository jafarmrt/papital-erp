import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { StorefrontImage } from '@erp/storefront/storefrontContracts';
import { mediaPath } from '../lib/brand';
import { faNumber } from '../lib/format';
import { usePhotoRow } from '../lib/usePhotoRow';
import { PhotoArrows } from './PhotoArrows';

/**
 * Site design piece 3 (plan §4.3): the product's photos on the whole screen, opened from the gallery's large photo. A
 * native modal `<dialog>` (as `NoticePopup`): the keyboard stays inside it and Esc closes it. The same row one photo wide
 * that the browser scrolls and snaps, each photo whole (`object-contain`) in its full light copy, not the small one; it
 * opens on the photo the gallery showed and tells the gallery, on closing, the photo seen last. It closes by its button,
 * by Esc and by a press on the ground around a photo; the page behind does not scroll while it is open. The arrow keys
 * move between the photos; zooming in with two fingers is the browser's own. It exists only once the script has loaded.
 */
const widthOf = (image: StorefrontImage) => image.width ?? 1280;
const heightOf = (image: StorefrontImage) => image.height ?? 1600;

/** the ground around a photo, where a press closes the view */
const onGround = (target: EventTarget) => target instanceof HTMLElement && target.hasAttribute('data-zoom-ground');

export function ProductLightbox({ images, start, onClosed }: { images: readonly StorefrontImage[]; start: number; onClosed: (index: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const row = usePhotoRow(images.length, images.map(image => image.sha256).join(' '));
  const { go, current } = row;
  const seen = useRef(start);
  seen.current = current;
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;
  useEffect(() => {
    const element = dialog.current;
    if (!element) return undefined;
    if (!element.open) element.showModal();
    element.querySelector<HTMLElement>('[data-close]')?.focus();
    // the page behind stays where it is
    const page = document.documentElement;
    const overflow = page.style.overflow;
    page.style.overflow = 'hidden';
    const closed = () => { if (!element.open) closedRef.current(seen.current); };
    element.addEventListener('close', closed);
    return () => {
      element.removeEventListener('close', closed);
      if (element.open) element.close();
      page.style.overflow = overflow;
    };
  }, []);
  // it opens on the photo the gallery showed, at once; until then the row's photo is not the one in view
  const moved = useRef(false);
  useEffect(() => { moved.current = true; go(start, true); }, [go, start]);
  // the photos next to the one in view load ahead, as a browser may not look ahead along a row that scrolls sideways
  const near = (i: number) => Math.abs(i - start) <= 1 || (moved.current && Math.abs(i - current) <= 1);
  const pressedGround = useRef(false);
  const many = images.length > 1;
  // a light button on the deep window: lapis icons on tile-white (the window's own text is milk-white)
  const control = 'bg-card/90 text-primary shadow hover:bg-card';
  return (
    <dialog
      ref={dialog} aria-label="تصویرهای محصول در اندازهٔ بزرگ" data-tone="deep" data-photo-zoom
      // a press on the ground around a photo closes, never one on the photo itself, nor one that began on it and was
      // dragged off it (nor the reverse)
      onPointerDown={(event) => { pressedGround.current = onGround(event.target); }}
      onClick={(event) => {
        const closes = pressedGround.current && onGround(event.target);
        pressedGround.current = false;
        if (closes) dialog.current?.close();
      }}
      onKeyDown={(event) => {
        // the keyboard goes round the window's own controls, never out of it to the page or the browser
        if (event.key === 'Tab') {
          // only the buttons drawn at this width (the arrows are not on a phone)
          const all = [...event.currentTarget.querySelectorAll<HTMLElement>('button')].filter(button => button.getClientRects().length > 0);
          const [first, last] = [all[0], all[all.length - 1]];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          return;
        }
        // right to left: the arrow pointing left goes on to the next photo (with Alt they stay the browser's back and forward)
        if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.altKey && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          go(current + (event.key === 'ArrowLeft' ? 1 : -1));
        }
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-primary/95 p-0 text-primary-foreground backdrop:bg-primary/95"
    >
      <div className="relative h-full">
        <ul ref={row.track} className="scrollbar-none flex h-full snap-x snap-mandatory overflow-x-auto">
          {images.map((image, i) => (
            <li key={image.sha256} data-photo={i} data-zoom-ground className="flex h-full w-full shrink-0 snap-center items-center justify-center p-2 sm:px-16 sm:py-6" style={{ containerType: 'size' }}>
              {/* the photo's own shape fills the room it has, before it has loaded too: a press beside it is on the ground */}
              <img
                src={mediaPath(image.sha256)} alt={image.alt} width={widthOf(image)} height={heightOf(image)}
                loading={near(i) ? 'eager' : 'lazy'} decoding="async" className="h-auto max-h-full max-w-full object-contain"
                // never larger than its own file; the max sizes hold where a browser has no container units
                style={{ aspectRatio: `${widthOf(image)} / ${heightOf(image)}`, width: `min(100cqw, 100cqh * ${widthOf(image)} / ${heightOf(image)})`, maxWidth: `min(100%, ${widthOf(image)}px)` }}
              />
            </li>
          ))}
        </ul>
        <button type="button" data-close aria-label="بستن" onClick={() => dialog.current?.close()}
          className={`absolute end-3 top-3 z-20 inline-flex size-11 items-center justify-center rounded-control ${control}`}>
          <X className="size-6" aria-hidden />
        </button>
        {many ? (
          <>
            <PhotoArrows row={row} count={images.length} className={control} />
            <p aria-hidden data-photo-count className="pointer-events-none absolute bottom-3 start-3 rounded-control bg-primary/80 px-2.5 py-1 text-sm font-medium text-primary-foreground">
              {`${faNumber(current + 1)} از ${faNumber(images.length)}`}
            </p>
          </>
        ) : null}
      </div>
    </dialog>
  );
}
