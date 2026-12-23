import { ArrowDownRight, ArrowUpRight, Equal } from 'lucide-react';
import { KARDEX_MOVE_TITLES, kardexMoveKind, type KardexMoveKind } from '../../lib/transactions/kardexMove';
import { formatPersianNumber } from '../../utils';

/** What a Kardex row does and how much of the item it moves, the same in the list of movements and in the Kardex of an item */
const LOOK: Record<KardexMoveKind, { badge: string; amount: string; Icon: typeof Equal; short: string }> = {
  in: { badge: 'bg-emerald-100 text-emerald-800', amount: 'text-emerald-600', Icon: ArrowDownRight, short: 'ورود' },
  out: { badge: 'bg-rose-100 text-rose-800', amount: 'text-rose-600', Icon: ArrowUpRight, short: 'خروج' },
  value: { badge: 'bg-amber-100 text-amber-900', amount: 'text-amber-800', Icon: Equal, short: 'اصلاح بها' },
};

export function KardexMoveBadge({ type, short = false }: { type: string; short?: boolean }) {
  const kind = kardexMoveKind(type);
  const { badge, Icon, short: shortTitle } = LOOK[kind];
  return (
    <span className={`inline-flex items-center gap-1 font-bold whitespace-nowrap ${badge} ${short ? 'px-2 py-0.5 rounded-md text-[11px]' : 'px-2.5 py-1 rounded-full text-xs'}`}>
      <Icon size={short ? 13 : 14} /> {short ? shortTitle : KARDEX_MOVE_TITLES[kind]}
    </span>
  );
}

/** The moved quantity with its sign; a corrected price moves none */
export function KardexMoveQuantity({ type, quantity, unit }: { type: string; quantity: number | string; unit?: string }) {
  const kind = kardexMoveKind(type);
  if (kind === 'value') return <span className="text-slate-400" title="این ردیف کالایی جابه‌جا نمی‌کند">—</span>;
  return (
    <>
      <span className={LOOK[kind].amount}>{kind === 'in' ? '+' : '-'}{formatPersianNumber(quantity)}</span>
      {unit && <span className="text-xs font-normal text-slate-500 mr-1">{unit}</span>}
    </>
  );
}
