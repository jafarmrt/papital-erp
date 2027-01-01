import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { BadgePercent, Clock, Loader2, Paperclip, Printer, ShoppingCart, FileText, Truck, Undo2, X } from 'lucide-react';
import { useHasAnyPermission, useHasPermission } from '../../../contexts/AuthContext';
import { RecordAttachmentsWindow } from '../../attachments/RecordAttachmentsWindow';
import { documentAttachmentWriters } from '../../../lib/attachments/recordAttachments';
import { formatPersianCode, formatPersianDate } from '../../../utils';
import { WorkflowStepperWidget } from '../../workflow/WorkflowStepperWidget';
import { detailsTitleOf, type InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import { InvoiceDetailsInfoCards } from './InvoiceDetailsInfoCards';
import { InvoiceDetailsItemsTable } from './InvoiceDetailsItemsTable';
import { InvoiceDetailsTotals } from './InvoiceDetailsTotals';
import { InvoiceDetailsSettlementCard } from './InvoiceDetailsSettlementCard';
import { InvoiceDetailsDueDay } from './InvoiceDetailsDueDay';
import { InvoiceDetailsPaperNumber } from './InvoiceDetailsPaperNumber';
import { InvoiceDetailsValidDay } from './InvoiceDetailsValidDay';
import { InvoiceDetailsProject } from './InvoiceDetailsProject';
import { DocumentUnderListNotice } from '../../documents/UnderListNotice';
import { takesDiscountPercent } from '../../../lib/transactions/discountPercent';
import { InvoiceDetailsSeller } from './InvoiceDetailsSeller';
import { ActionMenu } from '../../ActionMenu';
import { ReadNotice } from '../../common/ListState';
import type { ReadState } from '../../../lib/readState';
import { DialogLayer } from '../../common/DialogLayer';
import { useAskBeforeLosing } from '../../../hooks/useAskBeforeClose';
import { PURCHASE_CORRECTION_PERMISSION, PURCHASE_CORRECTION_TYPES } from '../../../lib/documents/purchaseCorrection';
import { MARK_AWAITING_LABEL, takesInvoiceApproval } from '../../../lib/transactions/invoiceApproval';
import { SALES_FINALIZE_PERMISSION } from '../../../lib/permissions/documentPermissions';
import { SALES_CORRECTION_LABEL, SALES_CORRECTION_PERMISSION, takesSalesCorrection } from '../../../lib/documents/salesCorrection';
import { SalesCorrectionModal } from '../salesCorrection/SalesCorrectionModal';
import { InvoiceApprovalModal } from '../approval/InvoiceApprovalModal';
import { InvoiceApprovalPanel } from '../approval/InvoiceApprovalPanel';
import { PriceCorrectionModal } from '../correction/PriceCorrectionModal';
import { PurchaseCostsModal } from '../correction/PurchaseCostsModal';
import { HIDDEN_AMOUNTS_TEXT } from '../../../lib/transactions/documentAmounts';
import { PURCHASE_RETURN_TYPE } from '../../../lib/documents/purchaseReturn';
import { documentTypeRecordPermission } from '../../../lib/permissions/documentPermissions';
import { SupplierReturnModal } from '../supplierReturn/SupplierReturnModal';

interface InvoiceDetailsModalProps {
  selectedDocDetails: InvoiceListDocument;
  /** the whole document is being read and takes the place of the row of the list, so nothing of it is changed until then */
  loading?: boolean;
  /** the read of the whole document failed: the window says so, with a button that reads again, and shows what the list knows */
  loadError?: unknown;
  /** a row of the window has read the whole document, so an earlier failure is over */
  onReread?: () => void;
  setSelectedDocDetails: Dispatch<SetStateAction<InvoiceListDocument | null>>;
  setSettlementDoc: (doc: InvoiceListDocument | null) => void;
  printFromDetails: (docId: number) => void;
  loadData: () => void;
  /** reads the shown document again after a change made from this window */
  reload: () => unknown;
  /** v9.0.340 (TD-795): دکمه تسویه فقط با مجوز خزانه */
  canSettle: boolean;
}

/** TD-080 (بخش ۳): مودال سریع جزئیات سند (طرف حساب، گردش‌کار، ریز اقلام، جمع‌ها و تسویه) */

export function InvoiceDetailsModal({ selectedDocDetails, loading = false, loadError = null, onReread, setSelectedDocDetails, setSettlementDoc, printFromDetails, loadData, reload, canSettle }: InvoiceDetailsModalProps) {
  // v11 «افزودن پیوست»: the keys the server asks for this document's type and status; a reader only sees its files
  const canWriteAttachments = useHasAnyPermission(documentAttachmentWriters(selectedDocDetails.type ?? '', selectedDocDetails.status));
  const [note, setNote] = useState('');
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  // v12: the price of a receipt whose goods are already in stock
  const mayCorrectPrice = useHasPermission(PURCHASE_CORRECTION_PERMISSION);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [costsOpen, setCostsOpen] = useState(false);
  // v12: and its goods that go back to the supplier, a stock-out document of their own
  const mayReturn = useHasPermission(documentTypeRecordPermission(PURCHASE_RETURN_TYPE, 'final'));
  const [returnOpen, setReturnOpen] = useState(false);
  // v12 request 23: a sales invoice waits for its own approval before its voucher is approved
  const mayApprove = useHasPermission(SALES_FINALIZE_PERMISSION);
  const [approvalOpen, setApprovalOpen] = useState(false);
  // v12 request 9: another price of an invoice already issued
  const mayCorrectSale = useHasPermission(SALES_CORRECTION_PERMISSION);
  const [salesCorrectionOpen, setSalesCorrectionOpen] = useState(false);
  const invoiceActions = [
    ...(mayApprove && takesInvoiceApproval(selectedDocDetails) && !selectedDocDetails.awaitingApproval ? [{ label: MARK_AWAITING_LABEL, icon: Clock, onClick: () => setApprovalOpen(true) }] : []),
    ...(mayCorrectSale && takesSalesCorrection(selectedDocDetails) ? [{ label: SALES_CORRECTION_LABEL, icon: BadgePercent, onClick: () => setSalesCorrectionOpen(true) }] : []),
  ];
  const isPurchase = selectedDocDetails.status === 'final' && PURCHASE_CORRECTION_TYPES.includes(selectedDocDetails.type ?? '');
  const [saving, setSaving] = useState(false);
  /** the row being changed in place, one at a time (`DocumentDetailRowProps.locked`) */
  const [editing, setEditing] = useState<'project' | 'dueDay' | 'validDay' | 'paperNumber' | 'seller' | null>(null);
  const [rowUnsaved, setRowUnsaved] = useState(false);
  const editProject = useCallback((open: boolean, unsaved: boolean) => { setEditing(open ? 'project' : null); setRowUnsaved(unsaved); }, []);
  const editDueDay = useCallback((open: boolean, unsaved: boolean) => { setEditing(open ? 'dueDay' : null); setRowUnsaved(unsaved); }, []);
  const editValidDay = useCallback((open: boolean, unsaved: boolean) => { setEditing(open ? 'validDay' : null); setRowUnsaved(unsaved); }, []);
  const editPaperNumber = useCallback((open: boolean, unsaved: boolean) => { setEditing(open ? 'paperNumber' : null); setRowUnsaved(unsaved); }, []);
  const editSeller = useCallback((open: boolean, unsaved: boolean) => { setEditing(open ? 'seller' : null); setRowUnsaved(unsaved); }, []);
  const openedId = selectedDocDetails.id;
  const applyChange = useCallback((change: Partial<InvoiceListDocument>) => {
    setSelectedDocDetails(current => (current?.id === openedId ? { ...current, ...change } : current));
  }, [openedId, setSelectedDocDetails]);
  const rowProps = { doc: selectedDocDetails, onSavingChange: setSaving, onChanged: applyChange, onReread };
  const askFirst = useAskBeforeLosing({ note, rowUnsaved });
  const read: ReadState = { loading, error: loadError, known: selectedDocDetails.items !== undefined, retry: reload };
  const close = () => askFirst(() => setSelectedDocDetails(null));
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <DialogLayer onClose={close} disabled={saving} />
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/90">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-2xl shrink-0 flex items-center justify-center text-white font-bold shadow-xs ${
              selectedDocDetails.type === 'receipt' ? 'bg-emerald-600' : selectedDocDetails.type === 'invoice' ? 'bg-blue-600' : 'bg-slate-700'
            }`}>
              {selectedDocDetails.type === 'receipt' ? <ShoppingCart size={20} /> : <FileText size={20} />}
            </div>
            <div>
              <h3 className="font-black text-slate-800 text-sm flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>
                  {detailsTitleOf(selectedDocDetails.type, selectedDocDetails.status)}
                </span>
                <span className="font-mono text-xs text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                  شماره: {formatPersianCode(selectedDocDetails.ref_number)}
                </span>
                {loading && <Loader2 role="status" aria-label="در حال خواندن جزئیات کامل سند" size={14} className="animate-spin text-slate-400" />}
              </h3>
              <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                تاریخ ثبت: {formatPersianDate(selectedDocDetails.date)} | ثبت توسط: {selectedDocDetails.user || 'سامانه'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 ms-auto">
            <button type="button" onClick={() => setAttachmentsOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer">
              <Paperclip size={15} />
              <span>پیوست‌ها</span>
            </button>
            {isPurchase && (mayCorrectPrice || mayReturn) && (
              <ActionMenu title="کارهای بیشتر این خرید" items={[
                ...(mayReturn ? [{ label: 'برگشت به تأمین‌کننده', icon: Undo2, onClick: () => setReturnOpen(true) }] : []),
                ...(mayCorrectPrice ? [
                  { label: 'اصلاح بهای خرید', icon: BadgePercent, onClick: () => setCorrectionOpen(true) },
                  { label: 'هزینه‌های خرید', icon: Truck, onClick: () => setCostsOpen(true) },
                ] : []),
              ].map(item => ({ ...item, disabled: saving || editing !== null }))} />
            )}
            {invoiceActions.length > 0 && (
              <ActionMenu title="کارهای بیشتر این فاکتور" items={invoiceActions.map(item => ({ ...item, disabled: saving || loading || editing !== null }))} />
            )}
            <button disabled={saving}
              onClick={() => askFirst(() => printFromDetails(selectedDocDetails.id))}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Printer size={15} />
              <span>چاپ فاکتور رسمی</span>
            </button>
            <button aria-label="بستن" disabled={saving}
              onClick={close}
              className="p-1.5 rounded-xl hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Modal Body (Scrollable) */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {read.known && <ReadNotice read={read} title="جزئیات کامل این سند از سرور خوانده نشد" />}
          <InvoiceApprovalPanel doc={selectedDocDetails} canApprove={mayApprove} disabled={saving || loading || editing !== null} onApprove={() => setApprovalOpen(true)} />
          {/* Parties & Metadata Info Cards */}
          <InvoiceDetailsInfoCards selectedDocDetails={selectedDocDetails} />
          <InvoiceDetailsPaperNumber key={`paper-${openedId}`} {...rowProps} locked={loading || (editing !== null && editing !== 'paperNumber')} onEditingChange={editPaperNumber} />
          <InvoiceDetailsSeller key={`seller-${openedId}`} {...rowProps} locked={loading || (editing !== null && editing !== 'seller')} onEditingChange={editSeller} />
          <InvoiceDetailsProject key={`project-${openedId}`} {...rowProps} locked={loading || (editing !== null && editing !== 'project')} onEditingChange={editProject} />
          <InvoiceDetailsDueDay key={`due-${openedId}`} {...rowProps} locked={loading || (editing !== null && editing !== 'dueDay')} onEditingChange={editDueDay} />
          <InvoiceDetailsValidDay key={`valid-${openedId}`} {...rowProps} locked={loading || (editing !== null && editing !== 'validDay')} onEditingChange={editValidDay} />

          {takesDiscountPercent(selectedDocDetails.type) && <DocumentUnderListNotice documentId={openedId} currency={selectedDocDetails.currency} />}

          {/* Workflow Stepper in Document Details: the widget draws its own card and nothing without a running
              workflow, so it has no frame here (v10.2.0: an empty frame was left where the start box was removed) */}
          <WorkflowStepperWidget
            onNoteChange={setNote}
            entityType="document"
            entityId={selectedDocDetails.id}
            title={`چرخه تاییدات و گردش‌کار سند شماره ${formatPersianCode(selectedDocDetails.ref_number)}`}
            onStateChange={() => {
              loadData();
            }}
          />

          {/* Items Table */}
          <InvoiceDetailsItemsTable selectedDocDetails={selectedDocDetails} read={read} />

          {/* Financial Totals Summary Bar */}
          {selectedDocDetails.amountsHidden
            ? <p className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs leading-6 text-slate-600">{HIDDEN_AMOUNTS_TEXT}</p>
            : <InvoiceDetailsTotals selectedDocDetails={selectedDocDetails} />}

          {/* Settlement Status Card in Document Details */}
          {!selectedDocDetails.amountsHidden && (selectedDocDetails.type === 'invoice' || selectedDocDetails.type === 'receipt') && (
            <InvoiceDetailsSettlementCard selectedDocDetails={selectedDocDetails} setSettlementDoc={setSettlementDoc} canSettle={canSettle} />
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-3.5 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button disabled={saving}
            onClick={close}
            className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-xl text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            بستن پنجره
          </button>
        </div>
      </div>
      {approvalOpen && (
        <InvoiceApprovalModal document={selectedDocDetails} onClose={() => setApprovalOpen(false)} onConflict={reload}
          onDone={() => { setApprovalOpen(false); reload(); }} />
      )}
      {salesCorrectionOpen && (
        <SalesCorrectionModal document={selectedDocDetails} onClose={() => setSalesCorrectionOpen(false)}
          onRecorded={() => { setSalesCorrectionOpen(false); loadData(); reload(); }} />
      )}
      {correctionOpen && (
        <PriceCorrectionModal document={selectedDocDetails} onClose={() => setCorrectionOpen(false)}
          onRecorded={() => { setCorrectionOpen(false); loadData(); reload(); }} />
      )}
      {returnOpen && (
        <SupplierReturnModal document={selectedDocDetails} onClose={() => setReturnOpen(false)}
          onRecorded={() => { setReturnOpen(false); loadData(); reload(); }} />
      )}
      {costsOpen && <PurchaseCostsModal document={selectedDocDetails} onClose={() => { setCostsOpen(false); reload(); }} />}
      {attachmentsOpen && (
        <RecordAttachmentsWindow entityType="document" entityId={selectedDocDetails.id} title={`پیوست‌های سند ${formatPersianCode(selectedDocDetails.ref_number)}`}
          canWrite={canWriteAttachments} onClose={() => setAttachmentsOpen(false)} />
      )}
    </div>
  );
}
