import { useId, useState } from 'react';
import { FolderKanban } from 'lucide-react';
import { useHasPermission } from '../../../contexts/AuthContext';
import { useDocumentProjectLink } from '../../../hooks/documents/useDocumentProjectLink';
import { useDocumentDetailChange, type DocumentDetailRowProps } from '../../../hooks/invoices/useDocumentDetailChange';
import { projectLabelOf, takesProjectLink } from '../../../lib/transactions/documentProject';
import type { InvoiceProject } from '../../../lib/invoices/invoiceForm';
import { DocumentProjectPicker } from '../../documents/DocumentProjectPicker';
import { DETAIL_ROW_BUTTON, DETAIL_ROW_CLASS, DetailRowActions } from './DetailRowActions';

/** the project being chosen, with the version of the document the choice was opened over (docs/rules/data.md «Record Versions») */
interface ProjectChoice {
  project: InvoiceProject | null;
  version: number | undefined;
}

/**
 * v12 (full review fixes, package 11): the production project of a recorded invoice or proforma. A holder of
 * `documents.edit` changes it here, also on a final invoice: no amount, stock or voucher moves.
 */
export function InvoiceDetailsProject(props: DocumentDetailRowProps) {
  const { doc } = props;
  const canEdit = useHasPermission('documents.edit');
  if (!takesProjectLink(doc.type) || (!canEdit && !doc.projectId)) return null;
  return <ProjectRow {...props} canEdit={canEdit} />;
}

function ProjectRow({ canEdit, ...props }: DocumentDetailRowProps & { canEdit: boolean }) {
  const { doc, locked } = props;
  const link = useDocumentProjectLink();
  const pickerId = useId();
  const [chosen, setChosen] = useState<ProjectChoice | null>(null);
  // the list row the window opens with has no project name; its own record brings it a moment later
  const named = doc.projectTitle !== undefined;
  const label = projectLabelOf({ title: doc.projectTitle, projectCode: doc.projectCode });
  const current: InvoiceProject | null = doc.projectId ? { id: doc.projectId, label } : null;
  const unchanged = (chosen?.project?.id ?? null) === (current?.id ?? null);
  const { saving, run } = useDocumentDetailChange(props, chosen !== null, chosen !== null && !unchanged);

  const save = async () => {
    if (!chosen) return;
    const over = await run(async () => {
      const saved = await link.mutateAsync({ document: { id: doc.id, version: chosen.version }, projectId: chosen.project?.id ?? null });
      return {
        message: chosen.project ? 'این سند به پروژه وصل شد.' : 'این سند از پروژه جدا شد.',
        changed: { version: saved.version ?? undefined, projectId: saved.projectId, projectTitle: chosen.project?.label ?? null, projectCode: null },
      };
    }, 'پروژهٔ سند ذخیره نشد.');
    if (over) setChosen(null);
  };

  return (
    <section aria-label="پروژهٔ این فروش" className={DETAIL_ROW_CLASS}>
      <FolderKanban size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
      <span className="font-bold text-slate-700">پروژه:</span>
      {chosen ? (
        <>
          <div className="w-full sm:w-80">
            <DocumentProjectPicker id={pickerId} ariaLabel="پروژهٔ این فروش" project={chosen.project} disabled={saving} onChange={project => setChosen({ ...chosen, project })} />
          </div>
          <DetailRowActions saving={saving} disabled={unchanged} onSave={() => void save()} onCancel={() => setChosen(null)} />
        </>
      ) : (
        <>
          <span className="font-medium text-slate-900">{current ? (named ? label : '...') : 'ندارد'}</span>
          {canEdit && (
            <button type="button" onClick={() => setChosen({ project: current, version: doc.version })} disabled={!named || locked} className={DETAIL_ROW_BUTTON}>
              {current ? 'تغییر پروژه' : 'انتخاب پروژه'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
