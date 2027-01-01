import { ItemFormModalProps } from './form/types';
import { useItemForm } from './form/useItemForm';
import { ItemBasicForm } from './form/ItemBasicForm';
import { ItemWarehouseStockForm } from './form/ItemWarehouseStockForm';
import { ItemSpecificationsForm } from './form/ItemSpecificationsForm';
import { ItemProductCardForm } from './form/ItemProductCardForm';
import { ItemUnitChangeConfirm } from './form/ItemUnitChangeConfirm';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';

export function ItemFormModal(props: ItemFormModalProps) {
  const { isOpen, onClose, warehouses } = props;

  const {
    item,
    canEnterOpeningStock,
    categories,
    form,
    setForm,
    productYear,
    setProductYear,
    productCatPrefix,
    setProductCatPrefix,
    productTransferCode,
    setProductTransferCode,
    productDesignVar,
    setProductDesignVar,
    rawPrefix,
    setRawPrefix,
    rawNum,
    setRawNum,
    isSaving,
    unitChange,
    unitConfirmed,
    setUnitConfirmed,
    handleCategoryChange,
    handleReserveProductCode,
    handleReserveRawCode,
    productSerialReserved,
    reservesAsked,
    rawSerialReserved,
    handleImageChange,
    parseMultiValue,
    formatMultiValue,
    handleSubmit
  } = useItemForm(props);

  const close = useAskBeforeClose(onClose, [form, productYear, productCatPrefix, productTransferCode, productDesignVar, rawPrefix, rawNum, unitConfirmed, reservesAsked], { open: isOpen });
  if (!isOpen) return null;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-[80] animate-in fade-in">
      <DialogLayer onClose={close} disabled={isSaving} />
      <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        
        {/* Header */}
        <div className="p-4 border-b border-slate-200 flex justify-between items-center bg-slate-50 shrink-0">
          <h2 className="text-sm font-bold text-slate-800">
            {item ? 'ویرایش کالا' : (form.type === 'product' ? 'ثبت محصول نهایی جدید' : 'ثبت ماده اولیه / قطعه جدید')}
          </h2>
          <button aria-label="بستن" 
            type="button" 
            onClick={close} 
            className="text-slate-400 hover:text-slate-600 font-bold text-lg w-7 h-7 flex items-center justify-center rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
          >
            ×
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden">
          <div className="p-5 overflow-y-auto space-y-4 flex-1">
            <ItemBasicForm
              form={form}
              setForm={setForm}
              item={item}
              categories={categories}
              productYear={productYear}
              setProductYear={setProductYear}
              productCatPrefix={productCatPrefix}
              setProductCatPrefix={setProductCatPrefix}
              productTransferCode={productTransferCode}
              setProductTransferCode={setProductTransferCode}
              productDesignVar={productDesignVar}
              setProductDesignVar={setProductDesignVar}
              rawPrefix={rawPrefix}
              setRawPrefix={setRawPrefix}
              rawNum={rawNum}
              setRawNum={setRawNum}
              onCategoryChange={handleCategoryChange}
              onReserveProductCode={handleReserveProductCode}
              onReserveRawCode={handleReserveRawCode}
              productSerialReserved={productSerialReserved}
              rawSerialReserved={rawSerialReserved}
              unitNotice={unitChange && <ItemUnitChangeConfirm change={unitChange} confirmed={unitConfirmed} onConfirm={setUnitConfirmed} />}
            />

            {canEnterOpeningStock && (
              <ItemWarehouseStockForm
                warehouses={warehouses}
                form={form}
                setForm={setForm}
              />
            )}

            <ItemSpecificationsForm
              form={form}
              setForm={setForm}
              parseMultiValue={parseMultiValue}
              formatMultiValue={formatMultiValue}
              onImageChange={handleImageChange}
            />

            {form.type === 'product' && <ItemProductCardForm form={form} setForm={setForm} isNew={!item} />}
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-slate-200 flex justify-end gap-2.5 bg-slate-50 shrink-0">
            <button 
              type="button" 
              onClick={close} 
              className="px-4 py-2 border border-slate-300 rounded-xl hover:bg-slate-100 bg-white text-slate-700 text-xs font-bold transition-all cursor-pointer"
            >
              انصراف
            </button>
            <button 
              type="submit" 
              disabled={isSaving} 
              className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold disabled:opacity-50 text-xs shadow-md shadow-blue-600/20 transition-all cursor-pointer"
            >
              {isSaving ? 'در حال ثبت...' : 'ثبت و ذخیره'}
            </button>
          </div>
        </form>

      </div>
    </div>
  );
}

export default ItemFormModal;
