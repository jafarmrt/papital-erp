import { useState } from 'react';
import type { AwaitingMark } from '../../lib/historyImport/awaitingApproval';
import type { ResolvedStockRow } from '../../lib/historyImport/stockSheet';
import { INVOICE_APPROVAL_TEXT_MAX } from '../../lib/transactions/invoiceApproval';
import { formatPersianCode, formatPersianNumber } from '../../utils';

interface Props {
  resolved: ResolvedStockRow[];
  markOf: (invoiceRef: string) => AwaitingMark;
  onMark: (invoiceRef: string, mark: AwaitingMark) => void;
  /** the month is recorded: the marks are only shown */
  readOnly: boolean;
}

/** Request 23: the sales invoices of the file, each with the tick «منتظر تأیید» for one whose price is not sure, and its reason */
export function AwaitingInvoices({ resolved, markOf, onMark, readOnly }: Props) {
  const invoices = new Map<string, { customerName: string; lines: number }>();
  for (const r of resolved) {
    if (r.status !== 'ready' || r.row.kind !== 'sale' || !r.row.invoiceRef) continue;
    const seen = invoices.get(r.row.invoiceRef);
    invoices.set(r.row.invoiceRef, { customerName: r.parsed.customerName, lines: (seen?.lines ?? 0) + 1 });
  }
  const marked = [...invoices.keys()].filter(ref => markOf(ref).awaiting).length;
  /** open from the start when the file has a mark; clearing the last tick does not fold it under the user's hand */
  const [open] = useState(marked > 0);
  if (invoices.size === 0) return null;
  return (
    <details open={open} className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs dark:border-slate-700 dark:bg-slate-800/60">
      <summary className="cursor-pointer font-bold">
        فاکتورهای فروش «منتظر تأیید» ({formatPersianNumber(marked)} از {formatPersianNumber(invoices.size)})
      </summary>
      <p className="my-2 text-[11px] text-slate-500">فاکتوری را که قیمتش قطعی نیست تیک بزنید. مثل بقیه ثبت می‌شود، ولی سند حسابداری‌اش تا وقتی خود فاکتور را در «فاکتورها» تأیید نکرده‌اید تأیید نمی‌شود.</p>
      <ul className="max-h-60 space-y-1 overflow-y-auto">
        {[...invoices].map(([ref, invoice]) => {
          const mark = markOf(ref);
          return (
            <li key={ref} className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={mark.awaiting} disabled={readOnly} onChange={e => onMark(ref, { ...mark, awaiting: e.target.checked })} />
                فاکتور {formatPersianCode(ref)} — {invoice.customerName} ({formatPersianNumber(invoice.lines)} ردیف)
              </label>
              {mark.awaiting && (
                <input type="text" aria-label={`دلیل منتظر تأیید بودن فاکتور ${formatPersianCode(ref)}`} placeholder="دلیل (اختیاری)" maxLength={INVOICE_APPROVAL_TEXT_MAX}
                  value={mark.reason} disabled={readOnly} onChange={e => onMark(ref, { ...mark, reason: e.target.value })}
                  className="min-w-40 flex-1 rounded border border-slate-200 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-900" />
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
