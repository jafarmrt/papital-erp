import React , { useState, useMemo, useEffect } from 'react';
import { ShoppingCart, FileText, CheckCircle2, AlertCircle, X, Loader2, Check } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { ProductionProject, PurchaseListItem, Item } from '../../types';
import { fetchJson } from '../../api';
import { errorMessageOf, formatPersianNumber, formatPersianPrice, getTodayIsoDate, codeInText, toPersianDigits, formatPersianCode } from '../../utils';
import { CodeText } from '../common/CodeText';
import { useSupplierSelectOptions } from '../../hooks/useEntitySelectors';
import { useWarehousesQuery } from '../../hooks/queries/useSettingsQueries';
import { useHasAnyPermission } from '../../contexts/AuthContext';
import {
  DIRECT_ORDER_PERMISSIONS, draftOrderBody, projectRequisitionBody, supplierPickOptions, type PartyRow, type ProjectOrderLine, type RequisitionPriority,
} from '../../lib/projects/projectPurchaseOrder';
import { RequisitionHeaderFields } from '../procurement/RequisitionHeaderFields';
import { ProjectDirectOrderFields } from './ProjectDirectOrderFields';
import { FinancialAmountInput } from '../common/FinancialAmountInput';
import { findProjectItemMatch } from '../../lib/projects/projectItemMatch';
import { MATERIAL_QTY_PLACES } from '../../lib/projects/materialQuantity';
import { quantityInUnit, sameUnit } from '../../lib/units/standardUnits';
import { purchaseQtyInUnit, purchaseQtyOf } from './projectPurchaseList';
import { SearchableSelect } from '../SearchableSelect';
import { DecimalInput } from '../common/DecimalInput';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { DonatedLineTick } from '../common/DonatedLineTick';
import { unsaidFreeLineError } from '../../lib/transactions/donatedLines';

interface CreatePurchaseOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: ProductionProject;
  purchaseList: PurchaseListItem[];
  warehouseItems: Item[];
  onOrderCreated: (createdDoc: any, orderedItemIds: string[]) => void;
}

interface OrderItemRow {
  id: string; // PurchaseListItem id
  itemCode?: string;
  itemName: string;
  matchedItemId: number | null;
  matchedItemName: string;
  /** in `unit`; null while the project's need can't be turned into the item's unit, so the buyer types it */
  quantity: number | null;
  /** the stock item's unit once an item is chosen: an order is always written in it */
  unit: string;
  /** the project's need in the unit the material is written in, when that is another unit */
  needText: string;
  /** the size of the two units, when the row's stored conversion says something else */
  rateWarning: string;
  unitPrice: number;
  donated?: boolean;
  isSelected: boolean;
}

/** v12 full review, package 5: the order's quantity and unit of a purchase line for the stock item it is bought as */
function orderQuantity(line: PurchaseListItem, item: Item | undefined): Pick<OrderItemRow, 'quantity' | 'unit' | 'needText' | 'rateWarning'> {
  const need = purchaseQtyOf(line);
  const itemUnit = String(item?.unit ?? '').trim() || need.unit;
  const own = { qty: line.toPurchaseQty, unit: line.unit };
  const quantity = purchaseQtyInUnit(line, itemUnit) || null;
  const bySize = quantityInUnit(own.qty, own.unit, itemUnit);
  const contradicts = quantity !== null && bySize !== null && Math.abs(bySize - quantity) > Math.max(0.001, bySize * 0.01);
  const amount = (qty: number, unit: string) => `${formatPersianNumber(qty, MATERIAL_QTY_PLACES)} ${unit}`;
  return {
    quantity,
    rateWarning: contradicts ? `ضریب تبدیل این ردیف درست نیست: ${amount(own.qty, own.unit)} برابر ${amount(bySize, itemUnit)} است. مقدار خرید را اصلاح کنید.` : '',
    unit: itemUnit,
    needText: sameUnit(own.unit, itemUnit) ? '' : amount(own.qty, own.unit),
  };
}

