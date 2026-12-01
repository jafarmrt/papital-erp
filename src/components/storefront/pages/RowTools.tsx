import { ArrowDown, ArrowUp, X } from 'lucide-react';

const iconButton = 'rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30';

/** A list with one entry moved from `from` to `to` */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** «بالا», «پایین» and «حذف» of one row of a list inside a section */
export function RowTools({ index, count, what, onMove, onRemove }: { index: number; count: number; what: string; onMove: (to: number) => void; onRemove: () => void }) {
  return (
    <div className="flex items-center">
      <button type="button" className={iconButton} disabled={index === 0} aria-label={`${what} بالاتر`} onClick={() => onMove(index - 1)}><ArrowUp className="h-4 w-4" /></button>
      <button type="button" className={iconButton} disabled={index === count - 1} aria-label={`${what} پایین‌تر`} onClick={() => onMove(index + 1)}><ArrowDown className="h-4 w-4" /></button>
      <button type="button" className={`${iconButton} text-rose-600`} aria-label={`حذف ${what}`} onClick={onRemove}><X className="h-4 w-4" /></button>
    </div>
  );
}
