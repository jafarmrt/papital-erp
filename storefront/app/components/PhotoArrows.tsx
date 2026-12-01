import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PhotoRow } from '../lib/usePhotoRow';

/**
 * «تصویر قبلی» and «تصویر بعدی» over a row of photos (site design pieces 1 and 3), drawn only where there is a photo to
 * go to. A phone has the swipe; the arrows come from 640 px. The site is right to left: «قبلی» is on the right.
 */
export function PhotoArrows({ row, count, className = 'bg-card/90 text-foreground shadow hover:bg-card' }: { row: PhotoRow; count: number; className?: string }) {
  const arrow = `absolute top-1/2 z-10 hidden size-11 -translate-y-1/2 items-center justify-center rounded-control sm:inline-flex ${className}`;
  return (
    <>
      {row.current > 0 ? <button type="button" {...row.arrowProps('back')} className={`${arrow} right-3`} aria-label="تصویر قبلی"><ChevronRight className="size-6" aria-hidden /></button> : null}
      {row.current < count - 1 ? <button type="button" {...row.arrowProps('ahead')} className={`${arrow} left-3`} aria-label="تصویر بعدی"><ChevronLeft className="size-6" aria-hidden /></button> : null}
    </>
  );
}
