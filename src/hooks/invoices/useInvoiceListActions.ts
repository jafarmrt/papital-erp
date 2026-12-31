import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { confirmAction } from '../../components/ConfirmDialogHost';
import { fetchJson } from '../../api';
import { errorMessageOf } from '../../utils';
import { invalidatePreset } from '../../lib/queryInvalidation';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { useInvoiceRowAccess } from './useInvoiceRowAccess';
import { isRecordConflict } from '../../lib/recordVersion';

/**
 * TD-080 (بخش ۳): ویرایش درجای توضیحات، چاپ، جزئیات، گردش‌کار، تسویه و ابطال سند —
 * منتقل‌شده بدون تغییر (همان درخواست‌ها و همان پیام‌ها) از InvoicesListPage.
 */
export function useInvoiceListActions(loadData: () => void) {
  const [editingNotesId, setEditingNotesId] = useState<number | null>(null);
  const [tempNotes, setTempNotes] = useState('');
  const [notesVersion, setNotesVersion] = useState<number>();

  const [printedDoc, setPrintedDoc] = useState<InvoiceListDocument | null>(null);
  const [selectedDocDetails, setSelectedDocDetails] = useState<InvoiceListDocument | null>(null);
  const [workflowDoc, setWorkflowDoc] = useState<InvoiceListDocument | null>(null);
  const [approvalDoc, setApprovalDoc] = useState<InvoiceListDocument | null>(null);
  const [settlementDoc, setSettlementDoc] = useState<InvoiceListDocument | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<unknown>(null);
  const [, setPrintLoading] = useState(false);
  const detailsRequestRef = useRef<AbortController | null>(null);
  // v9.0.340 (TD-795): دکمه‌های ردیف و پنجره جزئیات با مجوز API خودشان
  const access = useInvoiceRowAccess();
  const queryClient = useQueryClient();

  const handleUpdateNotes = async (id: number) => {
    try {
      await fetchJson(`/documents/${id}/notes`, {
        method: 'PUT',
        body: JSON.stringify({ notes: tempNotes, version: notesVersion })
      });
      toast.success('توضیحات با موفقیت ثبت شد.');
      loadData();
      setEditingNotesId(null);
    } catch (err) {
      console.error(err);
      if (isRecordConflict(err)) loadData();
      // v9.0.340 (TD-795): دلیل سرور (مثلاً نداشتن مجوز ویرایش سند) نمایش داده می‌شود، نه پیام کلی
      toast.error(errorMessageOf(err) || 'خطا در به‌روزرسانی توضیحات');
    }
  };

  const handlePrint = async (id: number) => {
    try {
      setPrintLoading(true);
      const doc = await fetchJson(`/documents/${id}`);
      setPrintedDoc(doc);
    } catch (err) {
      console.error(err);
      toast.error('خطا در بارگذاری اطلاعات فاکتور');
    } finally {
      setPrintLoading(false);
    }
  };

  // TD-235 (بند ۶): بارگذاری قبلی لغو می‌شود و پاسخ فقط وقتی نشان داده می‌شود که همان سند هنوز در پنجره باز باشد
  // (پیش‌تر پاسخ دیررس سند قبلی جای سند تازه را می‌گرفت یا پنجره بسته را دوباره باز می‌کرد).
  const handleOpenDetails = async (docSummary: InvoiceListDocument) => {
    detailsRequestRef.current?.abort();
    const controller = new AbortController();
    detailsRequestRef.current = controller;
    try {
      setDetailsLoading(true);
      setDetailsError(null);
      setSelectedDocDetails(docSummary);
      const fullDoc = await fetchJson(`/documents/${docSummary.id}`, { signal: controller.signal });
      if (fullDoc && !controller.signal.aborted) {
        setSelectedDocDetails(current => (current && current.id === docSummary.id ? fullDoc : current));
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error('Error loading document details:', err);
      setDetailsError(err);
    } finally {
      if (detailsRequestRef.current === controller) {
        detailsRequestRef.current = null;
        setDetailsLoading(false);
      }
    }
  };

  const clearDetailsError = useCallback(() => setDetailsError(null), []);

  const handleDeleteDoc = async (id: number, refNum: string | undefined) => {
    if (!(await confirmAction({ title: 'ابطال سند', message: `آیا از ابطال / حذف سند یا پیش‌فاکتور شماره "${refNum}" اطمینان دارید؟` }))) return;
    try {
      await fetchJson(`/documents/${id}`, { method: 'DELETE' });
      toast.success('سند / پیش‌فاکتور با موفقیت ابطال و حذف گردید.');
      // v9.0.341 (TD-796): ابطال کاردکس، سند حسابداری، کالاها، رزرو، پروژه و پرونده فروش را هم عوض می‌کند
      loadData();
      void invalidatePreset(queryClient, 'documentChange');
    } catch (err) {
      console.error(err);
      toast.error(errorMessageOf(err) || 'خطا در ابطال سند');
    }
  };

  const startEditingNotes = (doc: InvoiceListDocument) => {
    setEditingNotesId(doc.id);
    setTempNotes(doc.notes || '');
    setNotesVersion(doc.version);
  };

  const printFromDetails = (docId: number) => {
    setSelectedDocDetails(null);
    void handlePrint(docId);
  };

  const handleSettlementSuccess = () => {
    // v9.0.341 (TD-796): تسویه حساب‌های بانکی، خزانه، سند حسابداری و کارت حساب طرف حساب را هم عوض می‌کند
    loadData();
    void invalidatePreset(queryClient, 'settlementChange');
    if (selectedDocDetails && settlementDoc && selectedDocDetails.id === settlementDoc.id) {
      void handleOpenDetails(settlementDoc);
    }
  };

  return {
    access,
    editingNotesId, setEditingNotesId,
    tempNotes, setTempNotes,
    printedDoc, setPrintedDoc,
    selectedDocDetails, setSelectedDocDetails, detailsLoading, detailsError, clearDetailsError,
    workflowDoc, setWorkflowDoc,
    settlementDoc, setSettlementDoc,
    approvalDoc, setApprovalDoc,
    handleUpdateNotes, handlePrint, handleOpenDetails, handleDeleteDoc,
    startEditingNotes, printFromDetails, handleSettlementSuccess,
  };
}

export type InvoiceListActions = ReturnType<typeof useInvoiceListActions>;
