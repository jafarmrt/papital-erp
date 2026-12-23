import { useId, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { useHasPermission } from '../../../contexts/AuthContext';
import { useDocumentDueDate } from '../../../hooks/documents/useDocumentDueDate';
import { useDocumentDetailChange, type DocumentDetailRowProps } from '../../../hooks/invoices/useDocumentDetailChange';
import { DUE_DATE_LABEL, dueDateError, isDueDay, takesDueDate } from '../../../lib/transactions/documentDueDate';
import { formatPersianDate } from '../../../utils';
import { DocumentDueDateInput } from '../../documents/DocumentDueDateInput';
import { OverdueBadge } from '../../documents/DocumentDueDay';
import { DETAIL_ROW_BUTTON, DETAIL_ROW_CLASS, DetailRowActions } from './DetailRowActions';

/**
 * v12 (full review fixes, package 11): the payment due day of a recorded sales or purchase document. A holder of
 * `documents.edit` sets, moves or takes it off here, also on a final one: no amount, stock or voucher moves.
 */
export function InvoiceDetailsDueDay(props: DocumentDetailRowProps) {
  const canEdit = useHasPermission('documents.edit');
  if (!takesDueDate(props.doc.type) || (!canEdit && !props.doc.dueDate)) return null;
  return <DueDayRow {...props} canEdit={canEdit} />;
}

function DueDayRow({ canEdit, ...props }: DocumentDetailRowProps & { canEdit: boolean }) {
  const { doc, locked } = props;
  const change = useDocumentDueDate();
  const inputId = useId();
  /** the day being chosen ('' for none), with the version of the document the choice was opened over (docs/rules/data.md «Record Versions») */
  const [chosen, setChosen] = useState<{ day: string; version: number | undefined } | null>(null);
  const current = doc.dueDate ?? '';
  const { saving, run } = useDocumentDetailChange(props, chosen !== null, chosen !== null && chosen.day !== current);
  const problem = chosen && chosen.day !== current ? dueDateError(chosen.day, doc.date) : null;
  /** a text that is no day keeps the button on: pressing it closes the calendar, and the field says what it could not read */
  const unreadable = chosen !== null && chosen.day !== '' && !isDueDay(chosen.day);

  const save = async () => {
    if (!chosen || problem) return;
    const over = await run(async () => {
      const saved = await change.mutateAsync({ document: { id: doc.id, version: chosen.version }, dueDate: chosen.day || null });
      return { message: saved.dueDate ? 'مهلت پرداخت ثبت شد.' : 'مهلت پرداخت برداشته شد.', changed: { version: saved.version ?? undefined, dueDate: saved.dueDate } };
    }, 'مهلت پرداخت ذخیره نشد.');
    if (over) setChosen(null);
  };

  return (
    <section aria-label={DUE_DATE_LABEL} className={DETAIL_ROW_CLASS}>
      <CalendarClock size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
      {chosen ? (
        <>
          <label htmlFor={inputId} className="font-bold text-slate-700">{DUE_DATE_LABEL}:</label>
          <DocumentDueDateInput id={inputId} value={chosen.day} disabled={saving} onChange={day => setChosen({ ...chosen, day })}
            className="p-1.5 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 outline-none w-32 bg-white text-center font-medium" />
          <DetailRowActions saving={saving} disabled={chosen.day === current || (problem !== null && !unreadable)} onSave={() => void save()} onCancel={() => setChosen(null)} />
          {problem && !unreadable && <p role="alert" className="w-full text-rose-700 font-medium">{problem}</p>}
        </>
      ) : (
        <>
          <span className="font-bold text-slate-700">{DUE_DATE_LABEL}:</span>
          <span>{doc.dueDate ? <span className="font-mono" dir="ltr">{formatPersianDate(doc.dueDate)}</span> : 'ندارد'}</span>
          <OverdueBadge doc={doc} />
          {canEdit && (
            <button type="button" onClick={() => setChosen({ day: current, version: doc.version })} disabled={locked} className={DETAIL_ROW_BUTTON}>
              {current ? 'تغییر مهلت پرداخت' : 'ثبت مهلت پرداخت'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
