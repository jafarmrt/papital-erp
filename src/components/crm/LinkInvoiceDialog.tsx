import { useId, useRef, useState, type FormEvent } from 'react';
import { Link2, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import type { CRMLead } from '../../types';
import { errorMessageOf, formatPersianCode, formatPersianDate } from '../../utils';
import { useHasPermission } from '../../contexts/AuthContext';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { useDebounce } from '../../hooks/useDebounce';
import { useLinkableInvoicesQuery, useLinkLeadInvoiceMutation } from '../../hooks/queries/useCrmQueries';
import { canLinkLeadInvoice, type LinkableInvoice } from '../../lib/crm/leadInvoiceLink';
import { CRM_LEAD_LINK_PERMISSION } from '../../lib/permissions/documentPermissions';
import { readStateOf } from '../../lib/readState';
import { DialogLayer } from '../common/DialogLayer';
import { ListPager } from '../common/ListPager';
import { ListState } from '../common/ListState';

const NO_INVOICES: LinkableInvoice[] = [];
const NO_CUSTOMER_TEXT = 'این پرونده هنوز مشتری ندارد. اول با «ویرایش» مشتری پرونده را تعیین کنید، بعد فاکتور او را وصل کنید.';
const NO_INVOICE_TEXT = 'این مشتری فاکتور فروش قطعیِ بی‌پرونده ندارد. اگر او دو بار ثبت شده، شاید فاکتور به نام دیگرش باشد؛ اول با «ویرایش» مشتری پرونده را درست کنید.';

/** Request 24: «وصل کردن فاکتور» of an open sales file without a proforma, for the holders of the link's permission */
export function LinkInvoiceButton({ lead }: { lead: CRMLead }) {
  const allowed = useHasPermission(CRM_LEAD_LINK_PERMISSION);
  const [open, setOpen] = useState(false);
  if (!allowed || !(open || canLinkLeadInvoice(lead))) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="px-2 py-0.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-md text-[10px] font-bold transition-all flex items-center gap-1 shrink-0 cursor-pointer shadow-2xs"
        title="فاکتور قطعیِ ثبت‌شدهٔ همین مشتری را به این پرونده وصل می‌کند"
      >
        <Link2 size={11} />
        وصل کردن فاکتور
      </button>
      {open && <LinkInvoiceDialog lead={lead} onClose={() => setOpen(false)} />}
    </>
  );
}

function LinkInvoiceDialog({ lead, onClose }: { lead: CRMLead; onClose: () => void }) {
  const titleId = useId();
  const [chosen, setChosen] = useState<LinkableInvoice | null>(null);
  const link = useLinkLeadInvoiceMutation(lead.id);
  const sending = useRef(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!chosen || sending.current) return;
    sending.current = true;
    try {
      const { refNumber } = await link.mutateAsync({ documentId: chosen.id, version: lead.version ?? 1 });
      toast.success(`فاکتور ${formatPersianCode(refNumber)} وصل شد و پرونده به «فروش موفق» رفت.`);
      onClose();
    } catch (err) {
      setChosen(null);
      toast.error(errorMessageOf(err) || 'فاکتور به پرونده وصل نشد.');
    } finally {
      sending.current = false;
    }
  };

  return (
    <div className="fixed inset-0 z-[90] bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <DialogLayer onClose={onClose} disabled={link.isPending} />
      <form onSubmit={(e) => void submit(e)} className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-xl p-5 space-y-3 max-h-[90vh] overflow-y-auto">
        <h3 id={titleId} className="font-black text-sm text-slate-900">وصل کردن فاکتور به پرونده</h3>
        <p className="text-xs leading-6 text-slate-600">
          فاکتور فروش قطعیِ همین مشتری را انتخاب کنید. پرونده به «فروش موفق» می‌رود و خود فاکتور عوض نمی‌شود. تا وقتی این فاکتور باطل نشود، پرونده به آن وصل می‌ماند.
        </p>
        {lead.customerId ? (
          <InvoiceChoice leadId={lead.id} chosen={chosen} onChoose={setChosen} />
        ) : (
          <p className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs leading-6 text-amber-900">{NO_CUSTOMER_TEXT}</p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={link.isPending} className="min-h-[44px] px-4 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold disabled:opacity-50 cursor-pointer">انصراف</button>
          <button type="submit" disabled={!chosen || link.isPending} className="min-h-[44px] px-4 rounded-xl bg-blue-600 text-white text-xs font-bold disabled:opacity-50 cursor-pointer">
            {link.isPending ? 'در حال وصل کردن…' : chosen ? `وصل کردن فاکتور ${formatPersianCode(chosen.refNumber)}` : 'وصل کردن'}
          </button>
        </div>
      </form>
    </div>
  );
}

interface InvoiceChoiceProps {
  leadId: number;
  chosen: LinkableInvoice | null;
  onChoose: (invoice: LinkableInvoice | null) => void;
}

function InvoiceChoice({ leadId, chosen, onChoose }: InvoiceChoiceProps) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const rial = useRialDisplay();
  const asked = useDebounce(search.trim(), 300);
  const query = useLinkableInvoicesQuery(leadId, asked, page);
  const invoices = Array.isArray(query.data?.data) ? query.data.data : NO_INVOICES;
  // the last page emptied meanwhile (a colleague took its invoice): the list goes back to the page that is left
  const totalPages = Math.max(1, query.data?.totalPages ?? 1);
  if (query.data && !query.isFetching && page > totalPages) setPage(totalPages);
  return (
    <>
      <div className="relative">
        <input
          type="text"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); onChoose(null); }}
          aria-label="جست‌وجوی شمارهٔ فاکتور"
          placeholder="جست‌وجوی شمارهٔ فاکتور…"
          className="w-full pr-9 pl-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 focus:bg-white"
        />
        <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" aria-hidden="true" />
      </div>
      {invoices.length === 0 ? (
        <ListState read={readStateOf(query)} failedTitle="فاکتورهای این مشتری خوانده نشد" empty={asked ? 'فاکتوری با این جست‌وجو پیدا نشد.' : NO_INVOICE_TEXT} className="leading-6" />
      ) : (
        <fieldset className="space-y-2">
          <legend className="sr-only">فاکتورهای قطعی مشتری</legend>
          {invoices.map(invoice => (
            <label key={invoice.id} className={`flex items-center gap-2.5 p-3 min-h-[44px] rounded-xl border cursor-pointer ${chosen?.id === invoice.id ? 'border-blue-500 bg-blue-50/60' : 'border-slate-200 hover:bg-slate-50'}`}>
              <input type="radio" name="lead-invoice" checked={chosen?.id === invoice.id} onChange={() => onChoose(invoice)} />
              <span className="flex-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs">
                <span className="font-bold text-slate-800">فاکتور {formatPersianCode(invoice.refNumber)}</span>
                <span className="text-slate-500">{formatPersianDate(invoice.date)}</span>
                <span className="font-bold text-emerald-800">{rial.money(invoice.payableAmount, invoice.currency)}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {query.data && <ListPager page={query.data.page} totalPages={totalPages} total={query.data.total} limit={query.data.limit} onPage={setPage} disabled={query.isFetching} />}
    </>
  );
}
