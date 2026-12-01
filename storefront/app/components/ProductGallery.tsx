import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { StorefrontImage } from '@erp/storefront/storefrontContracts';
import { faNumber } from '../lib/format';
import { lessMotion } from '../lib/motion';
import { ProductImage } from './ProductCard';

/** the address of one photo in the row, for a small photo's link before the script has loaded */
export const photoId = (index: number) => `photo-${index + 1}`;

/** how long the row must be still to count as stopped, where the browser has no «scrollend» */
const SETTLE_MS = 150;

/** how far the row must move for this photo to fill it (right to left as well: both edges are measured the same way) */
const photoOffset = (list: HTMLElement, item: HTMLElement) => item.getBoundingClientRect().left - list.getBoundingClientRect().left;

/**
 * The product page's photos: one large photo at a time, and under it a row of small ones, so the gallery is the same
 * height whether the product has two photos or ten (before this every photo after the first was a large tile of its own,
 * half the column wide, and the page grew with each one).
 *
 * The large photos are a row the browser itself scrolls and snaps, one photo wide, so a phone swipes through them before
 * any script has loaded and no library is needed. A small photo is a link to its large one: without the script the
 * browser itself brings that photo into view, and with it only the row moves (never the page). The arrows and the
 * «۲ از ۵» mark are drawn only once the script that makes them work has loaded. A product with one photo shows that
 * photo alone, and one with none the same empty white frame its card shows.
 */
