import React, { useState } from 'react';
import { PackageCheck, Warehouse, FileText, CheckCircle2, X, Loader2, Building2 } from 'lucide-react';
import { formatPersianNumber, formatPersianDate, formatPersianCode } from '../../utils';
import { CodeText } from '../common/CodeText';
import { REQUISITION_QTY_SCALE, amountsByCurrency } from '../../lib/procurement/procurementNumbers';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { DialogLayer } from '../common/DialogLayer';
import { unsaidFreeLinesOf } from '../../lib/transactions/donatedLines';

/**
 * v9.0.351 (TD-701، B10-14): سفارش همان شکلی است که `GET /procurement/orders` برمی‌گرداند و تأمین‌کننده از `supplierName`
 * می‌آید. پیش‌تر `buyerName` خوانده می‌شد که سرور نمی‌فرستد، و تأیید تحویل به‌جای تأمین‌کننده سفارش «تامین‌کننده
 * تدارکات» نشان می‌داد.
 */
export interface ConfirmWarehouseDeliveryModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** v12: for each order, the items the user confirmed as donated goods in this window */
  onConfirm: (donatedItemIds: (orderId: number) => number[]) => Promise<void> | void;
  isSubmitting: boolean;
  order: {
    id: number;
    refNumber?: string | null;
    supplierName?: string | null;
    location?: string | null;
    /** نام انبار مقصد که سرور کنار کدش می‌فرستد (v10.0.61، TD-1131) */
    locationName?: string | null;
    totalAmount?: number | null;
    /** of an order in another currency than rial */
    currency?: string | null;
    itemsCount?: number | null;
    date?: string | null;
    projectName?: string | null;
    items?: Array<{
      itemId: number;
      itemName?: string | null;
      itemCode?: string | null;
      quantity: number;
      unitPrice?: number | null;
      donated?: boolean;
      unit?: string | null;
    }>;
  } | null;
  bulkOrders?: Array<{
    id: number;
    refNumber?: string | null;
    supplierName?: string | null;
    totalAmount?: number | null;
    /** of an order in another currency than rial */
    currency?: string | null;
    items?: Array<{ itemId: number; itemName?: string | null; itemCode?: string | null; unitPrice?: number | null; donated?: boolean }>;
  }>;
}

