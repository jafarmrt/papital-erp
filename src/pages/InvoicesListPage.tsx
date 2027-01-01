import { InvoiceSettlementModal } from '../components/invoices/InvoiceSettlementModal';
import { InvoicePrintScreen } from '../components/invoices/list/InvoicePrintScreen';
import { InvoiceListKpiCards } from '../components/invoices/list/InvoiceListKpiCards';
import { InvoiceListHeader } from '../components/invoices/list/InvoiceListHeader';
import { InvoiceListFilters } from '../components/invoices/list/InvoiceListFilters';
import { InvoiceListTable } from '../components/invoices/list/InvoiceListTable';
import { InvoiceListPagination } from '../components/invoices/list/InvoiceListPagination';
import { InvoiceDetailsModal } from '../components/invoices/list/InvoiceDetailsModal';
import { InvoiceApprovalModal } from '../components/invoices/approval/InvoiceApprovalModal';
import { InvoiceWorkflowModal } from '../components/invoices/list/InvoiceWorkflowModal';
import { useInvoiceListQuery } from '../hooks/invoices/useInvoiceListQuery';
import { useDocumentDeepLink } from '../hooks/invoices/useDocumentDeepLink';
import { useInvoiceListActions } from '../hooks/invoices/useInvoiceListActions';

/**
 * «لیست اسناد، فاکتورها و رسیدهای انبار». TD-080 (بخش ۳): فقط ترکیب بخش‌ها؛ فیلترها و کوئری لیست،
 * عملیات ردیف‌ها و مودال‌ها در hooks/invoices، منطق جمع‌ها و نگاشت نوع/وضعیت در lib/invoices هستند.
 */
export default function InvoicesListPage() {
  const query = useInvoiceListQuery();
  const actions = useInvoiceListActions(query.loadData);
  const { loadData } = query;
  useDocumentDeepLink(actions.setSelectedDocDetails);
  const { printedDoc, selectedDocDetails, workflowDoc, settlementDoc, approvalDoc } = actions;

  if (printedDoc) {
    return <InvoicePrintScreen printedDoc={printedDoc} setPrintedDoc={actions.setPrintedDoc} />;
  }

  return (
    <div className="space-y-5">
      {/* Top Quick KPI Cards */}
      <InvoiceListKpiCards summaryMetrics={query.summaryMetrics} read={query.summaryRead} />

      {/* Main Document Table Container */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs flex flex-col min-h-[500px] overflow-hidden">
        {/* Header Bar */}
        <InvoiceListHeader
          totalItems={query.totalItems}
          read={query.read}
          loading={query.loading}
          loadData={loadData}
          pageSize={query.pageSize}
          setPageSize={query.setPageSize}
        />

        {/* Filter Toolbar */}
        <InvoiceListFilters query={query} />

        {/* Table Content */}
        <InvoiceListTable safeDocs={query.safeDocs} loading={query.loading} actions={actions} read={query.read} />

        {/* Pagination Bar */}
        <InvoiceListPagination query={query} />
      </div>

      {/* Quick Document Details Modal */}
      {selectedDocDetails && (
        <InvoiceDetailsModal
          selectedDocDetails={selectedDocDetails}
          loading={actions.detailsLoading}
          loadError={actions.detailsError}
          onReread={actions.clearDetailsError}
          setSelectedDocDetails={actions.setSelectedDocDetails}
          setSettlementDoc={actions.setSettlementDoc}
          printFromDetails={actions.printFromDetails}
          loadData={loadData}
          reload={() => actions.handleOpenDetails(selectedDocDetails)}
          canSettle={actions.access.settle}
        />
      )}

      {/* Quick Workflow Action Modal */}
      {workflowDoc && (
        <InvoiceWorkflowModal workflowDoc={workflowDoc} setWorkflowDoc={actions.setWorkflowDoc} loadData={loadData} />
      )}

      {approvalDoc && (
        <InvoiceApprovalModal key={approvalDoc.id} document={approvalDoc} onClose={() => actions.setApprovalDoc(null)} onDone={() => actions.setApprovalDoc(null)} />
      )}

      {/* Quick Invoice Settlement Modal */}
      <InvoiceSettlementModal
        isOpen={!!settlementDoc}
        onClose={() => actions.setSettlementDoc(null)}
        onSuccess={actions.handleSettlementSuccess}
        document={settlementDoc}
      />
    </div>
  );
}
