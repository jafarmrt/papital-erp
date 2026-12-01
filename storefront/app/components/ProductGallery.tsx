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
  const [current, setCurrent] = useState(0);
  // where the row is, or is on its way to: two quick presses of «بعدی» move two photos
  const aim = useRef(0);
  // the photo an arrow or a small photo asked for, until the row has come to rest on it
  const pending = useRef<number | null>(null);
  // the arrow that had the focus is no longer drawn (the first or the last photo): the other one takes it
  const refocus = useRef<'back' | 'ahead' | null>(null);
  const [ready, setReady] = useState(false);
  const many = images.length > 1;
  useEffect(() => { if (many) setReady(true); }, [many]);
  // the photo most in view is the current one, however the visitor got there (a swipe, an arrow, a small photo)
  useEffect(() => {
    const list = track.current;
    if (!list || !many || typeof IntersectionObserver === 'undefined') return undefined;
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const index = Number((entry.target as HTMLElement).dataset.photo);
        aim.current = index;
        setCurrent(index);
      }
    }, { root: list, threshold: 0.6 });
    for (const item of Array.from(list.children)) seen.observe(item);
    return () => seen.disconnect();
  }, [many, images.length]);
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
    // a finger or a wheel on the row: from here on it goes where the visitor takes it
    const byHand = () => { pending.current = null; };
    list.addEventListener('pointerdown', byHand);
    list.addEventListener('wheel', byHand, { passive: true });
    if ('onscrollend' in window) {
      list.addEventListener('scrollend', settle);
      return () => {
        list.removeEventListener('scrollend', settle);
        list.removeEventListener('pointerdown', byHand);
        list.removeEventListener('wheel', byHand);
      };
    }
    // a browser without «scrollend»: the row has stopped when no scroll has come for a moment
    let timer = 0;
    const scrolled = () => { window.clearTimeout(timer); timer = window.setTimeout(settle, SETTLE_MS); };
    list.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      window.clearTimeout(timer);
      list.removeEventListener('scroll', scrolled);
      list.removeEventListener('pointerdown', byHand);
      list.removeEventListener('wheel', byHand);
    };
  }, [many]);
  const go = useCallback((index: number) => {
    const list = track.current;
    // the arrows stop at the first and the last photo, they do not go round
    const next = Math.min(Math.max(index, 0), images.length - 1);
    const item = list?.children[next] as HTMLElement | undefined;
    if (!list || !item) return;
    const active = document.activeElement;
    if (next === 0 && active === back.current) refocus.current = 'ahead';
    if (next === images.length - 1 && active === ahead.current) refocus.current = 'back';
    // the next photo glides in; a photo further away is shown at once, so the ones between do not flash past
    const glide = Math.abs(next - aim.current) === 1 && !lessMotion();
    aim.current = next;
    pending.current = next;
    setCurrent(next);
    const off = photoOffset(list, item);
    // already there: no scroll, so no «scrollend» will come to clear the request
    if (Math.abs(off) < 1) { pending.current = null; return; }
    // the row alone is scrolled, never the page
    list.scrollTo({ left: list.scrollLeft + off, behavior: glide ? 'smooth' : 'auto' });
  }, [images.length]);
  useEffect(() => {
    const to = refocus.current;
    refocus.current = null;
    if (to === 'back') back.current?.focus();
    if (to === 'ahead') ahead.current?.focus();
  }, [current]);
  // on a phone the small photos are one row that scrolls: the current one is kept in view
  useEffect(() => {
    const row = strip.current;
    const item = row?.children[current] as HTMLElement | undefined;
    if (!row || !item || row.scrollWidth <= row.clientWidth) return;
    const offset = item.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - item.clientWidth) / 2;
    row.scrollTo({ left: row.scrollLeft + offset, behavior: lessMotion() ? 'auto' : 'smooth' });
  }, [current]);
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
            {current > 0 ? <button ref={back} type="button" className={`${arrow} right-3`} aria-label="تصویر قبلی" onClick={() => go(aim.current - 1)}><ChevronRight className="size-6" aria-hidden /></button> : null}
            {current < images.length - 1 ? <button ref={ahead} type="button" className={`${arrow} left-3`} aria-label="تصویر بعدی" onClick={() => go(aim.current + 1)}><ChevronLeft className="size-6" aria-hidden /></button> : null}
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
