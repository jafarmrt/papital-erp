import { useMemo, useState, useId } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { X, FileText, CheckCircle2, AlertTriangle, ShoppingCart, UserCheck, Check, Ban, Loader2, PackageCheck, Truck, Layers } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { PurchaseRequisition, ProcurementOrder } from '../../types';
import { fetchJson } from '../../api';
import { formatPersianNumber, formatPersianDate, codeInText, formatPersianCode } from '../../utils';
import { CodeText } from '../common/CodeText';
import { deliverRequest } from '../../lib/transactions/donatedLines';
import { ConfirmWarehouseDeliveryModal } from './ConfirmWarehouseDeliveryModal';
import { PillBadge } from '../common/PillBadge';
import { useProcurementAccess } from '../../hooks/procurement/useProcurementAccess';
import { canOrderRequisition, requisitionRowRemaining } from '../../lib/procurement/requisitionFields';
import { INITIATOR_CANNOT_APPROVE, bulkDeliveryPlan, linkedDocumentLabel, requisitionActionButtons, requisitionActionsWithoutInstance, requisitionStage } from '../../lib/procurement/requisitionActions';
import { lineAmount, REQUISITION_QTY_SCALE, sumAmounts } from '../../lib/procurement/procurementNumbers';
import { PROCUREMENT_LIST_MAX_LIMIT } from '../../lib/procurement/procurementLists';
import { invalidateAfterProcurementChange, useProcurementListQuery, useRequisitionQuery, useRequisitionWorkflowActionsQuery } from '../../hooks/queries/useProcurementQueries';
import { REQUISITION_PRIORITY_DETAIL_BADGES, REQUISITION_PRIORITY_DETAIL_FALLBACK, REQUISITION_STATUS_BADGES, REQUISITION_STATUS_FALLBACK } from './requisitionBadges';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeLosing } from '../../hooks/useAskBeforeClose';

interface RequisitionDetailModalProps {
  isOpen: boolean;
  requisition: PurchaseRequisition;
  onClose: () => void;
  onOpenSplitOrder: (req: PurchaseRequisition) => void;
}