export function ProductGallery({ images }: { images: readonly StorefrontImage[] }) {
  const track = useRef<HTMLUListElement>(null);
  const strip = useRef<HTMLUListElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const ahead = useRef<HTMLButtonElement>(null);
  const [shown, setCurrent] = useState(0);
  // a refreshed page may bring fewer photos than were there: never a photo past the last
  const current = Math.min(shown, Math.max(images.length - 1, 0));
  // where the row is, or is on its way to: two quick presses of «بعدی» move two photos
  const aim = useRef(0);
  // the photo an arrow or a small photo asked for, until the row has come to rest on it
  const pending = useRef<number | null>(null);
  // the arrow a keyboard is on: when it is no longer drawn (the first or the last photo), the other one takes the focus
  const onArrow = useRef<'back' | 'ahead' | null>(null);
  const [ready, setReady] = useState(false);
  const many = images.length > 1;
  // the photos themselves, not only their number: a refreshed page with other photos is watched afresh
  const photos = images.map(image => image.sha256).join(' ');
  useEffect(() => { if (many) setReady(true); }, [many]);
  // the photo most in view is the current one, however the visitor got there (a swipe, an arrow, a small photo)
  useEffect(() => {
    const list = track.current;
    if (!list || !many || typeof IntersectionObserver === 'undefined') return undefined;
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        // a photo crosses 60% on its way out too, while still partly in view: only one coming in is the current one
        if (!entry.isIntersecting || entry.intersectionRatio < 0.6) continue;
        const index = Number((entry.target as HTMLElement).dataset.photo);
        aim.current = index;
        setCurrent(index);
      }
    }, { root: list, threshold: 0.6 });
    for (const item of Array.from(list.children)) seen.observe(item);
    return () => seen.disconnect();
  }, [many, photos]);
  // once the row has stopped, it rests exactly on the photo that was asked for: a jump made while an earlier glide was
  // still on its way could otherwise leave it a few pixels short (the draft's 7px finding, design plan §4.1)
  useEffect(() => {
    const list = track.current;
    if (!list || !many) return undefined;
    const settle = () => {
      const index = pending.current;
      pending.current = null;
      const item = index === null ? undefined : list.children[index] as HTMLElement | undefined;
      if (index === null || !item) return;
      const off = photoOffset(list, item);
      if (Math.abs(off) >= 1) list.scrollTo({ left: list.scrollLeft + off, behavior: 'auto' });
      aim.current = index;
      setCurrent(index);
    };
    // a finger, or a wheel moving along the row: from here on it goes where the visitor takes it (a mouse click on a
    // photo or a wheel scrolling the page past the row moves nothing, so the request stands)
    const byHand = () => { pending.current = null; };
    const touched = (event: PointerEvent) => { if (event.pointerType !== 'mouse') byHand(); };
    const wheeled = (event: WheelEvent) => { if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) byHand(); };
    list.addEventListener('pointerdown', touched);
    list.addEventListener('wheel', wheeled, { passive: true });
    if ('onscrollend' in window) {
      list.addEventListener('scrollend', settle);
      return () => {
        list.removeEventListener('scrollend', settle);
        list.removeEventListener('pointerdown', touched);
        list.removeEventListener('wheel', wheeled);
      };
    }
    // a browser without «scrollend»: the row has stopped when no scroll has come for a moment
    let timer = 0;
    const scrolled = () => { window.clearTimeout(timer); timer = window.setTimeout(settle, SETTLE_MS); };
    list.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      window.clearTimeout(timer);
      list.removeEventListener('scroll', scrolled);
      list.removeEventListener('pointerdown', touched);
      list.removeEventListener('wheel', wheeled);
    };
  }, [many]);
  const go = useCallback((index: number) => {
    const list = track.current;
    // the arrows stop at the first and the last photo, they do not go round
    const next = Math.min(Math.max(index, 0), images.length - 1);
    const item = list?.children[next] as HTMLElement | undefined;
    if (!list || !item) return;
    // the next photo glides in; a photo further away is shown at once, so the ones between do not flash past
    const glide = Math.abs(next - aim.current) === 1 && !lessMotion();
    aim.current = next;
    pending.current = next;
    setCurrent(next);
    const off = photoOffset(list, item);
    if (Math.abs(off) < 1) {
      // already there: a glide still on its way elsewhere is stopped here, and no «scrollend» may come to clear the request
      pending.current = null;
      list.scrollTo({ left: list.scrollLeft + off, behavior: 'auto' });
      return;
    }
    // the row alone is scrolled, never the page
    list.scrollTo({ left: list.scrollLeft + off, behavior: glide ? 'smooth' : 'auto' });
  }, [images.length]);
  // however the photo changed (an arrow, a swipe, a small photo), an arrow the focus was on and that is no longer drawn
  // hands the focus to the other one, rather than dropping it to the page
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!lost) return;
    if (onArrow.current === 'ahead' && current === images.length - 1) back.current?.focus();
    if (onArrow.current === 'back' && current === 0) ahead.current?.focus();
  }, [current, images.length]);
  // on a phone the small photos are one row that scrolls: the current one is kept in view
  useEffect(() => {
    const row = strip.current;
    const item = row?.children[current] as HTMLElement | undefined;
    if (!row || !item || row.scrollWidth <= row.clientWidth) return;
    const offset = item.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - item.clientWidth) / 2;
    row.scrollTo({ left: row.scrollLeft + offset, behavior: lessMotion() ? 'auto' : 'smooth' });
  }, [current]);
  // the focus left an arrow that is still drawn: it went elsewhere on purpose (an arrow taken off the page keeps its mark)
  const leftArrow = (name: 'back' | 'ahead') => (event: React.FocusEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    // only this arrow's own mark: a Tab from one arrow to the other has already marked the other one
    window.setTimeout(() => { if (button.isConnected && onArrow.current === name) onArrow.current = null; });
  };
  // a phone has the swipe and the small photos; the arrows come from 640 px
  const arrow = 'absolute top-1/2 z-10 hidden size-11 -translate-y-1/2 items-center justify-center rounded-control bg-card/90 text-foreground shadow hover:bg-card sm:inline-flex';
  return (
    <section aria-label="تصویرهای محصول" className="min-w-0 lg:col-span-7" data-product-gallery>
      <div className="relative">
        <ul ref={track} className="scrollbar-none flex snap-x snap-mandatory gap-3 overflow-x-auto">
          {images.map((image, i) => (
            <li key={image.sha256} id={many ? photoId(i) : undefined} data-photo={i} className="w-full shrink-0 snap-center scroll-mt-28">
              <div className="overflow-hidden rounded-surface border border-border bg-card">
                <ProductImage image={image} eager={i === 0} sizes="(min-width: 1024px) 680px, 100vw" />
              </div>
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
            {current > 0 ? <button ref={back} type="button" onFocus={() => { onArrow.current = 'back'; }} onBlur={leftArrow('back')} className={`${arrow} right-3`} aria-label="تصویر قبلی" onClick={() => go(aim.current - 1)}><ChevronRight className="size-6" aria-hidden /></button> : null}
            {current < images.length - 1 ? <button ref={ahead} type="button" onFocus={() => { onArrow.current = 'ahead'; }} onBlur={leftArrow('ahead')} className={`${arrow} left-3`} aria-label="تصویر بعدی" onClick={() => go(aim.current + 1)}><ChevronLeft className="size-6" aria-hidden /></button> : null}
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
    </section>
  );
}
