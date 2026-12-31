import { useId } from 'react';
import type { WarehouseItem } from '../../../hooks/queries/useSettingsQueries';
import type { TransferDraft } from '../../../lib/inventory/warehouseTransferForm';
import { codeInText } from '../../../utils';

const FIELD = 'w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-blue-500 font-medium';
const LABEL = 'block text-xs font-semibold text-slate-700 mb-1.5';

interface TransferPlacesProps {
  draft: TransferDraft;
  warehouses: WarehouseItem[];
  disabled: boolean;
  onSource: (code: string) => void;
  onDestination: (code: string) => void;
}

/** The two warehouses of a transfer */
export function TransferPlaces({ draft, warehouses, disabled, onSource, onDestination }: TransferPlacesProps) {
  const id = useId();
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div>
        <label htmlFor={`${id}-from`} className={LABEL}>انبار مبدا (کاهش موجودی) <span className="text-rose-500">*</span></label>
        <select id={`${id}-from`} value={draft.fromLocation} disabled={disabled} className={FIELD} onChange={e => onSource(e.target.value)}>
          <option value="">انتخاب انبار مبدا...</option>
          {warehouses.map(wh => <option key={wh.code} value={wh.code}>{wh.name} ({codeInText(wh.code)})</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-to`} className={LABEL}>انبار مقصد (افزایش موجودی) <span className="text-rose-500">*</span></label>
        <select id={`${id}-to`} value={draft.toLocation} disabled={disabled} className={FIELD} onChange={e => onDestination(e.target.value)}>
          <option value="">انتخاب انبار مقصد...</option>
          {warehouses.map(wh => (
            <option key={wh.code} value={wh.code} disabled={wh.code === draft.fromLocation}>
              {wh.name} ({codeInText(wh.code)}) {wh.code === draft.fromLocation ? '(مبدا)' : ''}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