export function CreatePurchaseOrderModal({
  isOpen,
  onClose,
  project,
  purchaseList,
  warehouseItems,
  onOrderCreated
}: CreatePurchaseOrderModalProps) {
  const [orderMode, setOrderMode] = useState<'requisition' | 'direct_document'>('requisition');
  const [priority, setPriority] = useState<RequisitionPriority>('normal');
  // v9.0.420 (TD-764): تاریخ نیاز ISO است و با تقویم شمسی انتخاب می‌شود (پیش‌تر متن آزاد با نمونه 1405/01/01)
  const [orderDate, setOrderDate] = useState<string>(() => getTodayIsoDate());
  const [supplierId, setSupplierId] = useState('');
  const [targetWarehouse, setTargetWarehouse] = useState('');
  const [notes, setNotes] = useState(
    `کسری‌های مواد اولیه پروژه ${project.project_code || project.title}`
  );
  const [title, setTitle] = useState(`کسری مواد پروژه ${project.project_code || project.title}`.trim());
  const [isSubmitting, setIsSubmitting] = useState(false);
  // v9.0.416 (TD-745، ت۸ ب): تأمین‌کننده با شناسه و انبار مقصد با کد، هر دو از فهرست
  const { suppliers, serverSearchUrl: supplierSearchUrl } = useSupplierSelectOptions();
  const supplierOptions = useMemo(() => supplierPickOptions(Array.isArray(suppliers) ? suppliers : []), [suppliers]);
  // v11 phase 6.1ch (C13): a supplier chosen from the server's matches (the cut party list lacks it)
  const [pickedSupplier, setPickedSupplier] = useState<PartyRow | null>(null);
  const chosenSupplierOption = supplierOptions.find(o => o.value === supplierId)
    ?? (pickedSupplier && String(pickedSupplier.id) === supplierId ? supplierPickOptions([pickedSupplier])[0] : undefined);
  const { data: warehouses = [] } = useWarehousesQuery();
  useEffect(() => {
    if (!targetWarehouse && warehouses.length > 0) setTargetWarehouse(warehouses[0].code);
  }, [warehouses, targetWarehouse]);
  // سفارش مستقیم فقط برای کسی که درخواست را ثبت، تأیید و سفارش می‌کند؛ دیگران فقط درخواست خرید می‌فرستند
  const mayCreateRequisition = useHasAnyPermission(DIRECT_ORDER_PERMISSIONS.requisition);
  const mayOrder = useHasAnyPermission(DIRECT_ORDER_PERMISSIONS.order);
  const mayApprove = useHasAnyPermission(DIRECT_ORDER_PERMISSIONS.approve);
  const canOrderDirect = mayCreateRequisition && mayOrder && mayApprove;
  const mode = canOrderDirect ? orderMode : 'requisition';

  // Filter items that actually have shortfalls
  const initialRows = useMemo(() => {
    return purchaseList.filter(line => purchaseQtyOf(line).qty > 0).map((item): OrderItemRow => {
      // Find matching item in warehouseItems
      const matched = findProjectItemMatch({ code: item.itemCode, name: item.itemName }, warehouseItems);

      const ordered = orderQuantity(item, matched);

      const price = (matched as any)?.purchase_price || (matched as any)?.unit_price || matched?.weightedAverageCost || matched?.weighted_average_cost || 0;

      return {
        id: item.id,
        itemCode: item.itemCode || matched?.code || '',
        itemName: item.itemName,
        matchedItemId: matched ? matched.id : null,
        matchedItemName: matched ? matched.name : '',
        ...ordered,
        unitPrice: price,
        isSelected: !!matched && ordered.quantity !== null // Auto-select if matched in warehouse catalog
      };
    });
  }, [purchaseList, warehouseItems]);

  const [orderRows, setOrderRows] = useState<OrderItemRow[]>(initialRows);

  // Sync state if initialRows changes
  React.useEffect(() => {
    setOrderRows(initialRows);
  }, [initialRows]);

  const close = useAskBeforeClose(onClose, { orderMode, priority, orderDate, supplierId, targetWarehouse, notes, title, orderRows }, { open: isOpen });
  if (!isOpen) return null;

  const handleToggleSelect = (index: number) => {
    setOrderRows(prev => prev.map((r, i) => i === index ? { ...r, isSelected: !r.isSelected } : r));
  };

  const handleSelectAll = (select: boolean) => {
    setOrderRows(prev => prev.map(r => ({ ...r, isSelected: r.matchedItemId && r.quantity !== null ? select : false })));
  };

  const handleUpdateRow = (index: number, field: keyof OrderItemRow, value: any) => {
    setOrderRows(prev => prev.map((r, i) => i === index ? { ...r, [field]: value } : r));
  };

  const handleAssignWarehouseItem = (index: number, itemId: number) => {
    const selectedItem = warehouseItems.find(w => w.id === itemId);
    if (!selectedItem) return;

    setOrderRows(prev => prev.map((r, i) => {
      if (i !== index) return r;
      const line = purchaseList.find(l => l.id === r.id);
      const ordered = line ? orderQuantity(line, selectedItem) : { quantity: null, unit: selectedItem.unit, needText: '', rateWarning: '' };
      return {
        ...r,
        ...ordered,
        matchedItemId: selectedItem.id,
        matchedItemName: selectedItem.name,
        itemCode: selectedItem.code,
        unitPrice: (selectedItem as any)?.purchase_price || (selectedItem as any)?.unit_price || selectedItem.weightedAverageCost || selectedItem.weighted_average_cost || r.unitPrice,
        isSelected: ordered.quantity !== null
      };
    }));
  };

  const selectedRows = orderRows.filter(r => r.isSelected && r.matchedItemId);
  const totalEstimatedCost = selectedRows.reduce((sum, r) => sum + ((r.quantity ?? 0) * r.unitPrice), 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedRows.length === 0) {
      toast.error('لطفاً حداقل یک قلم کالای دارای شناسه انبار را برای خرید انتخاب کنید.');
      return;
    }
    const withoutQuantity = selectedRows.find(r => !(Number(r.quantity) > 0));
    if (withoutQuantity) {
      toast.error(`مقدار خرید «${withoutQuantity.itemName}» را به ${withoutQuantity.unit} بنویسید.`);
      return;
    }
    if (mode === 'requisition' && !title.trim()) {
      toast.error('عنوان درخواست خرید را بنویسید.');
      return;
    }

    const supplier = chosenSupplierOption?.supplier;
    if (mode === 'direct_document' && !supplier) {
      toast.error('تأمین‌کننده سفارش را از فهرست انتخاب کنید.');
      return;
    }
    if (mode === 'direct_document' && !targetWarehouse) {
      toast.error('انبار مقصد سفارش را از فهرست انتخاب کنید.');
      return;
    }
    const freeLineError = mode === 'direct_document' ? unsaidFreeLineError(selectedRows) : null;
    if (freeLineError) {
      toast.error(freeLineError);
      return;
    }

    setIsSubmitting(true);
    const lines: ProjectOrderLine[] = selectedRows.map(r => ({
      itemId: r.matchedItemId!,
      itemCode: r.itemCode || '',
      itemName: r.matchedItemName || r.itemName,
      unit: r.unit,
      quantity: Number(r.quantity),
      unitPrice: Number(r.unitPrice || 0),
      donated: r.donated,
    }));
    const orderedIds = selectedRows.map(r => r.id);
    const projectLabel = project.project_code || project.title;
    try {
      // درخواست خرید پروژه در کارتابل تدارکات و گردش کار آن؛ در سفارش مستقیم همان درخواست بی‌درنگ سفارش داده می‌شود
      const res = await fetchJson<{ success: boolean; data?: any; message?: string }>('/api/procurement/requisitions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(projectRequisitionBody(project.id, lines, {
          title: mode === 'direct_document' ? `سفارش مستقیم مواد پروژه ${projectLabel}`.trim() : title.trim(),
          priority,
          requiredDate: orderDate || getTodayIsoDate(),
          notes: notes.trim(),
        })),
      });
      const prData = res?.data || res;

      if (mode === 'requisition') {
        toast.success(`درخواست خرید ${codeInText(prData.code) || ''} در کارتابل مسئول خرید و تدارکات ثبت و وارد گردش کار شد.`);
        onOrderCreated(prData, orderedIds);
        onClose();
        return;
      }

      try {
        const converted = await fetchJson<{ data?: { createdDocuments?: Array<{ refNumber?: string; ref_number?: string }> } }>(
          `/api/procurement/requisitions/${prData.id}/convert-to-orders`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(draftOrderBody(lines, supplier!, targetWarehouse, notes.trim())),
          },
        );
        const order = converted?.data?.createdDocuments?.[0];
        const orderRef = formatPersianCode(order?.refNumber || order?.ref_number);
        toast.success(
          `سفارش خرید پیش‌نویس ${orderRef} برای ${supplier!.name} از درخواست ${codeInText(prData.code) || ''} صادر شد؛ کالا با «تحویل به انبار» در تدارکات وارد انبار می‌شود.`,
        );
      } catch (orderErr: unknown) {
        // درخواست ثبت شده است و در کارتابل تدارکات می‌ماند؛ فقط سفارش صادر نشد
        toast.error(`درخواست خرید ${codeInText(prData.code) || ''} ثبت شد ولی سفارش صادر نشد: ${errorMessageOf(orderErr)} سفارش را از کارتابل تدارکات صادر کنید.`);
      }
      onOrderCreated(prData, orderedIds);
      onClose();
    } catch (err: unknown) {
      toast.error(errorMessageOf(err) || 'خطا در ثبت درخواست یا سفارش خرید');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 font-farsi">
      <DialogLayer onClose={close} disabled={isSubmitting} />
      <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 animate-fadeIn">
        {/* Modal Header */}
        <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70 rounded-t-2xl">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center font-bold">
              <ShoppingCart className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                خرید کسری‌های پروژه
                <span className="px-2.5 py-0.5 bg-amber-100 text-amber-900 rounded-lg text-xs font-mono font-bold">
                  <CodeText value={project.project_code} fallback={project.title} />
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                تبدیل خودکار لیست کسری‌های تأمین قطعات به سند رسمی خرید در سیستم تدارکات و انبارداری
              </p>
            </div>
          </div>
          <button aria-label="بستن"
            type="button"
            onClick={close}
            className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Form Content */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Mode Selector Tabs: سفارش مستقیم فقط برای دارنده هر سه مجوز (TD-745) */}
          {canOrderDirect && (
            <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setOrderMode('requisition')}
                className={`flex-1 py-2.5 px-3 rounded-lg font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  mode === 'requisition'
                    ? 'bg-amber-500 text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="w-4 h-4" />
                ارسال درخواست خرید به کارتابل تدارکات (استاندارد گردش کار سازمانی)
              </button>
              <button
                type="button"
                onClick={() => setOrderMode('direct_document')}
                className={`flex-1 py-2.5 px-3 rounded-lg font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  mode === 'direct_document'
                    ? 'bg-amber-500 text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShoppingCart className="w-4 h-4" />
                سفارش خرید پیش‌نویس به تأمین‌کننده (سریع)
              </button>
            </div>
          )}

          {/* Settings / Meta based on Mode */}
          {mode === 'requisition' ? (
            <div className="space-y-2">
              {/* v11 phase 6.3p (U9): the same requisition fields and words as the procurement desk and the reorder page */}
              <RequisitionHeaderFields
                title={title}
                onTitleChange={setTitle}
                priority={priority}
                onPriorityChange={setPriority}
                requiredDate={orderDate}
                onRequiredDateChange={setOrderDate}
                notes={notes}
                onNotesChange={setNotes}
              />
              <p className="text-[11px] text-amber-800 bg-amber-100/60 p-2.5 rounded-lg">
                💡 این درخواست در کارتابل مسئول خرید و تدارکات ثبت می‌شود و پس از استعلام قیمت و تأیید، سفارش خرید و سپس رسید انبار می‌گیرد.
              </p>
            </div>
          ) : (
            <ProjectDirectOrderFields
              supplierId={supplierId}
              onSupplierChange={(id, picked) => {
                setSupplierId(id);
                setPickedSupplier(picked && String(picked.id) === id ? picked : null);
              }}
              supplierSearchUrl={supplierSearchUrl}
              supplierLabel={chosenSupplierOption?.supplier.name}
              supplierOptions={supplierOptions}
              warehouses={warehouses}
              targetWarehouse={targetWarehouse}
              onWarehouseChange={setTargetWarehouse}
              requiredDate={orderDate}
              onRequiredDateChange={setOrderDate}
              notes={notes}
              onNotesChange={setNotes}
            />
          )}

          {/* Items Table Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-800 text-sm">اقلام کسری ({toPersianDigits(orderRows.length)} مورد کسری)</span>
                <span className="text-xs text-slate-500">
                  ({toPersianDigits(selectedRows.length)} قلم انتخاب شده)
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => handleSelectAll(true)}
                  className="px-2.5 py-1 text-blue-700 hover:bg-blue-50 rounded-md font-bold transition-colors cursor-pointer"
                >
                  انتخاب همه
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => handleSelectAll(false)}
                  className="px-2.5 py-1 text-slate-600 hover:bg-slate-100 rounded-md font-bold transition-colors cursor-pointer"
                >
                  لغو انتخاب‌ها
                </button>
              </div>
            </div>

            {orderRows.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 border border-slate-200 rounded-xl text-slate-500 text-xs">
                هیچ کالایی با مقدار کسری خرید در این پروژه یافت نشد.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-72 overflow-y-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-800 text-white font-bold sticky top-0 z-10">
                    <tr>
                      <th className="p-2.5 text-center w-12">انتخاب</th>
                      <th className="p-2.5">عنوان قلم نیازمندی</th>
                      <th className="p-2.5">تطبیق با فهرست کالا</th>
                      <th className="p-2.5 text-center">مقدار کسری</th>
                      <th className="p-2.5 text-center">قیمت واحد تخمینی</th>
                      <th className="p-2.5 text-center">مبلغ کل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {orderRows.map((row, idx) => (
                      <tr 
                        key={row.id || idx} 
                        className={`hover:bg-slate-50/80 transition-colors ${row.isSelected ? 'bg-amber-50/40' : ''}`}
                      >
                        <td className="p-2.5 text-center">
                          <input aria-label={`انتخاب ${row.itemName}`}
                            type="checkbox"
                            checked={row.isSelected}
                            disabled={!row.matchedItemId}
                            onChange={() => handleToggleSelect(idx)}
                            className="w-4 h-4 text-amber-600 rounded-md border-slate-300 focus:ring-amber-500 cursor-pointer disabled:opacity-40"
                          />
                        </td>
                        <td className="p-2.5">
                          <div className="font-bold text-slate-900">{row.itemName}</div>
                          {row.itemCode && (
                            <div className="font-mono text-[10px] text-slate-500">کد: <CodeText value={row.itemCode} /></div>
                          )}
                        </td>
                        <td className="p-2.5">
                          {row.matchedItemId ? (
                            <div className="flex items-center gap-1.5 text-emerald-700 font-bold">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate max-w-[180px]" title={row.matchedItemName}>
                                {row.matchedItemName}
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              {/* v9.0.423 (TD-767): فهرست جست‌وجوپذیر به جای select بومی روی همه کالاهای انبار */}
                              <SearchableSelect ariaLabel="کالای انبار"
                                className="min-w-[180px]"
                                value=""
                                onChange={value => { if (value) handleAssignWarehouseItem(idx, Number(value)); }}
                                options={warehouseItems.map(w => ({ value: w.id, label: `${w.name} (${codeInText(w.code)})` }))}
                                placeholder="انتخاب کالای انبار"
                              />
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-center">
                          <div className="flex items-center justify-center gap-1">
                            <DecimalInput
                              min="0.0001"
                              step="any"
                              aria-label={`مقدار خرید ${row.itemName}`}
                              value={row.quantity}
                              onValueChange={(v) => handleUpdateRow(idx, 'quantity', v === '' ? null : Number(v))}
                              className="w-20 p-1 border border-slate-300 rounded text-center font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
                            />
                            <span className="text-slate-600">{row.unit}</span>
                          </div>
                          {row.needText && (
                            <p className={`mt-1 text-[11px] ${row.quantity === null ? 'font-bold text-rose-700' : 'text-slate-500'}`}>
                              نیاز پروژه {row.needText} است{row.quantity === null ? `؛ مقدار خرید را به ${row.unit} بنویسید` : ''}
                            </p>
                          )}
                          {row.rateWarning && <p role="alert" className="mt-1 text-xs font-bold text-rose-700">{row.rateWarning}</p>}
                        </td>
                        <td className="p-2.5 text-center">
                          <FinancialAmountInput
                            value={row.unitPrice}
                            onChange={val => handleUpdateRow(idx, 'unitPrice', val)}
                            currency="IRR"
                            variant="table"
                            placeholder="۰"
                            className="w-28 mx-auto"
                            containerClassName="w-full border border-slate-300 rounded focus-within:ring-1 focus-within:ring-amber-500"
                            inputClassName="p-1 text-center font-mono text-slate-900"
                          />
                          {mode === 'direct_document' && row.isSelected && (
                            <DonatedLineTick line={row} onChange={donated => handleUpdateRow(idx, 'donated', donated)} />
                          )}
                        </td>
                        <td className="p-2.5 text-center font-mono font-bold text-slate-900">
                          {formatPersianPrice((row.quantity ?? 0) * row.unitPrice)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Summary Banner */}
          <div className="flex items-center justify-between p-3.5 bg-amber-50/80 border border-amber-200 rounded-xl text-xs">
            <div className="flex items-center gap-2 text-amber-900">
              <span className="font-bold">مجموع اقلام انتخابی:</span>
              <span className="px-2 py-0.5 bg-amber-200 text-amber-950 font-bold rounded-md font-mono">
                {toPersianDigits(selectedRows.length)} قلم
              </span>
            </div>
            <div className="flex items-center gap-2 text-amber-950">
              <span className="font-bold">برآورد کل هزینه خرید:</span>
              <span className="text-sm font-black font-mono text-slate-900">
                {formatPersianPrice(totalEstimatedCost)}
              </span>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={close}
              className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-bold text-xs transition-colors cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={isSubmitting || selectedRows.length === 0}
              className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-black text-xs rounded-xl flex items-center gap-2 transition-all shadow-md cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  در حال ثبت...
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  {mode === 'requisition' ? 'ثبت و ارسال درخواست به کارتابل تدارکات' : 'صدور سفارش خرید پیش‌نویس'}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
