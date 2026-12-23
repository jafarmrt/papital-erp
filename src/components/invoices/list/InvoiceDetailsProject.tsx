import { useState } from 'react';
import { FolderKanban } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { fetchJson } from '../../../api';
import { useHasPermission } from '../../../contexts/AuthContext';
import { useDocumentProjectLink } from '../../../hooks/documents/useDocumentProjectLink';
import { projectLabelOf, takesProjectLink } from '../../../lib/documents/documentProject';
import type { InvoiceProject } from '../../../lib/invoices/invoiceForm';
import type { InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import { isRecordConflict } from '../../../lib/recordVersion';
import { errorMessageOf } from '../../../utils';
import { DocumentProjectPicker } from '../../documents/DocumentProjectPicker';

interface InvoiceDetailsProjectProps {
  doc: InvoiceListDocument;
  /** the document read again after the change, for the open window */
  onReloaded: (doc: InvoiceListDocument) => void;
}

const BUTTON = 'px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

/**
 * v12 (full review fixes, package 11): the production project of a recorded invoice or proforma. A holder of
 * `documents.edit` changes it here, also on a final invoice: no amount, stock or voucher moves.
 */
export function InvoiceDetailsProject({ doc, onReloaded }: InvoiceDetailsProjectProps) {
  const canEdit = useHasPermission('documents.edit');
  if (!takesProjectLink(doc.type) || (!canEdit && !doc.projectId)) return null;
  return <ProjectRow doc={doc} onReloaded={onReloaded} canEdit={canEdit} />;
}

function ProjectRow({ doc, onReloaded, canEdit }: InvoiceDetailsProjectProps & { canEdit: boolean }) {
  const link = useDocumentProjectLink();
  const [chosen, setChosen] = useState<{ project: InvoiceProject | null } | null>(null);
  // the list row the window opens with has no project name; its own record brings it a moment later
  const named = doc.projectTitle !== undefined;
  const label = projectLabelOf({ title: doc.projectTitle, projectCode: doc.projectCode });
  const current: InvoiceProject | null = doc.projectId ? { id: doc.projectId, label } : null;
  const unchanged = (chosen?.project?.id ?? null) === (current?.id ?? null);

  const reload = async () => onReloaded(await fetchJson<InvoiceListDocument>(`/documents/${doc.id}`));

  const save = () => {
    if (!chosen) return;
    link.mutate({ document: doc, projectId: chosen.project?.id ?? null }, {
      onSuccess: () => {
        toast.success(chosen.project ? 'این سند به پروژه وصل شد.' : 'این سند از پروژه جدا شد.');
        setChosen(null);
        reload().catch(err => { toast.error(errorMessageOf(err) || 'سند دوباره خوانده نشد؛ پنجره را ببندید و باز کنید.'); });
      },
      onError: err => {
        toast.error(errorMessageOf(err) || 'پروژهٔ سند ذخیره نشد.');
        if (isRecordConflict(err)) reload().catch(() => undefined);
      },
    });
  };

  return (
    <section aria-label="پروژهٔ این فروش" className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 flex flex-wrap items-center gap-3">
      <FolderKanban size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
      <span className="font-bold text-slate-700">پروژه:</span>
      {chosen ? (
        <>
          <div className="w-full sm:w-80">
            <DocumentProjectPicker ariaLabel="پروژهٔ این فروش" project={chosen.project} disabled={link.isPending} onChange={project => setChosen({ project })} />
          </div>
          <button type="button" onClick={save} disabled={link.isPending || unchanged} className={`${BUTTON} bg-blue-600 hover:bg-blue-700 text-white`}>
            {link.isPending ? 'در حال ذخیره...' : 'ذخیره'}
          </button>
          <button type="button" onClick={() => setChosen(null)} disabled={link.isPending} className={`${BUTTON} bg-white hover:bg-slate-100 border border-slate-200 text-slate-700`}>
            انصراف
          </button>
        </>
      ) : (
        <>
          <span className="font-medium text-slate-900">{current ? (named ? label : '...') : 'ندارد'}</span>
          {canEdit && (
            <button type="button" onClick={() => setChosen({ project: current })} disabled={!named}
              className={`${BUTTON} bg-white hover:bg-slate-100 border border-slate-200 text-slate-700`}>
              {current ? 'تغییر پروژه' : 'انتخاب پروژه'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
