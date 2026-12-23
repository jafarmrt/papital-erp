import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Link2, Unlink } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useHasAnyPermission, useHasPermission } from '../../../contexts/AuthContext';
import { useShownRial } from '../../../contexts/RialDisplayContext';
import { useDocumentsQuery } from '../../../hooks/queries/useDocumentQueries';
import { useDocumentProjectLink } from '../../../hooks/documents/useDocumentProjectLink';
import { documentStatusLabelOf, type InvoiceListDocument, type InvoiceListResponse } from '../../../lib/invoices/invoiceListDocuments';
import { READ_PERMISSIONS } from '../../../lib/recordReadPermissions';
import { SALES_DOCUMENT_TYPES, salesDocumentAmount, salesDocumentName } from '../../../lib/invoices/projectSalesDocuments';
import { errorMessageOf, formatPersianDate, formatPersianNumber } from '../../../utils';
import { confirmAction } from '../../ConfirmDialogHost';
import { ListPager } from '../../common/ListPager';
import { AttachSalesDocumentDialog } from './AttachSalesDocumentDialog';

const PAGE_SIZE = 10;

interface ProjectSalesDocumentsProps {
  project: { id: number; status?: string; customer_name?: string | null };
}

/**
 * v12 (full review fixes, package 11): the sales invoices and proformas of a project on its page. An invoice names its
 * project on its own form; one recorded before is put on the project here («وصل کردن فاکتور») or taken off it.
 */
export function ProjectSalesDocuments({ project }: ProjectSalesDocumentsProps) {
  const canRead = useHasAnyPermission(READ_PERMISSIONS.documents);
  const canEdit = useHasPermission('documents.edit');
  if (!canRead) return null;
  return <SalesDocumentsCard project={project} canEdit={canEdit} />;
}

function SalesDocumentsCard({ project, canEdit }: ProjectSalesDocumentsProps & { canEdit: boolean }) {
  const [page, setPage] = useState(1);
  const [attaching, setAttaching] = useState(false);
  const opensInvoices = useHasPermission('documents.view');
  const rial = useShownRial();
  const link = useDocumentProjectLink();
  const list = useDocumentsQuery({ projectId: project.id, types: SALES_DOCUMENT_TYPES, page, limit: PAGE_SIZE }, { keepPrevious: true });
  const answer = list.data as InvoiceListResponse | null | undefined;
  const docs = answer?.data ?? [];
  const total = answer?.total ?? 0;
  const totalPages = answer?.totalPages ?? 1;
  // the last row of the last page left the project: its page is gone. Only a finished read decides, never an older answer
  if (answer && !list.isFetching && page > totalPages) setPage(totalPages);
  const cancelled = project.status === 'cancelled';
  const headingId = `project-${project.id}-sales`;

  const detach = async (doc: InvoiceListDocument) => {
    const confirmed = await confirmAction({
      title: 'جدا کردن از پروژه',
      message: `${salesDocumentName(doc)} دیگر فروش این پروژه شمرده نمی‌شود. مبلغ، موجودی و سند حسابداری آن تغییری نمی‌کند.`,
      confirmText: 'جدا شود',
    });
    if (!confirmed) return;
    link.mutate({ document: doc, projectId: null }, {
      onSuccess: () => { toast.success(`${salesDocumentName(doc)} از پروژه جدا شد.`); },
      onError: err => toast.error(errorMessageOf(err) || 'سند از پروژه جدا نشد.'),
    });
  };

  return (
    <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3" aria-labelledby={headingId}>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h3 id={headingId} className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
          <FileText className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          فاکتورهای فروش این پروژه{total > 0 && ` (${formatPersianNumber(total)} سند)`}
        </h3>
        {canEdit && !cancelled && (
          <button type="button" onClick={() => setAttaching(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer">
            <Link2 size={14} aria-hidden="true" />
            وصل کردن فاکتور
          </button>
        )}
      </div>

      {list.isError ? (
        <div role="alert" className="flex items-center gap-3 text-rose-700">
          <span>{errorMessageOf(list.error) || 'فاکتورهای پروژه خوانده نشد.'}</span>
          <button type="button" onClick={() => void list.refetch()} className="font-bold underline cursor-pointer">تلاش دوباره</button>
        </div>
      ) : list.isLoading ? (
        <p className="text-slate-500" role="status">در حال خواندن فاکتورها...</p>
      ) : docs.length === 0 ? (
        <p className="text-slate-500 leading-6">
          {cancelled
            ? 'فاکتوری به این پروژه وصل نیست. این پروژه لغو شده است و فاکتور تازه‌ای نمی‌گیرد.'
            : `هنوز فاکتوری به این پروژه وصل نیست. در فرم صدور فاکتور، خانهٔ «پروژه» را پر کنید${canEdit ? ' یا فاکتوری را که پیش‌تر ثبت شده است از همین‌جا وصل کنید' : ''}.`}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                <th className="p-2.5">سند</th>
                <th className="p-2.5">تاریخ</th>
                <th className="p-2.5">خریدار</th>
                <th className="p-2.5">وضعیت</th>
                <th className="p-2.5">مبلغ قابل پرداخت</th>
                {canEdit && <th className="p-2.5"><span className="sr-only">کار</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {docs.map(doc => (
                <tr key={doc.id}>
                  <td className="p-2.5 font-bold">
                    {opensInvoices
                      ? <Link to={`/invoices?search=${encodeURIComponent(doc.ref_number ?? '')}`} className="text-blue-700 hover:underline">{salesDocumentName(doc)}</Link>
                      : salesDocumentName(doc)}
                  </td>
                  <td className="p-2.5 text-slate-700">{formatPersianDate(doc.date)}</td>
                  <td className="p-2.5 text-slate-700">{doc.buyer_name || 'ثبت نشده'}</td>
                  <td className="p-2.5 text-slate-700">{documentStatusLabelOf(doc.status)}</td>
                  <td className="p-2.5 font-bold text-slate-900 whitespace-nowrap">{salesDocumentAmount(doc, rial)}</td>
                  {canEdit && (
                    <td className="p-2.5 text-left">
                      <button type="button" aria-label={`جدا کردن ${salesDocumentName(doc)} از پروژه`} title="جدا کردن از پروژه" disabled={link.isPending} onClick={() => void detach(doc)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer disabled:opacity-50">
                        <Unlink size={14} aria-hidden="true" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ListPager page={page} totalPages={totalPages} total={total} limit={PAGE_SIZE} onPage={setPage} disabled={list.isFetching} />

      {attaching && <AttachSalesDocumentDialog project={project} onClose={() => setAttaching(false)} />}
    </section>
  );
}
