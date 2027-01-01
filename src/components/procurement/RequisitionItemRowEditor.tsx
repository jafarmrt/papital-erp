import { Trash2 } from 'lucide-react';
import type { Item } from '../../types';
import { codeInText, formatPersianNumber, formatPersianPrice } from '../../utils';
import { SearchableSelect } from '../SearchableSelect';
import { PICK_LIST_URLS } from '../../lib/permissions/pickLists';
import { lineAmount, REQUISITION_QTY_SCALE } from '../../lib/procurement/procurementNumbers';
import { RequisitionDecimalInput } from './RequisitionDecimalInput';
import { DecimalInput } from '../common/DecimalInput';
import { RialEquivalent } from '../common/RialEquivalent';

/** یک ردیف فرم ثبت درخواست خرید */
export interface NewRequisitionRow {
  id: string;
  itemId: number | null;
  itemCode: string;
  itemName: string;
  unit: string;
  requestedQty: number;
  unitPriceEstimate: number;
  notes: string;
}

/** گزینه انتخابگر کالا: نام و کد کالای فهرست انتخاب (`GET /items/options`) */
const itemOption = (item: Item) => ({ value: item.id, label: `${item.name}${item.code ? ` (${codeInText(item.code)})` : ''}` });

/** v9.0.355 (TD-901، ت۵): پیام خطای هر فیلد زیر همان فیلد، نه فقط در اعلان */
export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p id={id} role="alert" className="mt-1 text-[11px] font-bold text-rose-600">{message}</p>;
}

interface RequisitionItemRowEditorProps {
  row: NewRequisitionRow;
  index: number;
  errors: Record<string, string>;
  onSelectItem: (rowId: string, item: Item | undefined) => void;
  onChange: <K extends keyof NewRequisitionRow>(rowId: string, field: K, value: NewRequisitionRow[K]) => void;
  onRemove: (rowId: string) => void;
}

const inputClass = (invalid: boolean, locked = false) =>
  `p-1.5 ${locked ? 'bg-slate-100 text-slate-600' : 'bg-white text-slate-800'} border rounded focus:ring-2 focus:ring-amber-400 focus:outline-none ${invalid ? 'border-rose-500' : 'border-slate-300'}`;

/** ردیف کالای فرم درخواست خرید؛ خطای Zod سرور یا بررسی فرم زیر همان فیلد ردیف می‌آید (کلید `items.<ردیف>.<فیلد>`) */
export function RequisitionItemRowEditor({ row, index, errors, onSelectItem, onChange, onRemove }: RequisitionItemRowEditorProps) {
  const errorOf = (field: string) => errors[`items.${index}.${field}`];
  const errorId = (field: string) => `req-row-${row.id}-${field}-error`;
  return (
    <tr className="hover:bg-slate-50/50 align-top">
      <td className="p-2.5 text-center text-slate-500">{formatPersianNumber(index + 1)}</td>
      <td className="p-2.5">
        <SearchableSelect ariaLabel={`کالای ردیف ${formatPersianNumber(index + 1)}`}
          value={row.itemId ?? ''}
          onChange={(_value, raw) => onSelectItem(row.id, raw as Item | undefined)}
          fetchUrl={PICK_LIST_URLS.items}
          mapResultToOption={itemOption}
          placeholder="جست‌وجو در فهرست کالا..."
        />
      </td>
      <td className="p-2.5">
        <input
          type="text"
          aria-label={`نام کالای ردیف ${formatPersianNumber(index + 1)}`}
          placeholder="نام کالا"
          value={row.itemName}
          onChange={e => onChange(row.id, 'itemName', e.target.value)}
          aria-invalid={Boolean(errorOf('itemName'))}
          aria-describedby={errorOf('itemName') ? errorId('itemName') : undefined}
          className={`w-full font-bold ${inputClass(Boolean(errorOf('itemName')))}`}
        />
        <FieldError id={errorId('itemName')} message={errorOf('itemName')} />
      </td>
      <td className="p-2.5 text-center">
        <input
          type="text"
          aria-label={`واحد ردیف ${formatPersianNumber(index + 1)}`}
          value={row.unit}
          onChange={e => onChange(row.id, 'unit', e.target.value)}
          readOnly={row.itemId !== null}
          title={row.itemId !== null ? 'واحد کالای فهرست؛ مقدار را به همین واحد بنویسید' : undefined}
          className={`w-16 text-center ${inputClass(false, row.itemId !== null)}`}
        />
      </td>
      <td className="p-2.5 text-center">
        <RequisitionDecimalInput
          value={row.requestedQty}
          onChange={qty => onChange(row.id, 'requestedQty', qty)}
          scale={REQUISITION_QTY_SCALE}
          noun="مقدار"
          ariaLabel={`مقدار درخواستی ردیف ${formatPersianNumber(index + 1)}`}
          placeholder="۱"
          externalError={errorOf('requestedQty')}
          errorId={errorId('requestedQty')}
          className={`w-20 text-center font-bold ${inputClass(Boolean(errorOf('requestedQty')))}`}
        />
      </td>
      <td className="p-2.5 text-center">
        {/* v11: the shared rial field (grouped Persian digits, a misplaced «٬» is an error) with its toman equivalent */}
        <DecimalInput
          value={row.unitPriceEstimate || ''}
          onValueChange={price => onChange(row.id, 'unitPriceEstimate', Number(price) || 0)}
          min="0"
          step="1"
          aria-label={`برآورد قیمت واحد ردیف ${formatPersianNumber(index + 1)}`}
          placeholder="۰"
          aria-describedby={errorOf('unitPriceEstimate') ? errorId('unitPriceEstimate') : undefined}
          className={`w-28 text-center ${inputClass(Boolean(errorOf('unitPriceEstimate')))}`}
        />
        <FieldError id={errorId('unitPriceEstimate')} message={errorOf('unitPriceEstimate')} />
        <RialEquivalent value={row.unitPriceEstimate || ''} />
      </td>
      <td className="p-2.5 text-center font-bold text-amber-700">
        {formatPersianPrice(lineAmount(row.requestedQty, row.unitPriceEstimate))}
      </td>
      <td className="p-2.5 text-center">
        <button
          type="button"
          onClick={() => onRemove(row.id)}
          className="p-1 text-slate-400 hover:text-rose-600 rounded transition-colors cursor-pointer"
          title="حذف ردیف"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </td>
    </tr>
  );
}
