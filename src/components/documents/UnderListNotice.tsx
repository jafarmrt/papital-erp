import { TriangleAlert } from 'lucide-react';
import { useShownRial } from '../../contexts/RialDisplayContext';
import { useDocumentUnderListPrice } from '../../hooks/invoices/useUnderListPrice';
import { docAmountFormatOf } from '../../lib/invoices/invoiceListDocuments';
import { UNDER_LIST_LABEL, underListText, type UnderListLine } from '../../lib/invoices/underListPrice';
import { formatPersianNumber } from '../../utils';

interface UnderListPanelProps {
  lines: readonly UnderListLine[];
  customerPercent: number | null;
  money: (amount: number) => string;
}

/** v12 evaluation: says which lines are sold under the list price of the day; it stops nothing */
export function UnderListPanel({ lines, customerPercent, money }: UnderListPanelProps) {
  if (lines.length === 0) return null;
  return (
    <section role="status" aria-label={UNDER_LIST_LABEL} className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-900">
      <p className="flex items-center gap-1.5 font-bold">
        <TriangleAlert size={14} className="shrink-0" aria-hidden="true" />
        {formatPersianNumber(lines.length)} ردیف {UNDER_LIST_LABEL} است{customerPercent ? `، حتی با تخفیف همیشگی ${formatPersianNumber(customerPercent)}٪ این مشتری` : ''}. این فقط هشدار است و چیزی را متوقف نمی‌کند.
      </p>
      <ul className="list-disc ps-5">
        {lines.map((line, i) => <li key={i}><span className="font-bold">{line.itemName}</span>: {underListText(line, money)}</li>)}
      </ul>
    </section>
  );
}

/** The same on a recorded document: its details window and its approval */
export function DocumentUnderListNotice({ documentId, currency }: { documentId: number | null; currency: string | undefined }) {
  const { data } = useDocumentUnderListPrice(documentId);
  const amounts = docAmountFormatOf(currency, useShownRial());
  return <UnderListPanel lines={data?.lines ?? []} customerPercent={data?.customerPercent ?? null} money={amount => `${amounts.number(amount)} ${amounts.label}`} />;
}
