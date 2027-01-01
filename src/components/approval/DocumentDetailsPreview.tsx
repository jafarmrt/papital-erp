import { RefreshCw } from 'lucide-react';
import { codeInText, formatPersianNumber, formatPersianCode } from '../../utils';
import { useShownRial } from '../../contexts/RialDisplayContext';
import { docAmountFormatOf } from '../../lib/invoices/invoiceListDocuments';
import { HIDDEN_AMOUNTS_TEXT } from '../../lib/transactions/documentAmounts';
import { UNKNOWN_NUMBER } from '../../lib/readState';
import { fin } from '../../lib/financialDecimal';
import { recordedLinePercent, takesDiscountPercent } from '../../lib/transactions/discountPercent';
import { DiscountPercent } from '../documents/DiscountPercent';
import { DocumentUnderListNotice } from '../documents/UnderListNotice';
import { serverPayableOf, type PayableAmountFields } from '../../lib/invoices/documentPayable';
import { reservedQuantityText } from '../../lib/inventory/warehouseSellable';
import { lineStockOf, type DocumentLineStock } from '../../lib/documents/documentLineStock';

export interface ApprovalDocumentItemRow {
  item_id?: number;
  itemId?: number;
  location?: string;
  code?: string;
  item_code?: string;
  name?: string;
  item_name?: string;
  itemName?: string;
  quantity?: number;
  unit?: string;
  unit_price?: number;
  unitPrice?: number;
  price?: number;
  discount?: number;
  /** v12: the percent `discount` was made from */
  discountPercent?: number | null;
  total_price?: number;
  total?: number;
}

export interface ApprovalDocumentDetails extends PayableAmountFields {
  id?: number | string;
  type?: string;
  ref_number?: string;
  refNumber?: string;
  buyer_name?: string;
  buyerName?: string;
  buyer_city?: string;
  buyerCity?: string;
  total_amount?: number;
  totalAmount?: number;
  amount?: number;
  currency?: string;
  notes?: string;
  /** v12: the reader does not see the amounts of this document (`src/lib/transactions/documentAmounts.ts`) */
  amountsHidden?: boolean;
  items?: ApprovalDocumentItemRow[];
  /** v10.0.151 (TD-1175): `GET /documents/:id/line-stock`, only for an outgoing document */
  lineStock?: DocumentLineStock[];
}

interface DocumentDetailsPreviewProps {
  docDetails: ApprovalDocumentDetails | null;
  isLoadingDoc: boolean;
}

/**
 * V9 Phase 5.2: پیش‌نمایش مشترک جزئیات سند داخل مودال‌های تایید کارتابل
 * (نوار اطلاعات خریدار + جدول اقلام + یادداشت) — قبلاً دو بار تکرار شده بود.
 */
