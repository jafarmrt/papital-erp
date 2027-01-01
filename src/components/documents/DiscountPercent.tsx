import { formatPersianNumber } from '../../utils';

/** v12 evaluation: the percent a discount was made from, beside its amount (`shownDiscountPercent`) */
export function DiscountPercent({ percent }: { percent: number | null | undefined }) {
  return percent ? <span className="ms-1 text-[11px] font-normal text-slate-500 whitespace-nowrap">({formatPersianNumber(percent)}٪)</span> : null;
}
