import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { toast } from 'react-hot-toast';
import { User } from '../../types';
import { extractDateString, errorMessageOf, codeInText, formatPersianNumber, getTodayJalaliDate, toStorageDate } from '../../utils';
import { exchangeRateError } from '../../components/documents/ExchangeRateField';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { refNumberToSend } from '../../lib/documents/documentRefRules';
import { reservedQuantityText } from '../../lib/inventory/warehouseSellable';
import { selectedPartyId } from '../../lib/documents/partySelection';
import { dueDateError, takesDueDate } from '../../lib/transactions/documentDueDate';
import { STOCK_VOUCHER_DRAFT_NOTE } from '../../lib/documents/stockInLabels';
import { DONATED_GOODS_DOCUMENT_TYPES, receiptZeroPriceCheck } from '../../lib/documents/receiptZeroPrice';
import { donatedField } from '../../lib/transactions/donatedLines';
import { isRecipientCandidate } from '../../lib/workshop/recipient';
import { confirmAction } from '../../components/ConfirmDialogHost';
import type { StockDocumentForm } from './useStockDocumentForm';
import type { StockDocumentReferenceData } from './useStockDocumentReferenceData';
import { enteredUnitFields, mainQuantityOf } from '../../lib/units/secondUnit';
import { WAREHOUSES_NOT_READ, aboveStockUnread } from '../../lib/readState';

/**
 * TD-080 (بخش ۳): ثبت نهایی سند رسید/حواله انبار — منتقل‌شده بدون تغییر رفتار از DocumentsPage
 * (همان اعتبارسنجی‌ها، بدنه درخواست و پیام‌ها). v7.0.102 (TD-233): رزرو پروژه دیگر در مرورگر کم نمی‌شود؛ سرور آن را
 * در همان تراکنش حواله کم می‌کند و مقدار کسرشده را در پاسخ برمی‌گرداند.
 */