export const ConfirmWarehouseDeliveryModal: React.FC<ConfirmWarehouseDeliveryModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  isSubmitting,
  order,
  bulkOrders
}) => {
  // OBS-R2-39 (TD-992): مبلغ ریالی در واحد نمایش (ریال یا تومان)، نه «ریال» ثابت
  const rial = useRialDisplay();
  const [confirmedFree, setConfirmedFree] = useState<ReadonlySet<string>>(new Set());
  if (!isOpen) return null;

  const isBulk = Array.isArray(bulkOrders) && bulkOrders.length > 0;
  const bulkTotals = isBulk ? amountsByCurrency(bulkOrders, o => o.totalAmount) : [];
  // v12: a line without a price that its order does not call donated enters stock only when the user says so here
  const freeLines = unsaidFreeLinesOf(isBulk ? bulkOrders : order ? [order] : []);
  const freeKey = (line: { orderId: number; itemId: number }) => `${line.orderId}-${line.itemId}`;
  const allConfirmed = freeLines.every(line => confirmedFree.has(freeKey(line)));
  const orderRefOf = (orderId: number) => formatPersianCode(bulkOrders?.find(o => o.id === orderId)?.refNumber);
  const toggleFree = (key: string, checked: boolean) => setConfirmedFree(prev => {
    const next = new Set(prev);
    if (checked) next.add(key); else next.delete(key);
    return next;
  });
  const donatedItemIds = (orderId: number) => freeLines.filter(line => line.orderId === orderId && confirmedFree.has(freeKey(line))).map(line => line.itemId);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fadeIn">
      <div 
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden flex flex-col max-h-[90vh]"
        role="dialog"
        aria-modal="true"
      >
        <DialogLayer onClose={onClose} disabled={isSubmitting} />
        {/* Header */}
        <div className="p-4 bg-gradient-to-r from-emerald-600 to-teal-700 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-white/15 rounded-xl">
              <PackageCheck className="w-5 h-5 text-emerald-100" />
            </div>
            <div>
              <h3 className="font-black text-sm">
                {isBulk ? 'تأیید و تحویل تجمیعی سفارش‌ها به انبار' : 'تأیید تحویل سفارش خرید به انبار'}
              </h3>
              <p className="text-[11px] text-emerald-100 mt-0.5">
                {isBulk 
                  ? `تحویل همزمان ${formatPersianNumber(bulkOrders.length)} سفارش خرید تامین‌کننده`
                  : `سفارش شماره ${formatPersianCode(order?.refNumber) || 'سفارش'} - صدور رسید قطعی انبار`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
            title="بستن پنجره"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-5 space-y-4 overflow-y-auto text-xs text-slate-700">
          {/* Order Summary Card */}
          {!isBulk && order && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-bold text-slate-800">
                  <FileText className="w-4 h-4 text-emerald-600" />
                  <span>شماره سفارش:</span>
                  <span className="font-mono text-emerald-700 font-black">{formatPersianCode(order.refNumber)}</span>
                </div>
                {order.date && (
                  <span className="text-[11px] text-slate-500 font-mono">تاریخ: {formatPersianDate(order.date)}</span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/80 text-[11px]">
                <div>
                  <span className="text-slate-500 block">تامین‌کننده / فروشنده:</span>
                  <span className="font-bold text-slate-800 flex items-center gap-1 mt-0.5">
                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                    {order.supplierName || '---'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">انبار مقصد ورود:</span>
                  <span className="font-bold text-emerald-800 flex items-center gap-1 mt-0.5">
                    <Warehouse className="w-3.5 h-3.5 text-emerald-600" />
                    {order.locationName || order.location || 'انبار اصلی'}
                  </span>
                </div>
                {order.projectName && (
                  <div>
                    <span className="text-slate-500 block">پروژه تخصیص‌یافته:</span>
                    <span className="font-bold text-slate-800 mt-0.5 block">{order.projectName}</span>
                  </div>
                )}
                <div>
                  <span className="text-slate-500 block">مبلغ کل سفارش:</span>
                  <span className="font-bold font-mono text-amber-800 text-xs mt-0.5 block">
                    {rial.money(order.totalAmount || 0, order.currency)}
                  </span>
                </div>
              </div>

              {/* Items preview if available */}
              {Array.isArray(order.items) && order.items.length > 0 && (
                <div className="pt-2 border-t border-slate-200/80">
                  <span className="text-slate-500 block mb-1">اقلام تحویلی ({formatPersianNumber(order.items.length)} قلم):</span>
                  <div className="max-h-24 overflow-y-auto space-y-1 bg-white p-2 rounded-lg border border-slate-100 text-[11px]">
                    {order.items.map((it, i) => (
                      <div key={i} className="flex justify-between items-center text-slate-700">
                        <span className="truncate max-w-[240px] font-medium">{it.itemName || <CodeText value={it.itemCode} />}</span>
                        <span className="font-mono font-bold text-emerald-700">
                          {formatPersianNumber(it.quantity, REQUISITION_QTY_SCALE)} {it.unit || 'عدد'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Bulk Orders Summary */}
          {isBulk && bulkOrders && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                <span>فهرست سفارش‌های آماده تحویل:</span>
                <span className="text-emerald-700">{formatPersianNumber(bulkOrders.length)} سفارش خرید</span>
              </div>
              <div className="max-h-32 overflow-y-auto space-y-1 bg-white p-2 rounded-lg border border-slate-100 text-[11px]">
                {bulkOrders.map(bo => (
                  <div key={bo.id} className="flex justify-between items-center py-0.5 border-b border-slate-50 last:border-0">
                    <span className="font-mono font-bold text-slate-800">{formatPersianCode(bo.refNumber)}</span>
                    <span className="text-slate-600 truncate max-w-[140px]">{bo.supplierName}</span>
                    <span className="font-mono font-black text-amber-800">{rial.money(bo.totalAmount || 0, bo.currency)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between items-center pt-1 font-bold text-xs text-slate-800">
                <span>مجموع مبالغ:</span>
                <span className="font-mono font-black text-amber-800">{bulkTotals.map(t => rial.money(t.amount, t.currency)).join(' و ')}</span>
              </div>
            </div>
          )}

          {freeLines.length > 0 && (
            <fieldset className="p-3 bg-amber-50 border border-amber-300 rounded-xl space-y-2 text-xs text-amber-950">
              <legend className="sr-only">کالاهای بی‌بها</legend>
              <p>
                بهای این کالاها در سفارش صفر است. هر کدام را که رایگان دریافت شده بزنید تا با میانگین موزون بهای فعلی‌اش وارد انبار شود و
                ارزش آن به «درآمد کالای اهدایی» برود. اگر کالایی خریداری شده است، سفارش را ابطال و با قیمت خرید دوباره صادر کنید.
              </p>
              {freeLines.map(line => (
                <label key={freeKey(line)} className="flex items-center gap-2 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmedFree.has(freeKey(line))}
                    onChange={e => toggleFree(freeKey(line), e.target.checked)}
                    disabled={isSubmitting}
                  />
                  کالای اهدایی: {line.itemName}{isBulk && ` (سفارش ${orderRefOf(line.orderId)})`}
                </label>
              ))}
            </fieldset>
          )}

          {/* Business & Accounting Explanation Notice */}
          <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-1.5 text-[11px] text-emerald-950">
            <div className="font-bold flex items-center gap-1.5 text-emerald-900 text-xs">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>عملیات خودکار سامانه با تأیید این رسید:</span>
            </div>
            <ul className="list-disc list-inside space-y-1 pr-1 text-emerald-900/90 leading-relaxed">
              <li>ثبت رسمی وضعیت سند به عنوان <strong>رسید قطعی ورود کالا به انبار</strong>.</li>
              <li>افزایش آنی موجودی و ثبت رویداد ورود در <strong>کاردکس رسمی انبار</strong>.</li>
              <li>صدور خودکار <strong>سند حسابداری</strong> (بدهکار: موجودی انبار / بستانکار: بستانکاران تجاری).</li>
              <li>به‌روزرسانی و تکمیل خودکار وظیفه مربوطه در <strong>کارتابل گردش‌کار و تأییدها</strong>.</li>
            </ul>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold rounded-xl text-xs transition-colors cursor-pointer disabled:opacity-50"
          >
            انصراف
          </button>
          <button
            type="button"
            onClick={() => { void onConfirm(donatedItemIds); }}
            disabled={isSubmitting || !allConfirmed}
            className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-black rounded-xl text-xs flex items-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>در حال ثبت رسید و صدور اسناد...</span>
              </>
            ) : (
              <>
                <PackageCheck className="w-4 h-4" />
                <span>تأیید و صدور رسید قطعی انبار</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
