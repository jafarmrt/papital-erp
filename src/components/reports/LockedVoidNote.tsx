import { Info } from 'lucide-react';
import { LOCKED_VOID_NOTE } from '../../lib/reports/lockedVoids';
import { formatPersianNumber } from '../../utils';

/** v12: what the voids of documents of locked days did to the range, on the sales, purchase and VAT reports; nothing without one */
export function LockedVoidNote({ count, effect }: { count: number; effect: string }) {
  if (count === 0) return null;
  return (
    <p data-testid="locked-void-note" className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/60 rounded-xl px-4 py-2 border border-slate-200/70 dark:border-slate-700/70">
      <Info className="w-3.5 h-3.5 mt-0.5 text-slate-400 shrink-0" aria-hidden />
      <span>در این بازه {formatPersianNumber(count)} سند از روزهای قفل‌شده باطل شده است (اثر آن: <b>{effect}</b>). {LOCKED_VOID_NOTE}</span>
    </p>
  );
}
