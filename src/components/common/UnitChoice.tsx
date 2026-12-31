import { formatPersianNumber } from '../../utils';
import { enteredText, mainQuantityOf, ratioText, secondUnitOf, type StockWay } from '../../lib/units/secondUnit';

interface UnitItem {
  unit?: string | null;
  secondUnit?: string | null;
  secondUnitRatio?: number | string | null;
}

interface UnitChoiceProps {
  item: UnitItem | null | undefined;
  /** the second unit when the quantity is typed in it, or empty for the main one */
  value: string | null | undefined;
  onChange: (enteredUnit: string) => void;
  label?: string;
  className?: string;
}

/** v12 (request 7): the unit beside a quantity; a choice only for an item that has a second one */
export function UnitChoice({ item, value, onChange, label = 'واحد مقدار', className = '' }: UnitChoiceProps) {
  const second = secondUnitOf(item);
  if (!second) return item?.unit ? <span className="text-slate-500 font-bold">{item.unit}</span> : null;
  return (
    <select
      aria-label={label}
      title={ratioText(item?.unit ?? '', second)}
      value={value ? second.unit : ''}
      onChange={e => onChange(e.target.value)}
      className={`border border-slate-200 bg-white rounded-xl px-1.5 py-1 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 ${className}`}
    >
      <option value="">{item?.unit}</option>
      <option value={second.unit}>{second.unit}</option>
    </select>
  );
}

interface MainQuantityNoteProps {
  item: UnitItem | null | undefined;
  quantity: number;
  enteredUnit: string | null | undefined;
  /** the stock the quantity is measured with, see `quantityInMainUnit` */
  held?: number | null;
  way?: StockWay;
  className?: string;
}

/** Under a quantity typed in the second unit: how much of the main one it is */
export function MainQuantityNote({ item, quantity, enteredUnit, held, way, className = '' }: MainQuantityNoteProps) {
  if (!enteredUnit || !secondUnitOf(item) || !(quantity > 0)) return null;
  return <p className={`text-[11px] text-slate-500 font-medium ${className}`}>برابر {formatPersianNumber(mainQuantityOf(item, quantity, enteredUnit, held, way), 4)} {item?.unit}</p>;
}

/** Under the quantity of a recorded line: the quantity and the unit it was typed in */
export function EnteredQuantity({ line }: { line: { enteredQuantity?: number | string | null; enteredUnit?: string | null } }) {
  const text = enteredText(line);
  return text && <span className="block text-[10px] font-medium text-slate-500">ثبت‌شده: {text}</span>;
}
