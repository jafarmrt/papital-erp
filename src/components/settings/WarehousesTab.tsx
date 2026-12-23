import React, { useId } from 'react';
import { Plus, Edit2, Trash2, Building2 } from 'lucide-react';
import type { WarehouseForm } from '../../types';
import { Warehouse } from '../../hooks/useSettings';
import { InactiveWarehousesPanel } from './InactiveWarehousesPanel';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { formatPersianCode } from '../../utils';
import { ListState } from '../common/ListState';
import type { ReadState } from '../../lib/readState';

interface WarehousesTabProps {
  warehouses: Warehouse[];
  /** the read behind the list */
  read: ReadState;
  onOpenCreateModal: () => void;
  onOpenEditModal: (wh: Warehouse) => void;
  onDeleteWarehouse: (id: number) => void;
  /** v9.0.112 (TD-490): فقط مدیر سیستم انبار غیرفعال را دوباره فعال می‌کند */
  canReactivate?: boolean;
}

export function WarehousesTab({
  warehouses,
  read,
  onOpenCreateModal,
  onOpenEditModal,
  onDeleteWarehouse,
  canReactivate = false
}: WarehousesTabProps) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs flex flex-col min-h-[400px] max-w-4xl mx-auto text-right font-farsi">
      <div className="p-4 border-b border-slate-200 flex justify-between items-center bg-slate-50 rounded-t-xl">
        <h3 className="font-bold border-0 p-0 m-0 text-slate-800 text-sm">🏬 مدیریت انبارها</h3>
        <button
          onClick={onOpenCreateModal}
          className="px-3 py-1.5 text-xs font-bold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 flex items-center gap-1 transition-colors cursor-pointer"
        >
          <Plus size={14} /> انبار جدید
        </button>
      </div>

      <div className="flex-1 overflow-auto">
        {warehouses.length === 0 ? (
          <ListState read={read} failedTitle="فهرست انبارها از سرور خوانده نشد" empty={(
            <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-300 rounded-xl my-4 mx-4">
              <Building2 className="w-12 h-12 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-700">هیچ انباری در سامانه تعریف نشده است</p>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                شما می‌توانید بر اساس نیاز کارگاه، فروشگاه یا شرکت خود، یک یا چند انبار (مثلاً انبار مواد اولیه، انبار مرکزی، گاوصندوق، ویترین و ...) تعریف کنید.
              </p>
              <button
                onClick={onOpenCreateModal}
                className="mt-4 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={14} />
                تعریف اولین انبار
              </button>
            </div>
          )} />
        ) : (
          <table className="w-full text-sm text-right">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-xs">
              <tr>
                <th className="p-3 font-medium">نام انبار</th>
                <th className="p-3 font-medium">کد سیستم</th>
                <th className="p-3 font-medium text-center">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {warehouses.map((w) => (
                <tr key={w.id} className="hover:bg-slate-50">
                  <td className="p-3 font-medium text-slate-800">{w.name}</td>
                  <td className="p-3 font-mono text-slate-500 text-left" dir="ltr">
                    {formatPersianCode(w.code)}
                  </td>
                  <td className="p-3 text-center">
                    <div className="flex items-center justify-center gap-2">
                      <button
                        onClick={() => onOpenEditModal(w)}
                        className="text-blue-500 hover:text-blue-700 bg-blue-50 p-1.5 rounded-lg transition-colors cursor-pointer"
                        title="ویرایش"
                      >
                        <Edit2 size={14} />
                      </button>
                      <button
                        onClick={() => onDeleteWarehouse(w.id)}
                        className="text-red-500 hover:text-red-700 bg-red-50 p-1.5 rounded-lg transition-colors cursor-pointer"
                        title="غیرفعال‌سازی"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <InactiveWarehousesPanel enabled={canReactivate} />
      </div>
    </div>
  );
}

interface WarehouseModalProps {
  isOpen: boolean;
  onClose: () => void;
  isEditing?: boolean;
  whForm: WarehouseForm;
  setWhForm: React.Dispatch<React.SetStateAction<WarehouseForm>>;
  isSaving: boolean;
  onSubmit: (e: React.FormEvent) => void;
}

export function WarehouseModal({
  isOpen,
  onClose,
  isEditing,
  whForm,
  setWhForm,
  isSaving,
  onSubmit
}: WarehouseModalProps) {
  const fieldId = useId();
  const close = useAskBeforeClose(onClose, whForm, { open: isOpen });
  if (!isOpen) return null;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 font-farsi text-right">
      <DialogLayer onClose={close} disabled={isSaving} />
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden max-h-[85vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-bold text-base text-slate-800 border-0 p-0 m-0">
            {isEditing ? 'ویرایش انبار' : 'تعریف انبار جدید'}
          </h3>
        </div>
        <form onSubmit={onSubmit} className="p-6 space-y-4 text-xs overflow-y-auto">
          <div>
            <label htmlFor={`${fieldId}-name`} className="block font-medium mb-1 text-slate-700">نام انبار</label>
            <input
              id={`${fieldId}-name`}
              required
              type="text"
              value={whForm.name}
              onChange={(e) => setWhForm({ ...whForm, name: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 focus:ring-1 focus:ring-emerald-500 outline-none"
            />
          </div>
          <div>
            <label htmlFor={`${fieldId}-code`} className="block font-medium mb-1 text-slate-700">کد سیستم</label>
            <input
              id={`${fieldId}-code`}
              required
              disabled={isEditing}
              type="text"
              value={whForm.code}
              onChange={(e) =>
                setWhForm({ ...whForm, code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })
              }
              className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono text-left focus:ring-1 focus:ring-emerald-500 outline-none disabled:bg-slate-100"
              dir="ltr"
            />
          </div>
          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={close}
              className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50 text-slate-600 cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 font-bold cursor-pointer"
            >
              {isSaving ? 'در حال ثبت...' : 'ثبت انبار'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
