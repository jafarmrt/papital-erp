import type { ProcurementOrder } from '../../types';
import { formatPersianCode, formatPersianNumber } from '../../utils';
import { CodeText } from '../common/CodeText';
import { REQUISITION_QTY_SCALE } from '../../lib/procurement/procurementNumbers';
import { useRialDisplay } from '../../hooks/useAppCurrency';

/** The goods of one order in the desk's order list, each with its approved estimate beside its price */
export function ProcurementOrderLines({ order }: { order: ProcurementOrder }) {
  const rial = useRialDisplay();
  // an order in another currency names it beside each figure; the columns are in rial
  const price = (value: number) => (order.currency ? rial.money(value, order.currency) : rial.number(value));
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
      <div className="font-bold text-slate-800 text-xs flex items-center justify-between">
        <span>ریز اقلام سفارش خرید #{formatPersianCode(order.refNumber)} ({order.supplierName}):</span>
        <span className="text-slate-500 font-normal">کاربر ثبت‌کننده: {order.user}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-right">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="p-2 text-center w-10">#</th>
              <th className="p-2">نام و کد کالا</th>
              <th className="p-2 text-center">تعداد / مقدار</th>
              <th className="p-2 text-center">واحد</th>
              <th className="p-2 text-center">برآورد تأییدشده ({rial.label})</th>
              <th className="p-2 text-center">قیمت واحد ({rial.label})</th>
              <th className="p-2 text-center">مبلغ کل ({rial.label})</th>
              <th className="p-2 text-center">انبار تحویل‌گیرنده</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {order.items.map((line, lIdx) => (
              <tr key={line.id || lIdx}>
                <td className="p-2 text-center font-mono text-slate-500">{formatPersianNumber(lIdx + 1)}</td>
                <td className="p-2 font-bold text-slate-900">
                  {line.itemName}
                  {line.itemCode && (
                    <span className="text-[10px] text-slate-400 font-mono mr-1.5">(<CodeText value={line.itemCode} />)</span>
                  )}
                </td>
                <td className="p-2 text-center font-mono font-bold text-slate-800">
                  {formatPersianNumber(line.quantity, REQUISITION_QTY_SCALE)}
                </td>
                <td className="p-2 text-center text-slate-600">{line.unit}</td>
                <td className="p-2 text-center font-mono text-slate-500">
                  {line.estimate ? rial.number(line.estimate) : line.estimate === null ? 'بی برآورد' : '—'}
                </td>
                <td className="p-2 text-center font-mono text-slate-700">
                  {line.donated ? 'اهدایی' : price(line.unitPrice)}
                </td>
                <td className="p-2 text-center font-mono font-black text-amber-800">
                  {price(line.totalPrice)}
                </td>
                <td className="p-2 text-center text-slate-600">{line.locationName || line.location}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {order.priceCorrection !== undefined && (
        <p className="text-[11px] leading-5 text-amber-900">
          قیمت این خرید بعد از رسید کالا اصلاح شده است: {order.currency ? `${formatPersianNumber(Math.abs(order.priceCorrection), 4)} ${order.currency}` : `${rial.number(Math.abs(order.priceCorrection))} ${rial.label}`} {order.priceCorrection > 0 ? 'بیشتر' : 'کمتر'}. جدول بالا قیمت‌های خود سند را نشان می‌دهد.
        </p>
      )}
    </div>
  );
}
