import { AlertCircle, CheckCircle2 } from 'lucide-react';
import type { ProcurementOrderPriceApproval } from '../../types';
import { permissionDefinition } from '../../lib/permissions/permissionCatalog';
import { ORDER_PRICE_APPROVE_PERMISSION, ORDER_PRICE_LIMIT_PERCENT, type OrderPriceOverrun } from '../../lib/procurement/orderPriceLimit';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { formatPersianNumber } from '../../utils';

interface OverrunLine extends Pick<OrderPriceOverrun, 'itemId' | 'itemName' | 'estimate' | 'unitPrice' | 'percent'> {
  /** Said after the prices, when the items of one order are not in the same state */
  note?: string;
}

/** The items of an order far above their approved estimate, with both prices */
function OverrunList({ items }: { items: readonly OverrunLine[] }) {
  const rial = useRialDisplay();
  return (
    <ul className="list-disc pr-5 space-y-0.5">
      {items.map(item => (
        <li key={item.itemId}>
          {item.itemName}: برآورد {rial.amount(item.estimate)}، قیمت سفارش {rial.amount(item.unitPrice)} ({formatPersianNumber(item.percent)} درصد بالاتر){item.note && `؛ ${item.note}`}
        </li>
      ))}
    </ul>
  );
}

/** In the split form, before the order is issued: what will wait for another user, so the buyer is not surprised at delivery */
export function OrderPriceWarning({ items }: { items: readonly OrderPriceOverrun[] }) {
  if (items.length === 0) return null;
  return (
    <div role="note" aria-label="قیمت بالاتر از برآورد" className="bg-amber-50 border border-amber-300 rounded-2xl p-4 text-xs text-amber-950 space-y-2">
      <p className="font-bold flex items-center gap-1.5">
        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
        قیمت این کالاها بیش از {formatPersianNumber(ORDER_PRICE_LIMIT_PERCENT)} درصد بالاتر از برآورد تأییدشده است
      </p>
      <OverrunList items={items} />
      <p>سفارش ثبت می‌شود، ولی تا کاربر دیگری قیمت را تأیید نکند به انبار تحویل نمی‌شود. قیمتی که مدیر سامانه می‌گذارد تأیید دوم نمی‌خواهد.</p>
    </div>
  );
}

interface OrderPriceApprovalPanelProps {
  approval: ProcurementOrderPriceApproval;
  /** Holder of the approve permission; who set every waiting price sees the reason in place of the button */
  onApprove?: () => void;
  isApproving: boolean;
}

/** Under an order of the desk: the prices that wait, with the button for the approver, or who approved them */
export function OrderPriceApprovalPanel({ approval, onApprove, isApproving }: OrderPriceApprovalPanelProps) {
  if (!approval.pending) {
    return (
      <div className="text-[11px] text-emerald-800 space-y-1">
        <p className="font-bold flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          قیمت بالاتر از برآورد را {approval.approvedByName || 'کاربر دیگری'} تأیید کرده است
        </p>
        <OverrunList items={approval.items} />
      </div>
    );
  }
  const waiting = approval.items.filter(item => item.pending);
  const own = waiting.filter(item => item.setByViewer);
  const mixed = (own.length > 0 && own.length < waiting.length) || waiting.length < approval.items.length;
  const lines = approval.items.map(item => ({
    ...item, note: !mixed ? undefined : !item.pending ? 'تأیید شده' : item.setByViewer ? 'قیمت را خودتان گذاشته‌اید' : 'منتظر تأیید',
  }));
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 text-xs text-amber-950">
      <div className="space-y-1">
        <p className="font-bold flex items-center gap-1.5">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          قیمت این سفارش منتظر تأیید کاربر دیگری است و تا آن وقت به انبار تحویل نمی‌شود
        </p>
        <OverrunList items={lines} />
        {own.length > 0 && <p>قیمتی را که خودتان گذاشته‌اید کاربر دیگری با مجوز «{permissionDefinition(ORDER_PRICE_APPROVE_PERMISSION)?.title}»، یا مدیر سامانه، تأیید می‌کند.</p>}
        <p>اگر قیمت درست نیست، سند سفارش را باطل کنید و سفارش را با قیمت درست دوباره صادر کنید.</p>
      </div>
      {onApprove && own.length < waiting.length && (
        <button
          type="button"
          onClick={onApprove}
          disabled={isApproving}
          className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl text-xs disabled:opacity-50 cursor-pointer"
        >
          {isApproving ? 'در حال ثبت...' : 'تأیید قیمت این سفارش'}
        </button>
      )}
    </div>
  );
}
