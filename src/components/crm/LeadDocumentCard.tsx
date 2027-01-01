import { useNavigate } from 'react-router-dom';
import { Edit3, Eye, FileText, Printer } from 'lucide-react';
import type { CRMLead } from '../../types';
import { useHasPermission } from '../../contexts/AuthContext';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { takesValidUntil } from '../../lib/documents/proformaValidity';
import { formatPersianCode, formatPersianDate } from '../../utils';
import { CancelProformaMenu } from '../documents/CancelProformaMenu';
import { ProformaValidDay } from '../documents/ProformaValidDay';

const STATUS_TEXT: Record<string, { label: string; className: string }> = {
  proforma: { label: 'در انتظار تأیید', className: 'bg-amber-100 text-amber-900 border-amber-200' },
  draft: { label: 'پیش‌نویس؛ تأیید نشده است', className: 'bg-slate-100 text-slate-700 border-slate-200' },
  final: { label: 'قطعی', className: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
};
const BUTTON = 'min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors';

/**
 * v12 evaluation: the proforma of a sales file, or the invoice of a won one, with its number, amount and status. Before, the
 * file only knew that it has one, and the seller had to search the list of documents for it.
 */
export function LeadDocumentCard({ lead, onPrint }: { lead: CRMLead; onPrint: (documentId: number) => void }) {
  const navigate = useNavigate();
  const rial = useRialDisplay();
  const mayOpenList = useHasPermission('documents.view');
  const mayEdit = useHasPermission('documents.edit');
  // the edit is on the page of the sales form, which its own key opens
  const mayOpenForm = useHasPermission('documents.create');
  const doc = lead.document;
  if (!doc) return null;
  const open = takesValidUntil(doc.type, doc.status);
  const status = STATUS_TEXT[doc.status] ?? STATUS_TEXT.draft;
  return (
    <section aria-label="سند فروش این پرونده" className="border border-slate-200 rounded-2xl p-3.5 mb-4 space-y-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span className="font-black text-slate-900 flex items-center gap-1.5">
          <FileText size={15} className="text-blue-600" aria-hidden="true" />
          {open ? 'پیش‌فاکتور' : 'فاکتور'} {formatPersianCode(doc.refNumber)}
        </span>
        <span className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${status.className}`}>{status.label}</span>
        <span className="font-black text-emerald-800">{rial.money(doc.payable, doc.currency)}</span>
        <span className="text-slate-500">{formatPersianDate(doc.date)}</span>
        <ProformaValidDay doc={doc} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {mayOpenList && (
          <button type="button" onClick={() => void navigate(`/invoices?document=${doc.id}`)} className={BUTTON}><Eye size={13} aria-hidden="true" /> دیدن</button>
        )}
        {open && mayEdit && mayOpenForm && (
          <button type="button" onClick={() => void navigate('/invoices/create', { state: { editDocument: { id: doc.id, refNumber: doc.refNumber } } })} className={BUTTON}>
            <Edit3 size={13} aria-hidden="true" /> ویرایش
          </button>
        )}
        <button type="button" onClick={() => onPrint(doc.id)} className={BUTTON}><Printer size={13} aria-hidden="true" /> چاپ</button>
        {doc.canCancel && <CancelProformaMenu proforma={{ id: doc.id, version: doc.version, refNumber: doc.refNumber }} />}
      </div>
    </section>
  );
}