export function RequisitionDetailModal({
  isOpen,
  requisition: openedRequisition,
  onClose,
  onOpenSplitOrder
}: RequisitionDetailModalProps) {
  const fieldId = useId();
  const [comment, setComment] = useState('');
  const [isActing, setIsActing] = useState(false);
  const [deliveryModalOrder, setDeliveryModalOrder] = useState<ProcurementOrder | null>(null);
  const [bulkDeliveryOrders, setBulkDeliveryOrders] = useState<ProcurementOrder[] | null>(null);
  const [isSubmittingDelivery, setIsSubmittingDelivery] = useState(false);
  // v9.0.352 (TD-702، B10-15): هر دکمه با مجوز API خودش؛ پیش‌تر همه دکمه‌ها برای هر بیننده‌ای نشان داده می‌شد
  const access = useProcurementAccess();
  const queryClient = useQueryClient();
  // v10.2 package 11 part 5d (TD-1363): درخواست باز پس از هر تغییر تدارکات (مثلاً تحویل یک سفارش) دوباره خوانده می‌شود،
  // پس مقدار دریافت‌شده و وضعیتش تازه است؛ پیش‌تر پنجره تا بسته شدن همان ردیف میز را نشان می‌داد
  const requisition = useRequisitionQuery(openedRequisition, isOpen);
  // OBS-R2-39 (TD-992): مبلغ ریالی در واحد نمایش (ریال یا تومان)، نه «ریال» ثابت
  const rial = useRialDisplay();
  // OBS-R2-38 (TD-992): دکمه‌های اقدام از اقدام‌های مجاز گام جاری گردش کار برای همین کاربر، نه از وضعیت درخواست
  const workflowActions = useRequisitionWorkflowActionsQuery(requisition?.id, String(requisition?.status || ''), isOpen && access.canRunWorkflowAction);

  // OBS-R2-40 (TD-992): سفارش‌های درخواست با درخواست لغوپذیر خوانده می‌شوند و خطای خواندن نشان داده می‌شود؛ پیش‌تر خطا
  // بلعیده می‌شد و پنجره «هنوز فاکتور خریدی … صادر نشده است» نشان می‌داد
  const ordersQuery = useMemo(() => ({ requisitionId: requisition?.id, limit: PROCUREMENT_LIST_MAX_LIMIT }), [requisition?.id]);
  const ordersPage = useProcurementListQuery<ProcurementOrder>(isOpen && requisition?.id ? '/api/procurement/orders' : null, ordersQuery);
  const linkedOrders = ordersPage.rows;
  const isLoadingOrders = ordersPage.isLoading;

  // «صدور سفارش خرید» goes on to another window, so it asks like closing does
  const askFirst = useAskBeforeLosing(comment, isOpen);
  const close = () => askFirst(onClose);
  const openSplitOrder = () => { if (requisition) askFirst(() => onOpenSplitOrder(requisition)); };
  if (!isOpen) return null;

  const handleOpenDeliverSingleModal = (order: ProcurementOrder) => {
    setDeliveryModalOrder(order);
    setBulkDeliveryOrders(null);
  };

  // OBS-R2-38: بی سفارش باز، پیام؛ پیش‌تر وقتی همه سفارش‌ها تحویل شده بودند دکمه هیچ کاری نمی‌کرد
  const handleOpenDeliverBulkModal = () => {
    const plan = bulkDeliveryPlan(linkedOrders);
    if ('error' in plan) {
      toast.error(plan.error);
      return;
    }
    setDeliveryModalOrder(null);
    setBulkDeliveryOrders(plan.orders);
  };

  const handleConfirmDelivery = async (donatedItemIds: (orderId: number) => number[]) => {
    setIsSubmittingDelivery(true);
    // سفارش‌هایی که پیش از خطای یکی از آن‌ها تحویل شدند هم موجودی و اسناد را عوض کرده‌اند
    let delivered = 0;
    try {
      if (bulkDeliveryOrders && bulkDeliveryOrders.length > 0) {
        for (const ord of bulkDeliveryOrders) {
          await fetchJson(`/api/procurement/orders/${ord.id}/deliver`, deliverRequest(donatedItemIds(ord.id)));
          delivered += 1;
        }
        toast.success('کلیه سفارش‌های خرید با موفقیت به انبار تحویل گردید و موجودی کاردکس به‌روز شد.');
        setBulkDeliveryOrders(null);
        onClose();
      } else if (deliveryModalOrder) {
        const res = await fetchJson<{ success: boolean; message: string }>(`/api/procurement/orders/${deliveryModalOrder.id}/deliver`, deliverRequest(donatedItemIds(deliveryModalOrder.id)));
        delivered += 1;
        toast.success(res.message || 'سفارش خرید با موفقیت به انبار تحویل و رسید قطعی صادر شد.');
        setDeliveryModalOrder(null);
      }
    } catch (err: any) {
      toast.error(err.message || 'خطا در تحویل سفارش خرید به انبار');
    } finally {
      setIsSubmittingDelivery(false);
      if (delivered > 0) void invalidateAfterProcurementChange(queryClient, 'delivery');
    }
  };

  const handleWorkflowAction = async (actionKey: string) => {
    setIsActing(true);
    try {
      const res = await fetchJson<{ success: boolean; message?: string }>(`/api/procurement/requisitions/${requisition.id}/workflow-action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionKey, comment: comment.trim() })
      });

      toast.success(res.message || 'اقدام گردش کار با موفقیت انجام شد.');
      setComment('');
      void invalidateAfterProcurementChange(queryClient, 'workflow');
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'خطا در ثبت اقدام گردش کار');
    } finally {
      setIsActing(false);
    }
  };

  const items = Array.isArray(requisition.items) ? requisition.items : [];
  const totalRequested = sumAmounts(items, i => lineAmount(i.requestedQty, i.unitPriceEstimate));

  const statusStr = String(requisition.status || '');
  const stage = requisitionStage(statusStr);
  const isPendingStage = stage === 'approval';
  const isOrderedStage = stage === 'ordered';
  const isReceivedStage = stage === 'received';
  const isRejectedStage = stage === 'rejected';
  const isConsolidated = stage === 'consolidated';
  const canOrderThis = canOrderRequisition(requisition, access);
  // v11 phase 6.3a (review 3 of #406, U10): the initiator whom the approval step leaves out sees the split and order
  // buttons off with the reason, as on the desk row, instead of filling the split form and getting a refusal
  const splitBlocked = requisition.initiatorCannotApprove === true;
  const splitBlockedId = `${fieldId}-split-blocked`;
  const splitButtonState = {
    disabled: splitBlocked,
    title: splitBlocked ? INITIATOR_CANNOT_APPROVE : undefined,
    'aria-describedby': splitBlocked ? splitBlockedId : undefined,
  };
  // درخواست دریافت‌شده یا تجمیع‌شده اقدامی نمی‌گیرد (سرور رد می‌کند)
  const actionButtons = !access.canRunWorkflowAction || isReceivedStage || isConsolidated || workflowActions.status !== 'ready'
    ? []
    : workflowActions.data.hasInstance
      ? requisitionActionButtons(workflowActions.data.actions)
      : requisitionActionsWithoutInstance(statusStr, access.canApprove, splitBlocked);
  // تحویل در جریان همان سفارشی است که پنجره تأییدش باز است
  const deliveringOrderId = isSubmittingDelivery ? deliveryModalOrder?.id ?? null : null;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4 font-farsi">
      <DialogLayer onClose={close} />
      <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 animate-fadeIn">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/80 rounded-t-2xl">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center font-bold">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-black text-slate-900 text-base">
                  جزئیات درخواست خرید <CodeText value={requisition.code} />
                </h3>
                <PillBadge variants={REQUISITION_PRIORITY_DETAIL_BADGES} value={requisition.priority} fallback={REQUISITION_PRIORITY_DETAIL_FALLBACK} />
                <PillBadge variants={REQUISITION_STATUS_BADGES} value={requisition.status} fallback={REQUISITION_STATUS_FALLBACK} />
              </div>
              <p className="text-xs text-slate-500 mt-0.5">{requisition.title}</p>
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

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* 3-Stage Workflow Tracker */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5">
            <div className="text-xs font-bold text-slate-700 mb-2">
              گردش‌کار ۳ مرحله‌ای تدارکات:
            </div>
            <div className="grid grid-cols-3 gap-2">
              {/* Step 1 */}
              <div className={`p-2.5 rounded-xl border flex items-center gap-2 ${
                isPendingStage
                  ? 'bg-amber-100/70 border-amber-300 text-amber-950 font-black ring-2 ring-amber-400/30'
                  : (isOrderedStage || isReceivedStage)
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-white border-slate-200 text-slate-400'
              }`}>
                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${
                  isPendingStage
                    ? 'bg-amber-500 text-slate-950'
                    : (isOrderedStage || isReceivedStage)
                      ? 'bg-emerald-500 text-white'
                      : 'bg-slate-200 text-slate-600'
                }`}>
                  {(isOrderedStage || isReceivedStage) ? <Check className="w-3.5 h-3.5" /> : '۱'}
                </div>
                <div className="min-w-0">
                  <div className="text-xs truncate">۱. بررسی و تأیید</div>
                  <div className="text-[10px] text-slate-500 truncate">کنترل موجودی و تأیید خرید</div>
                </div>
              </div>

              {/* Step 2 */}
              <div className={`p-2.5 rounded-xl border flex items-center gap-2 ${
                isOrderedStage
                  ? 'bg-sky-100/70 border-sky-300 text-sky-950 font-black ring-2 ring-sky-400/30'
                  : isReceivedStage
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-white border-slate-200 text-slate-400'
              }`}>
                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${
                  isOrderedStage
                    ? 'bg-sky-600 text-white'
                    : isReceivedStage
                      ? 'bg-emerald-500 text-white'
                      : 'bg-slate-200 text-slate-600'
                }`}>
                  {isReceivedStage ? <Check className="w-3.5 h-3.5" /> : '۲'}
                </div>
                <div className="min-w-0">
                  <div className="text-xs truncate">۲. تأیید شده (در حال خرید)</div>
                  <div className="text-[10px] text-slate-500 truncate">سفارش‌گذاری با تامین‌کننده</div>
                </div>
              </div>

              {/* Step 3 */}
              <div className={`p-2.5 rounded-xl border flex items-center gap-2 ${
                isReceivedStage
                  ? 'bg-emerald-100/70 border-emerald-300 text-emerald-950 font-black ring-2 ring-emerald-400/30'
                  : 'bg-white border-slate-200 text-slate-400'
              }`}>
                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${
                  isReceivedStage
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 text-slate-600'
                }`}>
                  {isReceivedStage ? <Check className="w-3.5 h-3.5" /> : '۳'}
                </div>
                <div className="min-w-0">
                  <div className="text-xs truncate">۳. تحویل و ورود انبار</div>
                  <div className="text-[10px] text-slate-500 truncate">تکمیل خرید و ثبت در کاردکس</div>
                </div>
              </div>
            </div>
          </div>

          {/* Metadata Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 block mb-1">پروژه متناظر:</span>
              <span className="font-bold text-slate-900">
                {requisition.projectName ? `${requisition.projectName} (${codeInText(requisition.projectCode) || ''})` : 'فاقد پروژه (عمومی)'}
              </span>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 block mb-1">درخواست‌کننده:</span>
              <span className="font-bold text-slate-900">{requisition.requestedByName || 'نامشخص'}</span>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 block mb-1">تاریخ نیاز:</span>
              <span className="font-mono font-bold text-slate-900">{requisition.requiredDate ? formatPersianDate(requisition.requiredDate) : '---'}</span>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 block mb-1">برآورد کل هزینه:</span>
              <span className="font-mono font-black text-amber-700">{rial.amount(requisition.totalEstimatedAmount || totalRequested)}</span>
            </div>
          </div>

          {requisition.notes && (
            <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl text-xs text-amber-950">
              <span className="font-bold block mb-1">توضیحات و مشخصات فنی مورد نیاز:</span>
              <p className="leading-relaxed">{requisition.notes}</p>
            </div>
          )}

          {/* Items Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900 text-sm">اقلام درخواستی ({formatPersianNumber(items.length)} قلم)</span>
              <span className="text-xs text-slate-500">کنترل مقادیر سفارش‌گذاری و تامین‌شده</span>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="p-2.5 text-center w-12">ردیف</th>
                    <th className="p-2.5">نام و کد کالا</th>
                    <th className="p-2.5 text-center">واحد</th>
                    <th className="p-2.5 text-center">درخواستی</th>
                    <th className="p-2.5 text-center">سفارش‌شده</th>
                    <th className="p-2.5 text-center">مانده</th>
                    <th className="p-2.5 text-center">برآورد واحد ({rial.label})</th>
                    <th className="p-2.5 text-center">تامین‌کننده انتخابی</th>
                    <th className="p-2.5 text-center">اسناد صادره</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((row, idx) => {
                    const reqQty = Number(row.requestedQty || 0);
                    const ordQty = Number(row.orderedQty || 0);
                    // v10.0.252 (OBS-R2-37): مانده سرور؛ ردیف بسته‌شده «تکمیل»
                    const remQty = requisitionRowRemaining(row);

                    return (
                      <tr key={row.id || idx} className="hover:bg-slate-50/50">
                        <td className="p-2.5 text-center font-mono text-slate-500">{formatPersianNumber(idx + 1)}</td>
                        <td className="p-2.5">
                          <div className="font-bold text-slate-900">{row.itemName}</div>
                          <div className="text-[11px] text-slate-500 font-mono"><CodeText value={row.itemCode} fallback="فاقد کد" /></div>
                        </td>
                        <td className="p-2.5 text-center font-bold text-slate-700">{row.unit}</td>
                        <td className="p-2.5 text-center font-mono font-bold text-slate-900">{formatPersianNumber(reqQty, REQUISITION_QTY_SCALE)}</td>
                        <td className="p-2.5 text-center font-mono font-bold text-emerald-700">{formatPersianNumber(ordQty, REQUISITION_QTY_SCALE)}</td>
                        <td className="p-2.5 text-center font-mono font-bold text-amber-700">
                          {remQty > 0 ? (
                            <span className="px-2 py-0.5 bg-amber-100 text-amber-950 rounded">{formatPersianNumber(remQty, REQUISITION_QTY_SCALE)}</span>
                          ) : (
                            <span className="px-2 py-0.5 bg-emerald-100 text-emerald-950 rounded">تکمیل</span>
                          )}
                        </td>
                        <td className="p-2.5 text-center font-mono text-slate-700">
                          {rial.number(row.unitPriceEstimate || 0)}
                        </td>
                        <td className="p-2.5 text-center font-bold text-slate-800">
                          {row.targetSupplierName || '---'}
                        </td>
                        <td className="p-2.5 text-center">
                          {row.linkedDocumentIds && row.linkedDocumentIds.length > 0 ? (
                            <div className="flex items-center justify-center gap-1">
                              {row.linkedDocumentIds.map(docId => (
                                <span key={docId} className="px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded text-[10px] font-mono border border-blue-200">
                                  {linkedDocumentLabel(docId, linkedOrders, formatPersianNumber, formatPersianCode)}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-slate-500 text-[11px]">بدون سند</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Linked Invoices & Warehouse Receipts */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Truck className="w-4 h-4 text-sky-600" />
                <span className="font-bold text-slate-900 text-xs">
                  سفارش‌های خرید صادره و وضعیت تحویل انبار ({formatPersianNumber(linkedOrders.length)} سفارش)
                </span>
              </div>
              <span className="text-[11px] text-slate-500">تفکیک سفارش خرید بر اساس هر تامین‌کننده</span>
            </div>

            {ordersPage.error ? (
              <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between gap-2 text-xs text-rose-900">
                <span className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  {`سفارش‌های خرید این درخواست خوانده نشد: ${ordersPage.error}`}
                </span>
                <button type="button" onClick={() => ordersPage.reload?.()} className="px-3 py-1.5 bg-white border border-rose-300 hover:bg-rose-100 text-rose-800 font-bold rounded-lg cursor-pointer shrink-0">
                  تلاش دوباره
                </button>
              </div>
            ) : isLoadingOrders ? (
              <div className="p-4 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
                در حال بارگذاری اطلاعات سفارش‌های متناظر...
              </div>
            ) : linkedOrders.length === 0 ? (
              <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>هنوز سفارش خریدی برای این درخواست صادر نشده است.</span>
                </div>
                {canOrderThis && <button
                  type="button"
                  onClick={openSplitOrder}
                  {...splitButtonState}
                  className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer shrink-0 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-amber-500"
                >
                  <ShoppingCart className="w-3.5 h-3.5" />
                  صدور سفارش تامین‌کننده
                </button>}
              </div>
            ) : (
              <div className="space-y-2">
                {linkedOrders.map(order => {
                  const isDelivered = order.status === 'final';
                  const isDelivering = deliveringOrderId === order.id;

                  return (
                    <div
                      key={order.id}
                      className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isDelivered
                          ? 'bg-emerald-50/50 border-emerald-200'
                          : 'bg-white border-slate-200 shadow-2xs'
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          {/* v9.0.351 (TD-701): شماره و تاریخ سفارش از refNumber و date پاسخ سرور */}
                          <span className="font-mono font-bold text-xs text-slate-900">
                            سفارش خرید {formatPersianCode(order.refNumber)}
                          </span>
                          <span className="font-bold text-xs text-slate-700">
                            تامین‌کننده: {order.supplierName}
                          </span>
                          {order.date && (
                            <span className="text-[11px] text-slate-500 font-mono">
                              ({formatPersianDate(order.date)})
                            </span>
                          )}
                        </div>

                        <div className="text-[11px] text-slate-500 truncate">
                          اقلام:{' '}
                          {Array.isArray(order.items)
                            ? order.items
                                .map(i => `${i.itemName} (${formatPersianNumber(i.quantity, REQUISITION_QTY_SCALE)} ${i.unit || ''})`)
                                .join('، ')
                            : '---'}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        <span className="font-mono font-bold text-xs text-slate-900 ml-2">
                          {rial.money(order.totalAmount || 0, order.currency)}
                        </span>

                        {isDelivered ? (
                          <span className="px-2.5 py-1 bg-emerald-100 text-emerald-900 rounded-lg font-bold text-xs flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            تحویل انبار شده (رسید قطعی)
                          </span>
                        ) : access.canDeliver && (
                          <button
                            type="button"
                            disabled={isDelivering || isActing}
                            onClick={() => handleOpenDeliverSingleModal(order)}
                            className="px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-lg font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors disabled:opacity-50"
                          >
                            {isDelivering ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <PackageCheck className="w-3.5 h-3.5" />
                            )}
                            تأیید تحویل به انبار
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Workflow Action Section */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-amber-600" />
                <span className="font-bold text-slate-900 text-xs">اقدامات گردش کار تدارکات و تأییدها</span>
              </div>
              <span className="text-[11px] text-slate-500">بر اساس نقش و اختیارات سازمانی کاربر</span>
            </div>

            <div>
              <label htmlFor={`${fieldId}-comment`} className="block text-xs font-bold text-slate-700 mb-1">یادداشت / دستور اقدام تدارکاتی:</label>
              <input
                id={`${fieldId}-comment`}
                type="text"
                placeholder="مثلاً: استعلام قیمت از بازار انجام شد، قیمت توافقی به تأیید رسید"
                value={comment}
                onChange={e => setComment(e.target.value)}
                className="w-full p-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>

            {splitBlocked && canOrderThis && (
              <p id={splitBlockedId} className="text-[11px] text-slate-600 leading-snug">{INITIATOR_CANNOT_APPROVE}</p>
            )}
            {/* Transition Buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              {workflowActions.status === 'loading' && access.canRunWorkflowAction && !isReceivedStage && !isConsolidated && (
                <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  در حال خواندن اقدام‌های گردش کار...
                </span>
              )}
              {workflowActions.status === 'error' && access.canRunWorkflowAction && (
                <span className="text-[11px] text-rose-700 font-bold">{workflowActions.message}</span>
              )}
              {actionButtons.map(action => (
                <button
                  key={action.actionKey}
                  type="button"
                  disabled={isActing}
                  onClick={() => handleWorkflowAction(action.actionKey)}
                  className={action.tone === 'reject'
                    ? 'px-3.5 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs rounded-xl flex items-center gap-1.5 border border-rose-200 transition-all cursor-pointer disabled:opacity-50'
                    : 'px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs rounded-xl flex items-center gap-2 shadow-xs transition-all cursor-pointer disabled:opacity-50'}
                >
                  {action.tone === 'reject' ? <Ban className="w-4 h-4" /> : <Check className="w-4 h-4" />}
                  {action.label}
                </button>
              ))}

              {isPendingStage && canOrderThis && <button
                type="button"
                onClick={openSplitOrder}
                {...splitButtonState}
                className="px-3.5 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs rounded-xl flex items-center gap-1.5 shadow-xs transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-amber-500"
              >
                <ShoppingCart className="w-4 h-4" />
                تفکیک تأمین‌کننده و صدور سفارش خرید
              </button>}

              {/* If ordered (Stage 2) */}
              {isOrderedStage && (
                <>
                  {access.canDeliver && <button
                    type="button"
                    disabled={isActing || isLoadingOrders}
                    onClick={handleOpenDeliverBulkModal}
                    className="px-4 py-2.5 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-xl flex items-center gap-2 shadow-xs transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isActing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    تأیید خرید و تحویل کلیه اقلام به انبار
                  </button>}

                  {canOrderThis && <button
                    type="button"
                    onClick={openSplitOrder}
                    {...splitButtonState}
                    className="px-3.5 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs rounded-xl flex items-center gap-1.5 shadow-xs transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-amber-500"
                  >
                    <FileText className="w-4 h-4" />
                    مشاهده / ثبت سفارش تامین‌کننده
                  </button>}
                </>
              )}

              {/* If received (Stage 3) */}
              {isReceivedStage && (
                <div className="w-full p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  این سفارش با موفقیت خریداری و تحویل انبار شده است و گردش‌کار آن تکمیل است.
                </div>
              )}

              {/* v9.0.349 (TD-694): consolidated into another requisition; closed, no action */}
              {isConsolidated && (
                <div className="w-full p-3 bg-violet-50 border border-violet-200 rounded-xl text-xs text-violet-900 font-bold flex items-center gap-2">
                  <Layers className="w-4 h-4 text-violet-600 shrink-0" />
                  {requisition.consolidatedIntoCode
                    ? `این درخواست در درخواست تجمیعی ${codeInText(requisition.consolidatedIntoCode)} آمده و بسته است؛ کار را با همان درخواست ادامه دهید.`
                    : 'این درخواست در درخواست تجمیعی دیگری آمده و بسته است.'}
                </div>
              )}

              {/* If rejected */}
              {isRejectedStage && (
                <div className="w-full flex items-center justify-between p-3 bg-rose-50 border border-rose-200 rounded-xl">
                  <div className="flex items-center gap-2 text-xs text-rose-900 font-bold">
                    <Ban className="w-4 h-4 text-rose-600 shrink-0" />
                    این درخواست خرید رد شده یا لغو گردیده است.
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 flex items-center justify-between bg-slate-50/50 rounded-b-2xl">
          <span className="text-xs text-slate-500">
            شناسه داخلی: #{formatPersianCode(requisition.id)} | آخرین به‌روزرسانی: {requisition.updatedAt ? formatPersianDate(requisition.updatedAt) : '---'}
          </span>
          <button
            type="button"
            onClick={close}
            className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs rounded-xl transition-colors cursor-pointer"
          >
            بستن
          </button>
        </div>
      </div>

      {/* Warehouse Delivery Confirmation Modal */}
      {(deliveryModalOrder || (bulkDeliveryOrders && bulkDeliveryOrders.length > 0)) && (
        <ConfirmWarehouseDeliveryModal
          isOpen={true}
          order={deliveryModalOrder}
          bulkOrders={bulkDeliveryOrders || undefined}
          isSubmitting={isSubmittingDelivery}
          onClose={() => {
            setDeliveryModalOrder(null);
            setBulkDeliveryOrders(null);
          }}
          onConfirm={handleConfirmDelivery}
        />
      )}
    </div>
  );
}
