import { useId, useState } from 'react';
import { Hash } from 'lucide-react';
import { useHasPermission } from '../../../contexts/AuthContext';
import { useDocumentPaperNumber } from '../../../hooks/documents/useDocumentPaperNumber';
import { useDocumentDetailChange, type DocumentDetailRowProps } from '../../../hooks/invoices/useDocumentDetailChange';
import { cleanPaperNumber, PAPER_NUMBER_LABEL, PAPER_NUMBER_MAX, takesPaperNumber } from '../../../lib/transactions/paperNumber';
import { formatPersianCode } from '../../../utils';
import { DETAIL_ROW_BUTTON, DETAIL_ROW_CLASS, DetailRowActions } from './DetailRowActions';

/**
 * v12: the paper invoice number of a recorded sales document. A holder of `documents.edit` writes, changes or takes it off here,
 * also on a final one: no amount, stock or voucher moves, and the document's own number stays.
 */
export function InvoiceDetailsPaperNumber(props: DocumentDetailRowProps) {
  const canEdit = useHasPermission('documents.edit');
  if (!takesPaperNumber(props.doc.type) || (!canEdit && !props.doc.paperNumber)) return null;
  return <PaperNumberRow {...props} canEdit={canEdit} />;
}

function PaperNumberRow({ canEdit, ...props }: DocumentDetailRowProps & { canEdit: boolean }) {
  const { doc, locked } = props;
  const change = useDocumentPaperNumber();
  const inputId = useId();
  /** the number being written, with the version of the document it is written over (docs/rules/data.md «Record Versions») */
  const [written, setWritten] = useState<{ number: string; version: number | undefined } | null>(null);
  const current = doc.paperNumber ?? '';
  const changed = written !== null && cleanPaperNumber(written.number) !== current;
  const { saving, run } = useDocumentDetailChange(props, written !== null, changed);

  const save = async () => {
    if (!written || !changed || saving) return;
    const over = await run(async () => {
      const saved = await change.mutateAsync({ document: { id: doc.id, version: written.version }, paperNumber: cleanPaperNumber(written.number) || null });
      return { message: saved.paperNumber ? `${PAPER_NUMBER_LABEL} ثبت شد.` : `${PAPER_NUMBER_LABEL} برداشته شد.`, changed: { version: saved.version ?? undefined, paperNumber: saved.paperNumber } };
    }, `${PAPER_NUMBER_LABEL} ذخیره نشد.`);
    if (over) setWritten(null);
  };

  return (
    <section aria-label={PAPER_NUMBER_LABEL} className={DETAIL_ROW_CLASS}>
      <Hash size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
      {written ? (
        <>
          <label htmlFor={inputId} className="font-bold text-slate-700">{PAPER_NUMBER_LABEL}:</label>
          <input id={inputId} type="text" dir="ltr" value={written.number} disabled={saving} maxLength={PAPER_NUMBER_MAX}
            onChange={e => setWritten({ ...written, number: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') void save(); }}
            className="p-1.5 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 outline-none w-40 bg-white text-center font-medium" />
          <DetailRowActions saving={saving} disabled={!changed} onSave={() => void save()} onCancel={() => setWritten(null)} />
        </>
      ) : (
        <>
          <span className="font-bold text-slate-700">{PAPER_NUMBER_LABEL}:</span>
          <span>{current ? <span className="font-mono" dir="ltr">{formatPersianCode(current)}</span> : 'ندارد'}</span>
          {canEdit && (
            <button type="button" onClick={() => setWritten({ number: current, version: doc.version })} disabled={locked} className={DETAIL_ROW_BUTTON}>
              {current ? 'تغییر شماره کاغذی' : 'ثبت شماره کاغذی'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
