import type { OpeningCorrectionRecord, OpeningCorrectionSheet } from '../../../lib/documents/openingCorrection';
import { canGoBack } from '../../../lib/documents/openingCorrectionForm';
import { warehouseLabel } from '../../../lib/inventory/warehouseLabel';
import type { RialDisplay } from '../../../lib/rialDisplay';
import { formatPersianDate, formatPersianNumber } from '../../../utils';
import { VOUCHER_STATUS } from '../../invoices/correction/PriceCorrectionHistory';

interface OpeningCorrectionHistoryProps {
  sheet: OpeningCorrectionSheet;
  warehouses: Parameters<typeof warehouseLabel>[1];
  rial: RialDisplay;
  disabled: boolean;
  onBack: (record: OpeningCorrectionRecord) => void;
}

/** The corrections of the opening stock so far, the newest first; the last one can be taken back */
export function OpeningCorrectionHistory({ sheet, warehouses, rial, disabled, onBack }: OpeningCorrectionHistoryProps) {
  if (sheet.corrections.length === 0) return null;
  /** the warehouse is named only when there is more than one row to tell apart */
  const placeOf = (transactionId: number) => {
    const line = sheet.lines.length > 1 && sheet.lines.find(l => l.transactionId === transactionId);
    return line ? `${warehouseLabel(line.location, warehouses)}: ` : '';
  };
  return (
    <section aria-label="اصلاح‌های قبلی" className="text-xs">
      <h4 className="font-black text-slate-700 mb-2">اصلاح‌های قبلی این موجودی اولیه</h4>
      <ul className="space-y-2">
        {sheet.corrections.map(record => (
          <li key={record.id} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 leading-6 text-slate-600">
            <span className="font-bold text-slate-800">{formatPersianDate(record.date)}</span>، {record.createdByName}: {record.reason}
            {record.lines.map(line => (
              <span key={line.transactionId} className="block">
                {placeOf(line.transactionId)}هر واحد از {rial.number(line.oldUnitPrice)} به {rial.number(line.newUnitPrice)} {rial.label}
              </span>
            ))}
            {record.voucherNumber !== null && (
              <span className="block text-[11px]">سند حسابداری {formatPersianNumber(record.voucherNumber)} ({VOUCHER_STATUS[record.voucherStatus ?? ''] ?? 'ثبت‌شده'})</span>
            )}
            {canGoBack(sheet, record) && (
              <button type="button" disabled={disabled} onClick={() => onBack(record)}
                className="text-xs font-bold text-indigo-700 hover:underline cursor-pointer disabled:opacity-50">برگرداندن این اصلاح</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