interface CreateDocumentResponse {
  docId?: number;
  projectReservation?: { releasedQuantity?: number } | null;
}
export function useStockDocumentSubmit(form: StockDocumentForm, refData: StockDocumentReferenceData, currentUser: User) {
  const queryClient = useQueryClient();
  const { warehouses, warehousesRead, reservedRead } = refData;
  const {
    actionType, docType, refNumber, suggestedRef, date, location, buyerName, currency, exchangeRate, returnInvoiceId, returnVatPercent, setReturnVatPercent,
    notes, docItems, selectedProjectId, selectedProjectObj, attachments, getItemReservationSummary, selectedSupplierObj,
    setIsSaving, setDocItems, fetchNextRef, changeReturnInvoiceRef, setBuyerName, receiverPersonnelId, setReceiverPersonnelId, selectedPersonnelObj,
    setSelectedSupplierObj, setNotes, setUnitPrice, setQuantity, setSelectedProjectId,
    setSelectedProjectObj, setAttachments, setCurrency, setExchangeRate, dueDate, setDueDate, setSelectedItem, setSelectedItemObj,
  } = form;

  // v9.0.341 (TD-796، یافته B08-27): همان فهرست‌هایی که ثبت فاکتور باطل می‌کند (اسناد، کاردکس، سند حسابداری، کالاها، پیشخوان،
  // رزروها، پروژه، پرونده فروش و طرف حساب)؛ پیش‌تر فقط پروژه، طرف حساب، کالا و رزرو تازه می‌شدند
  const reloadReferenceLists = () => {
    void invalidatePreset(queryClient, 'documentChange');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // v10.2.4 (TD-1291): کادر نادرست (نرخ تسعیر «۱۲٬۵») با خطای خودش جلوی ارسال را می‌گیرد؛ پیام «نرخ تسعیر الزامی است»
    // یا هر پیام دیگری کنار آن نمی‌آید، مثل فرم فاکتور
    const formEl = e.currentTarget as HTMLFormElement | null;
    if (formEl && typeof formEl.checkValidity === 'function' && !formEl.checkValidity()) {
      formEl.reportValidity();
      return;
    }
    if (warehouses.length === 0) {
      if (!warehousesRead.known) { toast.error(WAREHOUSES_NOT_READ); return; }
      toast.error('هیچ انباری در سامانه تعریف نشده است. لطفاً ابتدا از بخش تنظیمات > انبارها، حداقل یک انبار تعریف کنید.');
      return;
    }
    if (docItems.length === 0) {
      toast.error('هیچ کالایی اضافه نشده است.');
      return;
    }

    // Double check constraints for all items before submitting
    if (actionType === 'out') {
      if (!buyerName || !buyerName.trim()) {
        toast.error('لطفاً پرسنل گیرنده حواله را انتخاب کنید.');
        return;
      }
      for (const d of docItems) {
        const { reservedForOtherProjects, reservedElsewhere, maxAllowedForExit, matchingReservations, locationStock } = getItemReservationSummary(d.item);
        const requested = mainQuantityOf(d.item, d.quantity, d.enteredUnit, locationStock);
        if (requested > maxAllowedForExit) {
          if (!reservedRead.known) {
            toast.error(aboveStockUnread(d.item, maxAllowedForExit));
            return;
          }
          const otherProjTitles = matchingReservations
            .filter(r => String(r.projectId) !== String(selectedProjectId))
            .map(r => `«${codeInText(r.projectCode) || r.projectTitle}»`)
            .join('، ');

          toast.error(`خطا در کالا «${d.item.name}»: مقدار درخواستی (${formatPersianNumber(requested)}) بیش از حد مجاز خروج (${formatPersianNumber(maxAllowedForExit)}) است. (${reservedQuantityText(reservedForOtherProjects, reservedElsewhere)} ${d.item.unit} برای ${otherProjTitles} رزرو است)`);
          return;
        }
      }
    }

    // v7.0.63 (TD-198): ارز فقط برای سند ورود انتخاب می‌شود؛ سند ارزی بدون نرخ تسعیر ثبت نمی‌شود
    // v10.1.6 (N-06): رسید تولید بی پروژه فقط ریالی و بی طرف حساب
    const production = docType === 'production_receipt';
    const docCurrency = actionType === 'in' && !production ? currency : 'IRR';
    const rateError = exchangeRateError(docCurrency, exchangeRate);
    if (rateError) {
      toast.error(rateError);
      return;
    }

    const documentDueDate = takesDueDate(docType) ? dueDate : '';
    const dueProblem = dueDateError(documentDueDate, toStorageDate(date));
    if (dueProblem) {
      toast.error(dueProblem);
      return;
    }

    // v10.0.249 (TD-1133): ردیف بهای صفر رسید و خرید فقط با تأیید «کالای اهدایی» ثبت می‌شود
    if (actionType === 'in') {
      const zeroPrice = receiptZeroPriceCheck(docType, docItems.map(d => ({
        name: d.item.name, unitPrice: d.unitPrice, weightedAverageCost: d.item.weightedAverageCost ?? d.item.weighted_average_cost,
      })));
      if (zeroPrice.error) {
        toast.error(zeroPrice.error);
        return;
      }
      if (zeroPrice.confirmMessage && !(await confirmAction({ title: 'کالای اهدایی', message: zeroPrice.confirmMessage, confirmText: 'بله، کالای اهدایی است' }))) return;
    }

    setIsSaving(true);
    try {
      // TD-234 (بند ۴): تاریخ جایگزین امروزِ ساعت کسب‌وکار است، نه تاریخ UTC مرورگر
      const formattedDate = extractDateString(date) || getTodayJalaliDate();

      let finalNotes = notes || '';
      if (actionType === 'out' && selectedProjectObj) {
        const projTag = `[پروژه: ${selectedProjectObj.project_code || selectedProjectObj.title}]`;
        if (!finalNotes.includes(projTag)) {
          finalNotes = `${projTag} ${finalNotes}`.trim();
        }
      }

      const created = await fetchJson<CreateDocumentResponse>('/documents', {
        method: 'POST',
        body: JSON.stringify({
          docType,
          status: 'final',
          // v9.0.327 (TD-783): برگشت از فروش و شماره پیشنهادی دست‌نخورده «auto»؛ سرور شماره آزاد سری را می‌دهد
          refNumber: refNumberToSend(docType, refNumber, suggestedRef),
          date: formattedDate,
          user: currentUser.full_name || currentUser.username,
          location,
          // v9.0.336 (TD-778): طرف حساب ورود با شناسه انتخابگر؛ برگشت با فاکتور مرجع طرف حساب فاکتور را از سرور می‌گیرد
          partyId: actionType === 'in' && !production && returnInvoiceId === null ? selectedPartyId(selectedSupplierObj?.id) : undefined,
          buyer_name: production ? '' : buyerName,
          notes: finalNotes,
          dueDate: documentDueDate || undefined,
          inOut: actionType,
          currency: docCurrency,
          exchangeRate: docCurrency !== 'IRR' ? exchangeRate : null,
          projectId: selectedProjectId ? Number(selectedProjectId) : undefined,
          // v10.1.37 (N-01, TD-1283): the picked personnel receives the remittance and confirms it in the workshop cartable;
          // a terminated personnel stays only the buyer name, as before
          recipientPersonnelId: docType === 'remittance' && receiverPersonnelId && isRecipientCandidate(selectedPersonnelObj) ? receiverPersonnelId : undefined,
          returnOfDocumentId: docType === 'return' && returnInvoiceId !== null ? returnInvoiceId : undefined,
          // v9.0.274 (TD-774): مالیات برگشت با فاکتور مرجع را سرور از فاکتور می‌گیرد؛ بی فاکتور مرجع درصد کاربر
          vatPercent: docType === 'return' && returnInvoiceId === null && returnVatPercent !== '' ? Number(returnVatPercent) : undefined,
          attachments,
          items: docItems.map(d => ({
            itemId: d.item.id,
            quantity: d.quantity,
            unit_price: d.unitPrice || 0,
            ...enteredUnitFields(d.item, d.enteredUnit),
            // v12: said to the server too, which refuses a zero price without it; the user has just confirmed it above
            ...donatedField({ unitPrice: d.unitPrice, donated: actionType === 'in' && DONATED_GOODS_DOCUMENT_TYPES.has(docType) }),
          }))
        })
      });

      if (actionType === 'out' && selectedProjectObj) {
        const releasedQty = Number(created?.projectReservation?.releasedQuantity || 0);
        if (releasedQty > 0) {
          toast.success(`سند خروج با موفقیت ثبت شد و تعداد ${formatPersianNumber(releasedQty)} عدد از اقلام رزرو شده پروژه «${codeInText(selectedProjectObj.project_code) || selectedProjectObj.title}» کسر گردید.`);
        } else {
          // v9.0.346 (TD-803): سند انبار نهایی ثبت می‌شود و گردش کاری آغاز نمی‌شود
          toast.success('سند حواله خروج ثبت و موجودی انبار به‌روزرسانی شد.');
        }
      } else {
        if (actionType === 'in' && docType === 'receipt') {
          toast.success(`رسید خرید ثبت و موجودی انبار به‌روزرسانی شد؛ ${STOCK_VOUCHER_DRAFT_NOTE}`);
        } else if (production) {
          toast.success(`رسید تولید ثبت و موجودی انبار به‌روزرسانی شد؛ ${STOCK_VOUCHER_DRAFT_NOTE}`);
        } else {
          toast.success('سند با موفقیت در سامانه ثبت شد.');
        }
      }

      setDocItems([]);
      void fetchNextRef();
      changeReturnInvoiceRef('');
      setReturnVatPercent('');
      setBuyerName('');
      setReceiverPersonnelId(null);
      setSelectedSupplierObj(null);
      setNotes('');
      setDueDate('');
      setSelectedItem('');
      setSelectedItemObj(null);
      setUnitPrice('');
      setQuantity('');
      setSelectedProjectId('');
      setSelectedProjectObj(null);
      setAttachments([]);
      setCurrency('IRR'); // TD-234 (بند ۳): نرخ تسعیر سند قبلی برای سند بعدی نمی‌ماند
      setExchangeRate(0);
      reloadReferenceLists(); // Refresh project list and reservations
    } catch (err: unknown) {
      toast.error(errorMessageOf(err) || 'خطا در ثبت سند');
    } finally {
      setIsSaving(false);
    }
  };

  return { handleSubmit };
}
