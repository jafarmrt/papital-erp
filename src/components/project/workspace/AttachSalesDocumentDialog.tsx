import { useState } from 'react';
import { Search } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useShownRial } from '../../../contexts/RialDisplayContext';
import { useDocumentsQuery } from '../../../hooks/queries/useDocumentQueries';
import { useDocumentProjectLink } from '../../../hooks/documents/useDocumentProjectLink';
import { useDebounce } from '../../../hooks/useDebounce';
import { NO_PROJECT_FILTER } from '../../../lib/transactions/documentProject';
import { SALES_DOCUMENT_TYPES, salesDocumentAmount, salesDocumentName } from '../../../lib/invoices/projectSalesDocuments';
import type { InvoiceListDocument, InvoiceListResponse } from '../../../lib/invoices/invoiceListDocuments';
import { errorMessageOf, formatPersianDate } from '../../../utils';
import { ListPager } from '../../common/ListPager';
import { Modal } from '../../common/Modal';

const PAGE_SIZE = 8;

interface AttachSalesDocumentDialogProps {
  project: { id: number; customer_name?: string | null };
  onClose: () => void;
}

/**
 * v12 (full review fixes, package 11): the invoices and proformas that name no project, searched from the project's
 * customer on, to put the ones of this project on it. The window stays open, so several are put one after another.
 */
export function AttachSalesDocumentDialog({ project, onClose }: AttachSalesDocumentDialogProps) {
  const [search, setSearch] = useState(project.customer_name?.trim() ?? '');
  const searched = useDebounce(search.trim());
  const [paging, setPaging] = useState({ search: searched, page: 1 });
  const page = paging.search === searched ? paging.page : 1;
  const rial = useShownRial();
  const link = useDocumentProjectLink();
  const list = useDocumentsQuery({ projectId: NO_PROJECT_FILTER, types: SALES_DOCUMENT_TYPES, search: searched, page, limit: PAGE_SIZE }, { keepPrevious: true });
  const answer = list.data as InvoiceListResponse | null | undefined;
  const docs = answer?.data ?? [];
  const totalPages = answer?.totalPages ?? 1;
  if (answer && !list.isPlaceholderData && page > totalPages) setPaging({ search: searched, page: totalPages });

  const attach = (doc: InvoiceListDocument) => link.mutate({ document: doc, projectId: project.id }, {
    onSuccess: () => { toast.success(`${salesDocumentName(doc)} به این پروژه وصل شد.`); },
    onError: err => toast.error(errorMessageOf(err) || 'سند به پروژه وصل نشد.'),
  });

  return (
    <Modal isOpen onClose={onClose} title="وصل کردن فاکتور به این پروژه" subtitle="فاکتورها و پیش‌فاکتورهایی که هنوز پروژه‌ای ندارند" size="xl"
      closeDisabled={link.isPending} closeOnEscape={!link.isPending} closeOnBackdropClick={!link.isPending}>
      <div className="space-y-3 text-xs">
        <label className="relative block">
          <span className="sr-only">جست‌وجوی فاکتور</span>
          <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input value={search} onChange={e => setSearch(e.target.value)} maxLength={100} placeholder="شمارهٔ سند، نام خریدار، تلفن یا یادداشت"
            className="w-full bg-white border border-slate-200 rounded-xl pr-9 pl-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500" />
        </label>

        {list.isError ? (
          <div role="alert" className="flex items-center gap-3 text-rose-700">
            <span>{errorMessageOf(list.error) || 'فاکتورها خوانده نشد.'}</span>
            <button type="button" onClick={() => void list.refetch()} className="font-bold underline cursor-pointer">تلاش دوباره</button>
          </div>
        ) : list.isLoading ? (
          <p role="status" className="text-slate-500">در حال جست‌وجو...</p>
        ) : docs.length === 0 ? (
          <p className="text-slate-500 leading-6">فاکتوری بی پروژه با این جست‌وجو پیدا نشد. فاکتوری که به پروژهٔ دیگری وصل است، از پنجرهٔ جزئیات همان فاکتور به این پروژه می‌آید.</p>
        ) : (
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
            {docs.map(doc => (
              <li key={doc.id} className="p-3 flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-bold text-slate-900">{salesDocumentName(doc)} <span className="font-medium text-slate-500">{formatPersianDate(doc.date)}</span></p>
                  <p className="text-slate-600 truncate">{doc.buyer_name || 'خریدار ثبت نشده'}، {salesDocumentAmount(doc, rial)}</p>
                </div>
                <button type="button" disabled={link.isPending} onClick={() => attach(doc)} aria-label={`وصل کردن ${salesDocumentName(doc)}`}
                  className="shrink-0 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold cursor-pointer disabled:opacity-50">
                  وصل شود
                </button>
              </li>
            ))}
          </ul>
        )}
        <ListPager page={page} totalPages={totalPages} total={answer?.total ?? 0} limit={PAGE_SIZE} disabled={list.isFetching}
          onPage={next => setPaging({ search: searched, page: next })} />
      </div>
    </Modal>
  );
}
