import { Printer, Trash2, Eye, CreditCard, GitBranch, BadgeCheck, Clock } from 'lucide-react';
import { ActionMenu, type ActionMenuItem } from '../../ActionMenu';
import type { InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import type { InvoiceListActions } from '../../../hooks/invoices/useInvoiceListActions';
import { APPROVE_INVOICE_LABEL, MARK_AWAITING_LABEL, takesInvoiceApproval } from '../../../lib/transactions/invoiceApproval';
import { documentVoidPermission, STOCK_DOCUMENT_VOID_PERMISSION } from '../../../lib/permissions/documentPermissions';

interface InvoiceRowActionsProps {
  doc: InvoiceListDocument;
  isCommercial: boolean;
  settlementStatus: string;
  actions: InvoiceListActions;
}

/** TD-080 (بخش ۳): ستون «عملیات» یک ردیف (تسویه سریع، جزئیات، چاپ، گردش‌کار، ابطال) */
export function InvoiceRowActions({ doc, isCommercial, settlementStatus, actions }: InvoiceRowActionsProps) {
  const { access, setSettlementDoc, handleOpenDetails, handlePrint, setWorkflowDoc, setApprovalDoc, handleDeleteDoc } = actions;
  // v9.0.340 (TD-795): هر گزینه فقط با مجوز API خودش
  const menuItems: ActionMenuItem[] = [
    {
      label: 'چاپ سند / فاکتور رسمی',
      icon: Printer,
      onClick: () => { void handlePrint(doc.id); },
    },
  ];
  if (access.workflow) {
    menuItems.push({
      label: 'چرخه تأییدات و گردش کار',
      icon: GitBranch,
      onClick: () => setWorkflowDoc(doc),
    });
  }
  // v12 request 23: a final sales invoice waits for its own approval before its voucher is approved
  if (access.approve && takesInvoiceApproval(doc)) {
    menuItems.push({
      label: doc.awaitingApproval ? APPROVE_INVOICE_LABEL : MARK_AWAITING_LABEL,
      icon: doc.awaitingApproval ? BadgeCheck : Clock,
      onClick: () => setApprovalDoc(doc),
    });
  }
  // v11 phase 6.1j (S7): a stock document is voided with «باطل کردن سند انبار», an invoice with «حذف فاکتور»
  if (documentVoidPermission(doc.type ?? '') === STOCK_DOCUMENT_VOID_PERMISSION ? access.voidStock : access.void) {
    menuItems.push({
      label: 'ابطال / حذف سند',
      icon: Trash2,
      onClick: () => { void handleDeleteDoc(doc.id, doc.ref_number); },
      variant: 'danger',
    });
  }
  return (
    <td className="p-3 text-center whitespace-nowrap" data-phone="actions">
      <div className="flex items-center justify-center gap-1">
        {isCommercial && doc.status === 'final' && access.settle && (
          <button 
            onClick={() => setSettlementDoc(doc)} 
            className={`p-1.5 rounded-lg text-xs transition-colors cursor-pointer flex items-center gap-1 font-bold ${
              settlementStatus === 'fully_paid'
                ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/60'
                : 'text-white bg-emerald-700 hover:bg-emerald-800 shadow-2xs'
            }`}
            title={settlementStatus === 'fully_paid' ? 'مشاهده سوابق تسویه' : 'تسویه سریع فاکتور'}
          >
            <CreditCard size={13} />
            <span className="text-[11px]">
              {settlementStatus === 'fully_paid' ? 'تسویه‌شده' : 'تسویه سریع'}
            </span>
          </button>
        )}
        <button 
          onClick={() => handleOpenDetails(doc)} 
          className="p-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs transition-colors cursor-pointer"
          title="مشاهده ریز اقلام و ارقام سند"
        >
          <Eye size={14} />
        </button>
        <ActionMenu
          align="left"
          title="عملیات سند"
          items={menuItems}
        />
      </div>
    </td>
  );
}