export function DocumentDetailsPreview({ docDetails, isLoadingDoc }: DocumentDetailsPreviewProps) {
  const showsAmounts = !docDetails?.amountsHidden;
  const hasLineStock = (docDetails?.lineStock?.length ?? 0) > 0;
  // v11 phase 6.3 (U3): a rial document's amounts in the display unit, a foreign one in its currency
  const amounts = docAmountFormatOf(docDetails?.currency, useShownRial());
  if (isLoadingDoc) {
    return (
      <div className="p-6 text-center text-xs text-gray-500 flex items-center justify-center gap-2">
        <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
        در حال بارگذاری مشخصات و اقلام پیش‌فاکتور...
      </div>
    );
  }

  if (!docDetails) {
    return (
      <div className="p-4 text-center text-xs text-gray-500">
        مشخصات سند در دسترس نیست یا بارگذاری نشد.
      </div>
    );
  }

  return (
    <div className="p-3 space-y-3">
      {/* Buyer & Doc Info Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-white dark:bg-gray-800 p-2.5 rounded-lg border border-gray-100 dark:border-gray-700">
        <div>
          <div className="text-gray-400 text-[10px]">شماره سند:</div>
          <div className="font-mono font-bold text-gray-800 dark:text-gray-200">{formatPersianCode(docDetails.ref_number) || formatPersianCode(docDetails.refNumber) || '-'}</div>
        </div>
        <div>
          <div className="text-gray-400 text-[10px]">خریدار:</div>
          <div className="font-bold text-gray-800 dark:text-gray-200 truncate">{docDetails.buyer_name || docDetails.buyerName || '-'}</div>
        </div>
        <div>
          <div className="text-gray-400 text-[10px]">شهر / مقصد:</div>
          <div className="text-gray-700 dark:text-gray-300 truncate">{docDetails.buyer_city || docDetails.buyerCity || '-'}</div>
        </div>
        <div>
          <div className="text-gray-400 text-[10px]">مبلغ قابل پرداخت:</div>
          <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
            {showsAmounts ? <>{amounts.number(serverPayableOf(docDetails))} {amounts.label}</> : UNKNOWN_NUMBER}
          </div>
        </div>
      </div>

      {showsAmounts && Number(docDetails.id) > 0 && takesDiscountPercent(docDetails.type) && <DocumentUnderListNotice documentId={Number(docDetails.id)} currency={docDetails.currency} />}

      {/* Items Table */}
      {Array.isArray(docDetails.items) && docDetails.items.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
          <table className="w-full text-right text-[11px]">
            <thead className="bg-gray-100/70 dark:bg-gray-700/60 text-gray-600 dark:text-gray-300 font-bold border-b border-gray-200 dark:border-gray-700">
              <tr>
                <th className="p-2">#</th>
                <th className="p-2">نام کالا / محصول</th>
                <th className="p-2 text-center">تعداد / مقدار</th>
                {hasLineStock && <th className="p-2">انبار مبدأ</th>}
                {hasLineStock && <th className="p-2 text-center">موجودی / قابل فروش</th>}
                {showsAmounts && <th className="p-2 text-left">قیمت واحد ({amounts.label})</th>}
                {showsAmounts && <th className="p-2 text-left">مبلغ کل سطر ({amounts.label})</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {docDetails.items.map((it: ApprovalDocumentItemRow, idx: number) => {
                const lineQty = Number(it.quantity || 0);
                const linePrice = Number(it.unit_price || it.unitPrice || 0);
                const lineTotal = fin(lineQty).multiply(linePrice).subtract(it.discount || 0).toNumber();
                const stock = hasLineStock ? lineStockOf(docDetails.lineStock ?? [], it.item_id ?? it.itemId, it.location) : undefined;
                return (
                  <tr key={idx} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                    <td className="p-2 text-gray-400 font-mono">{formatPersianNumber(idx + 1)}</td>
                    <td className="p-2 font-medium text-gray-900 dark:text-gray-100">{it.item_name || it.itemName || codeInText(it.code) || 'کالا'}</td>
                    <td className="p-2 text-center font-mono font-bold text-indigo-600 dark:text-indigo-400">{formatPersianNumber(lineQty)} <span className="text-[10px] text-gray-400 font-normal">{it.unit || 'عدد'}</span></td>
                    {hasLineStock && <td className="p-2 text-gray-700 dark:text-gray-200">{stock?.warehouseName ?? '—'}</td>}
                    {hasLineStock && (
                      <td className={`p-2 text-center font-mono ${stock && stock.requested > stock.sellable ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-emerald-700 dark:text-emerald-400'}`}
                        title={stock && stock.reservedForOthers > 0 ? `رزرو سایر مصارف: ${reservedQuantityText(stock.reservedForOthers, stock.reservedElsewhere)}` : undefined}>
                        {stock ? `${formatPersianNumber(stock.locationStock)} / ${formatPersianNumber(stock.sellable)}` : '—'}
                      </td>
                    )}
                    {showsAmounts && <td className="p-2 text-left font-mono text-gray-600 dark:text-gray-300">{amounts.number(linePrice)}</td>}
                    {showsAmounts && <td className="p-2 text-left font-mono font-bold text-gray-800 dark:text-gray-200">{amounts.number(lineTotal)}
                      {Number(it.discount || 0) > 0 && (
                        <span className="block text-[10px] font-normal text-rose-600 dark:text-rose-400">تخفیف {amounts.number(Number(it.discount))}<DiscountPercent percent={recordedLinePercent({ ...it, unit_price: linePrice }, docDetails.currency)} /></span>
                      )}
                    </td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="text-center p-3 text-xs text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700">
          اقلام به‌صورت خلاصه از اطلاعات سند نشان داده شده‌اند.
        </div>
      )}

      {!showsAmounts && <p className="text-[11px] leading-5 text-gray-600 dark:text-gray-300">{HIDDEN_AMOUNTS_TEXT}</p>}

      {docDetails.notes && (
        <div className="text-[11px] text-gray-600 dark:text-gray-400 bg-amber-50/50 dark:bg-amber-950/20 p-2 rounded-lg border border-amber-100 dark:border-amber-900/30">
          <span className="font-bold text-amber-700 dark:text-amber-400">یادداشت سند: </span>
          {docDetails.notes}
        </div>
      )}
    </div>
  );
}

export default DocumentDetailsPreview;
