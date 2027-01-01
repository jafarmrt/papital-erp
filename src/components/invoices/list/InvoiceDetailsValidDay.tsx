import { useId, useState } from 'react';
import { toast } from 'react-hot-toast';
import { CalendarClock } from 'lucide-react';
import { useHasPermission } from '../../../contexts/AuthContext';
import { useDocumentValidUntil } from '../../../hooks/documents/useOpenProforma';
import { useDocumentDetailChange, type DocumentDetailRowProps } from '../../../hooks/invoices/useDocumentDetailChange';
import { takesValidUntil, UNREADABLE_VALID_DAY, VALID_UNTIL_LABEL, validUntilError } from '../../../lib/documents/proformaValidity';
import { isDueDay } from '../../../lib/transactions/documentDueDate';
import { formatPersianDate } from '../../../utils';
import { DocumentDueDateInput } from '../../documents/DocumentDueDateInput';
import { ProformaExpiredBadge } from '../../documents/ProformaValidDay';
import { DETAIL_ROW_BUTTON, DETAIL_ROW_CLASS, DetailRowActions } from './DetailRowActions';

/** v12 evaluation: «معتبر تا» of an open proforma, set, moved or taken off by a holder of `documents.edit`, also while it is in review */
export function InvoiceDetailsValidDay(props: DocumentDetailRowProps) {
  const canEdit = useHasPermission('documents.edit');
  if (!takesValidUntil(props.doc.type, props.doc.status) || (!canEdit && !props.doc.validUntil)) return null;
  return <ValidDayRow {...props} canEdit={canEdit} />;
}

function ValidDayRow({ canEdit, ...props }: DocumentDetailRowProps & { canEdit: boolean }) {
  const { doc, locked } = props;
  const change = useDocumentValidUntil();
  const inputId = useId();
  /** the day being chosen ('' for none), with the version of the document the choice was opened over */
  const [chosen, setChosen] = useState<{ day: string; version: number | undefined } | null>(null);
  const current = doc.validUntil ?? '';
  const { saving, run } = useDocumentDetailChange(props, chosen !== null, chosen !== null && chosen.day !== current);
  const problem = chosen && chosen.day !== current ? validUntilError(chosen.day, doc.date) : null;
  const unreadable = chosen !== null && chosen.day !== '' && !isDueDay(chosen.day);

  const save = async () => {
    if (!chosen || problem) return;
    const over = await run(async () => {
      const saved = await change.mutateAsync({ document: { id: doc.id, version: chosen.version }, validUntil: chosen.day || null });
      if (saved.warnings?.length) toast(saved.warnings.join('\n'), { icon: '⚠️', duration: 10000 });
      return {
        message: saved.validUntil ? `«${VALID_UNTIL_LABEL}» ثبت شد.` : `«${VALID_UNTIL_LABEL}» برداشته شد و پیش‌فاکتور روز پایانی ندارد.`,
        changed: { version: saved.version ?? undefined, validUntil: saved.validUntil },
      };
    }, `«${VALID_UNTIL_LABEL}» ذخیره نشد.`);
    if (over) setChosen(null);
  };

  return (
    <section aria-label={VALID_UNTIL_LABEL} className={DETAIL_ROW_CLASS}>
      <CalendarClock size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
      {chosen ? (
        <>
          <label htmlFor={inputId} className="font-bold text-slate-700">{VALID_UNTIL_LABEL}:</label>
          <DocumentDueDateInput id={inputId} value={chosen.day} disabled={saving} onChange={day => setChosen({ ...chosen, day })}
            label={VALID_UNTIL_LABEL} unreadableText={UNREADABLE_VALID_DAY} placeholder="بی پایان"
            className="p-1.5 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 outline-none w-32 bg-white text-center font-medium" />
          <DetailRowActions saving={saving} disabled={chosen.day === current || (problem !== null && !unreadable)} onSave={() => void save()} onCancel={() => setChosen(null)} />
          {problem && !unreadable && <p role="alert" className="w-full text-rose-700 font-medium">{problem}</p>}
        </>
      ) : (
        <>
          <span className="font-bold text-slate-700">{VALID_UNTIL_LABEL}:</span>
          <span>{doc.validUntil ? <span className="font-mono" dir="ltr">{formatPersianDate(doc.validUntil)}</span> : 'روز پایانی ندارد'}</span>
          <ProformaExpiredBadge doc={doc} />
          {canEdit && (
            <button type="button" onClick={() => setChosen({ day: current, version: doc.version })} disabled={locked} className={DETAIL_ROW_BUTTON}>
              {current ? 'تغییر روز پایان' : 'ثبت روز پایان'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
