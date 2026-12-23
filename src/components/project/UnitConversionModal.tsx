import React, { useId } from 'react';
import { Scale, X } from 'lucide-react';
import { COMMON_UNITS } from './projectInventoryUtils';
import { toPersianDigits, formatPersianNumber, formatPersianCode } from '../../utils';
import { convertedByRate, MATERIAL_QTY_PLACES } from '../../lib/projects/materialQuantity';
import { standardUnitRate } from '../../lib/units/standardUnits';
import { DecimalInput } from '../common/DecimalInput';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';

interface UnitConversionModalProps {
  isOpen: boolean;
  onClose: () => void;
  conversionTarget: {
    secIdx: number;
    prodId?: string;
    itemId: string;
    gIdx?: number;
    itemName: string;
    itemCode?: string;
    originalQty: number;
    originalUnit: string;
    warehouseUnit: string;
  } | null;
  conversionForm: {
    targetUnit: string;
    mode: 'rate' | 'direct';
    rate: number;
    directConvertedQty: number;
    notes: string;
  };
  setConversionForm: React.Dispatch<React.SetStateAction<{
    targetUnit: string;
    mode: 'rate' | 'direct';
    rate: number;
    directConvertedQty: number;
    notes: string;
  }>>;
  handleApplyUnitConversion: (e: React.FormEvent) => void;
}

export function UnitConversionModal({
  isOpen,
  onClose,
  conversionTarget,
  conversionForm,
  setConversionForm,
  handleApplyUnitConversion
}: UnitConversionModalProps) {
  const fieldId = useId();
  const close = useAskBeforeClose(onClose, conversionForm, { open: isOpen });
  if (!isOpen || !conversionTarget) return null;
  const standardRate = standardUnitRate(conversionTarget.originalUnit, conversionForm.targetUnit);

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <DialogLayer onClose={close} />
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden animate-fadeIn">
        <div className="bg-amber-500 text-slate-950 p-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Scale className="w-5 h-5 text-slate-950" />
            <h3 className="font-bold text-sm">تبدیل واحد شمارش کالا (پروژه به انبار)</h3>
          </div>
          <button aria-label="بستن"
            type="button"
            onClick={close}
            className="p-1 hover:bg-amber-600 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleApplyUnitConversion} className="p-5 space-y-4 font-farsi text-xs">
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1">
            <p className="font-bold text-amber-950">
              نام کالا: {conversionTarget.itemName} {conversionTarget.itemCode ? `(${formatPersianCode(conversionTarget.itemCode)})` : ''}
            </p>
            <p className="text-amber-900">
              مقدار مورد نیاز پروژه: <strong className="font-mono text-sm">{toPersianDigits(conversionTarget.originalQty)} {conversionTarget.originalUnit}</strong>
            </p>
            <p className="text-amber-800 text-[11px]">
              واحد موجود در انبار: <strong>{conversionTarget.warehouseUnit}</strong>
            </p>
          </div>

          <div className="space-y-1">
            <label htmlFor={`${fieldId}-target-unit`} className="font-bold text-slate-700">واحد جدید / انبار جهت تبدیل:</label>
            <select
              id={`${fieldId}-target-unit`}
              value={conversionForm.targetUnit}
              onChange={(e) => setConversionForm({
                ...conversionForm,
                targetUnit: e.target.value,
                rate: standardUnitRate(conversionTarget.originalUnit, e.target.value) ?? conversionForm.rate
              })}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-800 focus:outline-none"
            >
              {COMMON_UNITS.map(u => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="space-y-1">
              <label htmlFor={`${fieldId}-rate`} className="font-bold text-slate-700">هر {conversionForm.targetUnit} شامل چند {conversionTarget.originalUnit} است؟</label>
              <DecimalInput
                id={`${fieldId}-rate`}
                min="0.0001"
                step="any"
                value={conversionForm.rate}
                onValueChange={(v) => setConversionForm({
                  ...conversionForm,
                  mode: 'rate',
                  rate: Number(v) || 1,
                  directConvertedQty: Number(v) > 0 ? Math.ceil(conversionTarget.originalQty / Number(v)) : 1
                })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono font-bold text-slate-900 focus:ring-2 focus:ring-amber-500 focus:outline-none"
              />
              {standardRate !== null && standardRate !== conversionForm.rate && (
                <p role="alert" className="text-[11px] font-bold text-rose-700">
                  هر {conversionForm.targetUnit} برابر {formatPersianNumber(standardRate, MATERIAL_QTY_PLACES)} {conversionTarget.originalUnit} است.
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">مقدار محاسبه شده به {conversionForm.targetUnit}:</label>
              <div className="p-2 bg-slate-100 rounded-xl font-mono font-bold text-amber-950 text-center text-sm border border-slate-200">
                {conversionForm.mode === 'rate'
                  ? formatPersianNumber(convertedByRate(conversionTarget.originalQty, conversionForm.rate), MATERIAL_QTY_PLACES)
                  : formatPersianNumber(conversionForm.directConvertedQty, MATERIAL_QTY_PLACES)} {conversionForm.targetUnit}
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor={`${fieldId}-notes`} className="font-bold text-slate-700">توضیحات و فرمول تبدیل (اختیاری):</label>
            <input
              id={`${fieldId}-notes`}
              type="text"
              value={conversionForm.notes}
              onChange={(e) => setConversionForm({ ...conversionForm, notes: e.target.value })}
              placeholder="مثلا: تبدیل ۱۰۰ عدد سنگ قرمز به ۴ ریسه..."
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-800"
            />
          </div>

          <div className="pt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={close}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs rounded-xl shadow-xs"
            >
              تایید و اعمال تبدیل واحد
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
