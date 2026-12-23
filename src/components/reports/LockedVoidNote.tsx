import { Info } from 'lucide-react';
import { LOCKED_VOID_NOTE } from '../../lib/reports/lockedVoids';
import { formatPersianNumber } from '../../utils';

/**
 * v12: the documents of locked days that are void by now, on the sales, purchase and VAT reports: what their void took from
 * the range (`effect`), and how many the range still counts because they were voided after it. Nothing without one.
 */
export function LockedVoidNote({ voided, effect }: { voided: { voidedCount: number; laterVoidedCount: number }; effect: string }) {
  const { voidedCount, laterVoidedCount } = voided;
  if (voidedCount === 0 && laterVoidedCount === 0) return null;
  return (
    <p data-testid="locked-void-note" className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/60 rounded-xl px-4 py-2 border border-slate-200/70 dark:border-slate-700/70">
      <Info className="w-3.5 h-3.5 mt-0.5 text-slate-400 shrink-0" aria-hidden />
      <span>
        {voidedCount > 0 && <>در این بازه {formatPersianNumber(voidedCount)} سند از روزهای قفل‌شده باطل شده است (اثر آن: <b>{effect}</b>). </>}
        {laterVoidedCount > 0 && `${formatPersianNumber(laterVoidedCount)} سند این بازه بعداً باطل شده است و هنوز اینجا شمرده می‌شود. `}
        {LOCKED_VOID_NOTE}
      </span>
    </p>
  );
}
