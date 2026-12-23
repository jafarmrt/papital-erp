import { useEffect, useId, useState } from 'react';
import { FolderKanban } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { fetchJson } from '../../../api';
import { useHasPermission } from '../../../contexts/AuthContext';
import { useDocumentProjectLink } from '../../../hooks/documents/useDocumentProjectLink';
import { projectLabelOf, takesProjectLink } from '../../../lib/transactions/documentProject';
import type { InvoiceProject } from '../../../lib/invoices/invoiceForm';
import type { InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import { isRecordConflict } from '../../../lib/recordVersion';
import { errorMessageOf } from '../../../utils';
import { DocumentProjectPicker } from '../../documents/DocumentProjectPicker';

interface InvoiceDetailsProjectProps {
  doc: InvoiceListDocument;
  /** what is new of the document after the change, laid over the one in the open window */
  onChanged: (change: Partial<InvoiceListDocument>) => void;
  /** true from «ذخیره» until the row shows what is stored; the window does not close meanwhile (AGENTS.md §6.4) */
  onSavingChange: (saving: boolean) => void;
}

/** the project being chosen, with the version of the document the choice was opened over (docs/rules/data.md «Record Versions») */
interface ProjectChoice {
  project: InvoiceProject | null;
  version: number | undefined;
}

const BUTTON = 'px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

/**
 * v12 (full review fixes, package 11): the production project of a recorded invoice or proforma. A holder of
 * `documents.edit` changes it here, also on a final invoice: no amount, stock or voucher moves.
 */
export function InvoiceDetailsProject(props: InvoiceDetailsProjectProps) {
  const { doc } = props;
  const canEdit = useHasPermission('documents.edit');
  if (!takesProjectLink(doc.type) || (!canEdit && !doc.projectId)) return null;
  return <ProjectRow {...props} canEdit={canEdit} />;
}

function ProjectRow({ doc, onChanged, onSavingChange, canEdit }: InvoiceDetailsProjectProps & { canEdit: boolean }) {
  const link = useDocumentProjectLink();
  const pickerId = useId();
  const [chosen, setChosen] = useState<ProjectChoice | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    onSavingChange(saving);
    return () => onSavingChange(false);
  }, [saving, onSavingChange]);
  // the list row the window opens with has no project name; its own record brings it a moment later
  const named = doc.projectTitle !== undefined;
  const label = projectLabelOf({ title: doc.projectTitle, projectCode: doc.projectCode });
  const current: InvoiceProject | null = doc.projectId ? { id: doc.projectId, label } : null;
  const unchanged = (chosen?.project?.id ?? null) === (current?.id ?? null);

  const reload = async () => {
    try {
      onChanged(await fetchJson<InvoiceListDocument>(`/documents/${doc.id}`));
    } catch {
      toast.error('سند دوباره خوانده نشد؛ پنجره را ببندید و باز کنید.');
    }
  };

  // after a success the row shows the answer itself (nothing else of the document changed: its version was the one read);
  // after a colleague's change the document is read again, so the project it now has is seen before another choice
  const save = async () => {
    if (!chosen) return;
    setSaving(true);
    try {
      const saved = await link.mutateAsync({ document: { id: doc.id, version: chosen.version }, projectId: chosen.project?.id ?? null });
      toast.success(chosen.project ? 'این سند به پروژه وصل شد.' : 'این سند از پروژه جدا شد.');
      onChanged({ version: saved.version ?? undefined, projectId: saved.projectId, projectTitle: chosen.project?.label ?? null, projectCode: null });
      setChosen(null);
    } catch (err) {
      toast.error(errorMessageOf(err) || 'پروژهٔ سند ذخیره نشد.');
      if (isRecordConflict(err)) {
        await reload();
        setChosen(null);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-label="پروژهٔ این فروش" className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 flex flex-wrap items-center gap-3">
      <FolderKanban size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
      <span className="font-bold text-slate-700">پروژه:</span>
      {chosen ? (
        <>
          <div className="w-full sm:w-80">
            <DocumentProjectPicker id={pickerId} ariaLabel="پروژهٔ این فروش" project={chosen.project} disabled={saving} onChange={project => setChosen({ ...chosen, project })} />
          </div>
          <button type="button" onClick={() => void save()} disabled={saving || unchanged} className={`${BUTTON} bg-blue-600 hover:bg-blue-700 text-white`}>
            {saving ? 'در حال ذخیره...' : 'ذخیره'}
          </button>
          <button type="button" onClick={() => setChosen(null)} disabled={saving} className={`${BUTTON} bg-white hover:bg-slate-100 border border-slate-200 text-slate-700`}>
            انصراف
          </button>
        </>
      ) : (
        <>
          <span className="font-medium text-slate-900">{current ? (named ? label : '...') : 'ندارد'}</span>
          {canEdit && (
            <button type="button" onClick={() => setChosen({ project: current, version: doc.version })} disabled={!named}
              className={`${BUTTON} bg-white hover:bg-slate-100 border border-slate-200 text-slate-700`}>
              {current ? 'تغییر پروژه' : 'انتخاب پروژه'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
