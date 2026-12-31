import type { DocAmountFormat } from '../../../lib/invoices/invoiceListDocuments';
import type { PurchaseCorrectionRecord } from '../../../lib/documents/purchaseCorrection';
import { formatPersianDate, formatPersianNumber } from '../../../utils';

export const VOUCHER_STATUS: Record<string, string> = { draft: 'پیش‌نویس', approved: 'تأییدشده', permanent: 'قطعی' };

type HistoryLine = Pick<PurchaseCorrectionRecord['lines'][number], 'documentItemId' | 'itemName' | 'oldUnitPrice' | 'oldDiscount' | 'newUnitPrice' | 'newDiscount'> & { donated?: boolean };

/** of a purchase or of a sales invoice (v12 request 9) */
type CorrectionHistoryRecord = Pick<PurchaseCorrectionRecord, 'id' | 'date' | 'reason' | 'createdByName' | 'voucherNumber' | 'voucherStatus'> & { lines: HistoryLine[] };

/** The corrections of the document so far, the newest first */
export function PriceCorrectionHistory({ corrections, amounts }: { corrections: CorrectionHistoryRecord[]; amounts: DocAmountFormat }) {
  if (corrections.length === 0) return null;
  const priceOf = (price: number, discount: number) => `${amounts.number(price)}${discount > 0 ? ` (تخفیف ${amounts.number(discount)})` : ''}`;
  return (
    <section aria-label="اصلاح‌های قبلی" className="text-xs">
      <h4 className="font-black text-slate-700 mb-2">اصلاح‌های قبلی این سند</h4>
      <ul className="space-y-2">
        {corrections.map(c => (
          <li key={c.id} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 leading-6 text-slate-600">
            <span className="font-bold text-slate-800">{formatPersianDate(c.date)}</span>، {c.createdByName}: {c.reason}
            {c.lines.map(l => (
              <span key={l.documentItemId} className="block">
                «{l.itemName}»: از {priceOf(l.oldUnitPrice, l.oldDiscount)} به {l.donated ? 'کالای اهدایی' : `${priceOf(l.newUnitPrice, l.newDiscount)} ${amounts.label}`}
              </span>
            ))}
            {c.voucherNumber !== null && (
              <span className="block text-[11px]">سند حسابداری {formatPersianNumber(c.voucherNumber)} ({VOUCHER_STATUS[c.voucherStatus ?? ''] ?? 'ثبت‌شده'})</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
