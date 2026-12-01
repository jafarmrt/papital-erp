import { useCallback, useEffect, useRef, useState } from 'react';
import { lessMotion } from './motion';

/** how long the row must be still to count as stopped, where the browser has no «scrollend» */
const SETTLE_MS = 150;

/** how far the row must move for this photo to fill it (right to left as well: both edges are measured the same way) */
export const photoOffset = (list: HTMLElement, item: HTMLElement) => item.getBoundingClientRect().left - list.getBoundingClientRect().left;

/** the photo an arrow asks for: the arrows stop at the first and the last photo, they do not go round */
export const clampPhoto = (index: number, count: number) => Math.min(Math.max(index, 0), Math.max(count - 1, 0));

export type PhotoRow = ReturnType<typeof usePhotoRow>;

/**
 * A row of photos one photo wide that the browser scrolls and snaps (site design pieces 1 and 3: the product page's
 * gallery and its full-screen view). The photo most in view is the current one, however the visitor got there; `go`
 * moves the row alone (never the page), the next photo gliding in and one further away shown at once; once the row has
 * stopped it rests exactly on the photo that was asked for (a jump made while an earlier glide was still on its way
 * could otherwise leave it a few pixels short, the draft's 7px finding of plan §4.1). Each item of the row carries its
 * index in `data-photo`. `photos` names the photos themselves, so a row with other photos is watched afresh.
 */
export function usePhotoRow(count: number, photos: string) {
  const track = useRef<HTMLUListElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const ahead = useRef<HTMLButtonElement>(null);
  const [shown, setCurrent] = useState(0);
  // a refreshed page may bring fewer photos than were there: never a photo past the last
  const current = clampPhoto(shown, count);
  // where the row is, or is on its way to: two quick presses of «بعدی» move two photos
  const aim = useRef(0);
  // the photo an arrow or a small photo asked for, until the row has come to rest on it
  const pending = useRef<number | null>(null);
  // the arrow a keyboard is on: when it is no longer drawn (the first or the last photo), the other one takes the focus
  const onArrow = useRef<'back' | 'ahead' | null>(null);
  const many = count > 1;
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
  /** moves the row to a photo; `at once` never glides (the full-screen view opening on a photo, or closing onto one) */
  const go = useCallback((index: number, atOnce = false) => {
    const list = track.current;
    const next = clampPhoto(index, count);
    const item = list?.children[next] as HTMLElement | undefined;
    if (!list || !item) return;
    const glide = !atOnce && Math.abs(next - aim.current) === 1 && !lessMotion();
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
  }, [count]);
  // however the photo changed (an arrow, a swipe, a small photo), an arrow the focus was on and that is no longer drawn
  // hands the focus to the other one, rather than dropping it to the page
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!lost) return;
    if (onArrow.current === 'ahead' && current === count - 1) back.current?.focus();
    if (onArrow.current === 'back' && current === 0) ahead.current?.focus();
  }, [current, count]);
  /** the props of an arrow: its ref, and the mark of the focus on it */
  const arrowProps = (name: 'back' | 'ahead') => ({
    ref: name === 'back' ? back : ahead,
    onFocus: () => { onArrow.current = name; },
    // the focus left an arrow that is still drawn: it went elsewhere on purpose (an arrow taken off the page keeps its
    // mark); only this arrow's own mark, as a Tab from one arrow to the other has already marked the other one
    onBlur: (event: React.FocusEvent<HTMLButtonElement>) => {
      const button = event.currentTarget;
      window.setTimeout(() => { if (button.isConnected && onArrow.current === name) onArrow.current = null; });
    },
    onClick: () => go(aim.current + (name === 'back' ? -1 : 1)),
  });
  return { track, current, go, arrowProps };
}
