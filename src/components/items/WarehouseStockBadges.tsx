import { useState } from 'react';
import { cn, formatPersianNumber } from '../../utils';
import { splitWarehouseStockRows, warehouseStockRows, type WarehouseStockRow } from '../../lib/inventory/warehouseStockList';

function badgeColor(row: WarehouseStockRow): string {
  if (row.isMain) return 'bg-indigo-50 text-indigo-700 border-indigo-200';
  if (row.code === 'workshop') return 'bg-orange-50 text-orange-700 border-orange-200';
  if (row.code === 'showroom') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  return 'bg-slate-50 text-slate-700 border-slate-200';
}

interface WarehouseStockBadgesProps {
  warehouses: ReadonlyArray<{ code: string; name: string }>;
  quantityOf: (code: string) => unknown;
}

/** The stock of one item per warehouse: the main warehouse, and the others that hold some of it */
export function WarehouseStockBadges({ warehouses, quantityOf }: WarehouseStockBadgesProps) {
  const [open, setOpen] = useState(false);
  const rows = warehouseStockRows(warehouses, quantityOf);
  const { shown, hiddenCount } = splitWarehouseStockRows(rows);
  return (
    <div className="flex flex-wrap justify-center items-center gap-1.5">
      {(open ? rows : shown).map(row => (
        <span
          key={row.code}
          title={row.name}
          className={cn('inline-flex max-w-52 px-2 py-0.5 rounded-md font-mono text-[11px] font-bold border', badgeColor(row))}
        >
          <span className="truncate">{row.name}</span>
          <span className="shrink-0 whitespace-pre">: {formatPersianNumber(row.quantity)}</span>
        </span>
      ))}
      {hiddenCount > 0 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="px-2 py-0.5 rounded-md text-[11px] font-bold text-blue-700 hover:bg-blue-50 cursor-pointer"
        >
          {open ? 'نمایش کمتر' : `و ${formatPersianNumber(hiddenCount)} انبار دیگر`}
        </button>
      )}
    </div>
  );
}
