import { COST_CENTER_TITLE, GENERAL_COST_CENTER, offeredCostCenters, takesCostCenter } from '../../lib/accounting/costCenters';
import { useCostCenters } from '../../hooks/accounting/useCostCenters';

interface CostCenterSelectProps {
  /** of the account of the row; the field is on an expense only */
  accountType: string | null | undefined;
  value: number | null | undefined;
  onChange: (id: number | null) => void;
  className: string;
  id?: string;
  /** with a visible label above the field; without one the field is named by `ariaLabel` */
  labelClassName?: string;
  ariaLabel?: string;
}

function CostCenterField({ value, onChange, className, id, labelClassName, ariaLabel }: Omit<CostCenterSelectProps, 'accountType'>) {
  const centers = offeredCostCenters(useCostCenters().data ?? [], value);
  if (centers.length === 0) return null;
  const select = (
    <select id={id} aria-label={labelClassName ? undefined : ariaLabel ?? COST_CENTER_TITLE} value={value ?? ''} onChange={e => onChange(e.target.value ? Number(e.target.value) : null)} className={className}>
      <option value="">{labelClassName ? GENERAL_COST_CENTER : `${COST_CENTER_TITLE}: ${GENERAL_COST_CENTER}`}</option>
      {centers.map(center => <option key={center.id} value={center.id}>{labelClassName ? center.name : `${COST_CENTER_TITLE}: ${center.name}`}</option>)}
    </select>
  );
  if (!labelClassName) return select;
  return (
    <div>
      <label htmlFor={id} className={labelClassName}>{COST_CENTER_TITLE} (اختیاری)</label>
      {select}
    </div>
  );
}

/** v12: «مرکز هزینه» of an expense, always optional; no field for a row of another account, or while there is no centre */
export function CostCenterSelect({ accountType, ...field }: CostCenterSelectProps) {
  return takesCostCenter(accountType) ? <CostCenterField {...field} /> : null;
}
