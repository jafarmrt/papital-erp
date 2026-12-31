import { useEffect, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { useHasPermission } from '../contexts/AuthContext';
import { StockHistoryImportModal } from '../components/historyImport/StockHistoryImportModal';
import { useHistoryImportOpen } from '../hooks/queries/useHistoryImportStatusQuery';
import { User } from '../types';
import GlobalReservationsPanel from '../components/documents/GlobalReservationsPanel';
import DocItemsTable from '../components/documents/DocItemsTable';
import { FinancialAttachmentUploader } from '../components/accounting/FinancialAttachmentUploader';
import { ItemFormModal } from '../components/items/ItemFormModal';
import { StockDocumentHeader } from '../components/documents/stock/StockDocumentHeader';
import { StockActionToggle } from '../components/documents/stock/StockActionToggle';
import { StockDocumentDetailsFields } from '../components/documents/stock/StockDocumentDetailsFields';
import { ProjectReservedItemsCard } from '../components/documents/stock/ProjectReservedItemsCard';
import { StockItemPicker } from '../components/documents/stock/StockItemPicker';
import { StockSubmitBar } from '../components/documents/stock/StockSubmitBar';
import { ItemConversionModal } from '../components/documents/conversion/ItemConversionModal';
import { useStockDocumentReferenceData } from '../hooks/documents/useStockDocumentReferenceData';
import { useStockDocumentForm } from '../hooks/documents/useStockDocumentForm';
import { useStockDocumentSubmit } from '../hooks/documents/useStockDocumentSubmit';
import { createStockDocumentItemActions } from '../hooks/documents/stockDocumentItemActions';
import { useStockPageAccess } from '../hooks/documents/useStockPageAccess';
import { stockPageBlockedReason, stockPageNoAccessNotice, stockPageTypeOptions } from '../lib/documents/stockDocumentAccess';
import { CONVERSION_PERMISSIONS } from '../lib/documents/itemConversion';
import { stockInLabels } from '../lib/documents/stockInLabels';
import { hasStockDocumentWork } from '../lib/documents/stockDocumentWork';
import { confirmLeaveUnsaved, useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard';

/**
 * فرم «ورود و خروج به انبار» (رسید و حواله). TD-080 (بخش ۳): فقط ترکیب بخش‌ها؛ لیست‌های مرجع،
 * وضعیت فرم، کنترل‌کننده‌های اقلام، ثبت و منطق رزرو در hooks/documents و lib/documents هستند.
 */
export default function DocumentsPage({ user: currentUser }: { user: User }) {
  const refData = useStockDocumentReferenceData();
  const form = useStockDocumentForm(currentUser, refData);
  // v11 phase 6.1ch (C13): the item list with the selected project's reserved items it lacks (read by id)
  const actions = createStockDocumentItemActions(form, form.itemsWithReserved, refData.reservedRead.known);
  const { handleSubmit } = useStockDocumentSubmit(form, refData, currentUser);
  const { warehouses, warehousesRead, reservedRead, personnelList, personnelRead, projectsList, suppliersList, categories } = refData;
  const { actionType, docItems, docType, setActionType, setDocType } = form;
  // v9.0.241 (TD-791، تصمیم ت۱ «الف» بسته ۸): جهت، نوع سند و دکمه ثبت با همان مجوزی که سرور برای ثبت قطعی آن نوع می‌سنجد،
  // نه با کد نقش؛ نوع یا جهتی که ثبتش از کاربر برنمی‌آید پیشنهاد نمی‌شود
  const access = useStockPageAccess();
  useEffect(() => {
    if (access.directions.length > 0 && !access.directions.includes(actionType)) {
      setActionType(access.directions[0]);
      return;
    }
    const allowed = access.types[actionType];
    if (allowed.length > 0 && !allowed.includes(docType)) setDocType(allowed[0]);
  }, [access, actionType, docType, setActionType, setDocType]);
  const blockedReason = stockPageBlockedReason(access, actionType, docType);
  // v11 history import (1405 replay, tool 2): past warehouse movements from Excel, for the holder of its key only
  // tool 9: and only until «پایان ورود سابقه» closed the imports
  const mayImportHistory = useHasPermission('warehouse.history_import');
  const canImportHistory = useHistoryImportOpen(mayImportHistory);
  const [historyOpen, setHistoryOpen] = useState(false);
  // v12: a conversion takes goods out and brings goods in, so it asks for both keys
  const mayTakeOut = useHasPermission(CONVERSION_PERMISSIONS.out);
  const mayConvert = useHasPermission(CONVERSION_PERMISSIONS.in) && mayTakeOut;
  const [converting, setConverting] = useState(false);
  // full review, package 9: leaving a half filled receipt asks first, and so does the switch between «ورود» and «خروج»,
  // which starts an empty form
  const unsaved = hasStockDocumentWork(form);
  useUnsavedChangesGuard(unsaved);
  const switchDirection = async (next: 'in' | 'out') => {
    if (next === actionType || (unsaved && !(await confirmLeaveUnsaved()))) return;
    setActionType(next);
  };
  // the production receipt keeps no rows or party of another type, and gives none away
  const switchDocType = async (next: string) => {
    const empties = (next === 'production_receipt') !== (docType === 'production_receipt');
    if (empties && (docItems.length > 0 || form.buyerName || form.selectedItem || form.currency !== 'IRR') && !(await confirmLeaveUnsaved())) return;
    setDocType(next);
  };

  return (
    <div className="space-y-6">
      {/* Page Header Harmonized with Projects Page */}
      <StockDocumentHeader
        actionType={actionType}
        totalReservedItemsCount={form.totalReservedItemsCount}
        reservedRead={reservedRead}
        onToggleReservations={() => form.setShowGlobalReservationsModal(!form.showGlobalReservationsModal)}
        onConvert={mayConvert ? () => setConverting(true) : undefined}
      />
      {converting && <ItemConversionModal onClose={() => setConverting(false)} />}

      {canImportHistory && (
        <div className="flex justify-end">
          <button type="button" onClick={() => setHistoryOpen(true)}
            className="flex items-center gap-2 px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl text-emerald-900 font-bold text-xs">
            <FileSpreadsheet size={15} />
            ورود سابقهٔ انبار از اکسل
          </button>
        </div>
      )}
      {canImportHistory && (
        <StockHistoryImportModal isOpen={historyOpen} onClose={() => setHistoryOpen(false)} warehouses={warehouses}
          suppliers={suppliersList.filter(c => (c.partyType ?? c.party_type ?? 'customer') !== 'customer')}
          customers={suppliersList.filter(c => (c.partyType ?? c.party_type ?? 'customer') !== 'supplier')} />
      )}

      {/* V9 Phase 5.2: پنل رزروهای سراسری استخراج‌شده */}
      <GlobalReservationsPanel
        isOpen={form.showGlobalReservationsModal}
        onClose={() => form.setShowGlobalReservationsModal(false)}
        reservations={form.allGlobalReservations}
        read={reservedRead}
      />

      {/* Main Card Container */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden flex flex-col">
        {/* Action Type Toggle Header */}
        <StockActionToggle
          actionType={actionType}
          onChange={next => void switchDirection(next)}
          isEnabled={dir => access.directions.length === 0 || access.directions.includes(dir)}
        />

        {access.directions.length === 0 && (
          <div role="alert" className="mx-5 sm:mx-6 mt-5 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold rounded-xl px-4 py-3">
            {stockPageNoAccessNotice()}
          </div>
        )}

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-6">
          <StockDocumentDetailsFields
            form={{ ...form, setDocType: next => void switchDocType(typeof next === 'function' ? next(docType) : next) }}
            currentUser={currentUser}
            warehouses={warehouses}
            warehousesRead={warehousesRead}
            projectsList={projectsList}
            personnelList={personnelList}
            personnelRead={personnelRead}
            suppliersList={suppliersList}
            typeOptions={stockPageTypeOptions(access, actionType)}
          />

          {/* Selected Project Reserved Items Info Card */}
          {actionType === 'out' && form.selectedProjectObj && (
            <ProjectReservedItemsCard
              project={form.selectedProjectObj}
              reservedItems={form.selectedProjectReservedItems}
              read={reservedRead}
              docItems={docItems}
              onAddAll={actions.handleAddAllProjectReservedItems}
              onAddSingle={actions.handleAddSingleProjectReservedItem}
            />
          )}

          {/* Item Selection Section */}
          <StockItemPicker
            form={form}
            reservedRead={reservedRead}
            onItemSelect={actions.handleItemSelect}
            onUnitSelect={actions.handleUnitSelect}
            onAddItem={actions.handleAddItem}
            onCreateItem={() => {
              form.setModalItemToEdit(null);
              form.setIsItemModalOpen(true);
            }}
          />

          {/* V9 Phase 5.2: جدول اقلام سند استخراج‌شده */}
          <DocItemsTable
            docItems={docItems}
            actionType={actionType}
            currencyLabel={docType === 'production_receipt' ? 'IRR' : form.currency}
            totalSum={form.totalSum}
            getItemReservationSummary={form.getItemReservationSummary}
            onUpdateItemQty={actions.handleUpdateItemQty}
            onUpdateItemPrice={actions.handleUpdateItemPrice}
            onUpdateItemUnit={actions.handleUpdateItemUnit}
            onRemove={actions.handleRemove}
            priceLocked={form.returnTermsLocked}
            docType={docType}
            reservationsKnown={reservedRead.known}
            canEditItem={form.canCreateOrEditItem}
            onEditItem={(item) => {
              form.setModalItemToEdit(item);
              form.setIsItemModalOpen(true);
            }}
          />

          {/* پیوست مدارک، فاکتور، بارنامه و اسناد مثبته */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
            <FinancialAttachmentUploader
              attachments={form.attachments}
              onChange={form.setAttachments}
              title={actionType === 'in' ? stockInLabels(docType).attachmentsTitle : 'الصاق تصویر حواله امضا شده و رسید تحویل کالا'}
              description="امکان الصاق چندین تصویر و فایل اسناد با فشرده‌سازی خودکار هوشمند تا ۳۰۰ کیلوبایت برای هر فایل"
            />
          </div>

          {/* Submit Action Button */}
          <StockSubmitBar
            actionType={actionType}
            itemCount={docItems.length}
            totalQuantitySum={form.totalQuantitySum}
            disabled={docItems.length === 0 || blockedReason !== null || form.isSaving}
            isSaving={form.isSaving}
            blockedReason={blockedReason}
            docType={docType}
          />
        </form>
      </div>

      {/* مودال تعریف کالای جدید یا افزودن/ویرایش تصویر کالا */}
      {form.isItemModalOpen && (
        <ItemFormModal
          isOpen={form.isItemModalOpen}
          onClose={() => {
            form.setIsItemModalOpen(false);
            form.setModalItemToEdit(null);
          }}
          item={form.modalItemToEdit}
          editingItem={form.modalItemToEdit}
          categories={categories || []}
          warehouses={warehouses}
          onSuccess={form.handleItemModalSuccess}
        />
      )}
    </div>
  );
}
