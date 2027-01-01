import { CalendarClock } from 'lucide-react';
import { isProformaExpired, PROFORMA_EXPIRED_LABEL, takesValidUntil, VALID_UNTIL_LABEL, type ValidDocument } from '../../lib/documents/proformaValidity';
import { formatPersianDate, getTodayIsoDate } from '../../utils';

/** v12 evaluation: the last valid day of an open proforma has passed, so its goods are free; nothing while it still holds them */
export function ProformaExpiredBadge({ doc }: { doc: ValidDocument }) {
  if (!isProformaExpired(doc, getTodayIsoDate())) return null;
  return (
    <span className="px-2 py-0.5 rounded-full font-bold font-sans text-[11px] bg-amber-100 text-amber-900 border border-amber-200" title="کالای این پیش‌فاکتور دیگر رزرو نیست">
      {PROFORMA_EXPIRED_LABEL}
    </span>
  );
}

/** The last valid day of an open proforma in a row or a card; nothing without one */
export function ProformaValidDay({ doc }: { doc: ValidDocument }) {
  if (!doc.validUntil || !takesValidUntil(doc.type, doc.status)) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-[11px] font-normal">
      <span className="inline-flex items-center gap-1 text-slate-600">
        <CalendarClock size={11} aria-hidden="true" />
        {VALID_UNTIL_LABEL}: <span className="font-mono" dir="ltr">{formatPersianDate(doc.validUntil)}</span>
      </span>
      <ProformaExpiredBadge doc={doc} />
    </span>
  );
}
