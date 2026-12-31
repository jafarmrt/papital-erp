import React, { useState, useEffect, useEffectEvent, useId, useMemo, useRef } from 'react';
import toast from 'react-hot-toast';
import { fetchJson } from '../api';
import { X, RefreshCw, ArrowLeftRight, AlertTriangle, Info } from 'lucide-react';
import { errorMessageOf, toStorageDate, getTodayJalaliDate, codeInText } from '../utils';
import { JalaliDateInput } from './common/JalaliDateInput';
import { refNumberToSend } from '../lib/documents/documentRefRules';
import type { RecordedTransfer } from '../lib/inventory/warehouseTransfer';
import { emptyTransfer, transferBlock, transferBody, withAllGoods, type TransferDraft } from '../lib/inventory/warehouseTransferForm';
import { DialogLayer } from './common/DialogLayer';
import { confirmAction } from './ConfirmDialogHost';
import { TransferLines } from './inventory/transfer/TransferLines';
import { TransferPlaces } from './inventory/transfer/TransferPlaces';
import { useAskBeforeClose } from '../hooks/useAskBeforeClose';
import { useWarehousesQuery, type WarehouseItem } from '../hooks/queries/useSettingsQueries';
import { useNextDocumentRefQuery, usePickedItemsStockQuery, useReadWarehouseGoods } from '../hooks/queries/useStockWindowQueries';
import { useOpeningRead } from '../hooks/queries/readOnEveryOpening';

const NO_WAREHOUSES: WarehouseItem[] = [];

/** `returnAll` (v12, request 10): the window lists all that is left in the warehouse the user picks, and sends it to the main one */
export type TransferMode = 'transfer' | 'returnAll';

const TITLES: Record<TransferMode, { title: string; hint: string }> = {
  transfer: { title: 'ثبت حواله انتقال بین انبارها', hint: 'یک حواله با هر تعداد کالا؛ یا همهٔ ردیف‌ها ثبت می‌شوند یا هیچ‌کدام' },
  returnAll: { title: 'برگشت همهٔ مانده', hint: 'انبار رویداد یا نمایشگاه را به‌عنوان مبدا انتخاب کنید تا همهٔ کالاهای مانده‌اش در یک حواله بیاید' },
};

interface WarehouseTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** the recorded transfer, so the page can open it */
  onSuccess: (transferDocId?: number) => void;
  mode?: TransferMode;
}

const today = () => toStorageDate(getTodayJalaliDate()) || '';

export default function WarehouseTransferModal({
  isOpen,
  onClose,
  onSuccess,
  mode = 'transfer'
}: WarehouseTransferModalProps) {
  const fieldId = useId();
  // v7.0.136 (TD-232): امروز در منطقه زمانی کسب‌وکار (نه UTC) و انتخاب با تقویم شمسی؛ مقدار ISO می‌ماند
  const [typed, setTyped] = useState<TransferDraft>(() => emptyTransfer(today()));
  // 10.3 (ARCH review finding 3): the picked items' stock is read again on every opening and whenever a stock change
  // elsewhere invalidates `items`, so the window checks the quantities against the stock as it is now
  const pickedStocks = useOpeningRead(usePickedItemsStockQuery(typed.lines.map(line => line.goods.id), isOpen), isOpen).current;
  const draft = useMemo<TransferDraft>(() => {
    if (!pickedStocks) return typed;
    const now = new Map(pickedStocks.map(row => [row.id, row]));
    return { ...typed, lines: typed.lines.map(line => ({ ...line, goods: { ...line.goods, ...now.get(line.goods.id) } })) };
  }, [typed, pickedStocks]);
  // the warehouses (the shared list; a warehouse saved in settings refreshes it) and the next transfer number (again
  // after any document change) are read on every opening; only what this opening read counts
  const warehousesQuery = useWarehousesQuery({ enabled: isOpen, readOnEveryOpening: true });
  const warehousesRead = useOpeningRead(warehousesQuery, isOpen);
  const warehouses = warehousesRead.data ?? NO_WAREHOUSES;
  const nextRefRead = useOpeningRead(useNextDocumentRefQuery('transfer', isOpen), isOpen);
  const nextRef = nextRefRead.data ?? '';
  // v9.0.327 (TD-783): شماره پیشنهادی سرور؛ دست‌نخورده «auto» فرستاده می‌شود
  const [suggestedRef, setSuggestedRef] = useState<string>('');

  const loadingInit = isOpen && warehousesRead.data === undefined && warehousesQuery.isFetching;
  const [submitting, setSubmitting] = useState(false);
  const sending = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [note, setNote] = useState('');
  // the first warehouses are the default source and destination once on each opening
  const [warehouseDefaultsDue, setWarehouseDefaultsDue] = useState(false);

  const readGoods = useReadWarehouseGoods();
  /** the warehouse whose goods are being read, and which reading of this opening it is */
  const [readingAll, setReadingAll] = useState(false);
  const reading = useRef(0);

  const change = (next: TransferDraft) => { setTyped(next); setErrorMsg(null); };

  // each opening starts clean; the next number fills the field when this opening reads it (below)
  useEffect(() => {
    if (!isOpen) return;
    reading.current += 1;
    setReadingAll(false);
    setErrorMsg(null);
    setNote('');
    setWarehouseDefaultsDue(true);
    setTyped(emptyTransfer(today()));
    setSuggestedRef('');
  }, [isOpen]);

  useEffect(() => {
    if (!warehouseDefaultsDue || warehouses.length === 0) return;
    setWarehouseDefaultsDue(false);
    const [first, second] = warehouses;
    setTyped(current => ({ ...current, ...(mode === 'returnAll' ? { toLocation: first.code } : { fromLocation: first.code, toLocation: second?.code ?? '' }) }));
  }, [warehouseDefaultsDue, warehouses, mode]);

  // a new next number (this opening's, or a later one after a document saved elsewhere): an untouched number follows
  // it, a number the user typed stays
  const followNextRef = useEffectEvent((next: string) => {
    if (!isOpen || !next) return;
    setTyped(current => (current.refNumber === suggestedRef ? { ...current, refNumber: next } : current));
    setSuggestedRef(next);
  });
  useEffect(() => {
    followNextRef(nextRef);
  }, [nextRef]);

  // one message for each failed read
  const failedAt = Math.max(warehousesRead.failedAt, nextRefRead.failedAt);
  useEffect(() => {
    if (failedAt) setErrorMsg('خطا در دریافت لیست کالاها و انبارها');
  }, [failedAt]);

  /** Lists all that `from.fromLocation` holds; an answer of an earlier warehouse or opening is dropped */
  const addAll = async (from: TransferDraft) => {
    const turn = ++reading.current;
    setReadingAll(true);
    setNote('');
    change(from);
    try {
      const answer = await readGoods(from.fromLocation);
      if (turn !== reading.current) return;
      setNote(withAllGoods(from, answer).note);
      setTyped(current => withAllGoods(current, answer).draft);
    } catch (err) {
      if (turn === reading.current) setErrorMsg(errorMessageOf(err) || 'کالاهای این انبار از سرور خوانده نشد.');
    } finally {
      if (turn === reading.current) setReadingAll(false);
    }
  };

  const chooseSource = async (fromLocation: string) => {
    if (mode === 'transfer' || !fromLocation) {
      reading.current += 1;
      setReadingAll(false);
      setNote('');
      change({ ...typed, fromLocation });
      return;
    }
    if (typed.lines.length > 0 && !(await confirmAction({
      title: 'عوض شدن انبار مبدا', message: 'فهرست کالاها با ماندهٔ انبار تازه جایگزین می‌شود و مقدارهایی که نوشته‌اید از دست می‌رود. ادامه می‌دهید؟',
      confirmText: 'جایگزین شود', cancelText: 'انصراف',
    }))) return;
    await addAll({ ...typed, fromLocation, lines: [] });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending.current || readingAll) return;
    const block = transferBlock(draft);
    if (block) {
      setErrorMsg(block);
      return;
    }

    sending.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetchJson<{ data?: Partial<RecordedTransfer> }>('/inventory/transfer', {
        method: 'POST',
        body: JSON.stringify(transferBody(draft, refNumberToSend('transfer', draft.refNumber, suggestedRef)))
      });

      // v9.0.80 (TD-489): انتقال سند «حواله انتقال» با شماره خودش می‌سازد
      const issuedRef = res?.data?.refNumber;
      toast.success(`حواله انتقال${issuedRef ? ` شماره «${codeInText(issuedRef)}»` : ''} صادر و موجودی انبارها به‌روزرسانی شد.`);
      onSuccess(res?.data?.transferDocId);
      onClose();
    } catch (err) {
      setErrorMsg(errorMessageOf(err) || 'خطا در ثبت حواله انتقال');
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  const { refNumber, ...rest } = typed;
  const close = useAskBeforeClose(onClose, { ...rest, refNumber: refNumber === suggestedRef ? '' : refNumber }, { open: isOpen });
  if (!isOpen) return null;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-fade-in" style={{ direction: 'rtl' }}>
      <DialogLayer onClose={close} disabled={submitting} />
      <div className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b bg-gradient-to-l from-slate-50 to-white">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-100 text-blue-700 rounded-xl">
              <ArrowLeftRight size={22} />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 text-lg">
                {TITLES[mode].title}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {TITLES[mode].hint}
              </p>
            </div>
          </div>
          <button aria-label="بستن" 
            onClick={close}
            disabled={submitting}
            className="p-2 hover:bg-slate-100 text-slate-400 hover:text-slate-700 rounded-xl transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content Form */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {loadingInit ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3 text-slate-500">
              <RefreshCw className="animate-spin text-blue-600" size={28} />
              <span className="text-xs">در حال بارگذاری اطلاعات پایه‌ای...</span>
            </div>
          ) : (
            <>
              <TransferPlaces draft={draft} warehouses={warehouses} disabled={submitting}
                onSource={code => void chooseSource(code)} onDestination={toLocation => change({ ...typed, toLocation })} />

              <TransferLines draft={draft} disabled={submitting} readingAll={readingAll} onChange={change} onAddAll={() => void addAll(typed)} />
              {note && (
                <p role="status" className="p-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs leading-6 flex items-start gap-2">
                  <Info size={16} className="shrink-0 mt-1" />
                  <span>{note}</span>
                </p>
              )}

              {/* Date & Ref */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor={`${fieldId}-ref-number`} className="block text-xs font-semibold text-slate-700 mb-1.5">
                    شماره حواله / عطف
                  </label>
                  <input
                    id={`${fieldId}-ref-number`}
                    type="text"
                    value={draft.refNumber}
                    onChange={(e) => change({ ...typed, refNumber: e.target.value })}
                    placeholder="TR-..."
                    disabled={submitting}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label htmlFor={`${fieldId}-date`} className="block text-xs font-semibold text-slate-700 mb-1.5">
                    تاریخ انتقال
                  </label>
                  <JalaliDateInput
                    id={`${fieldId}-date`}
                    value={draft.date}
                    onChange={date => change({ ...typed, date })}
                    disabled={submitting}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Notes */}
              <div>
                <label htmlFor={`${fieldId}-notes`} className="block text-xs font-semibold text-slate-700 mb-1.5">
                  علت انتقال / توضیحات
                </label>
                <textarea
                  id={`${fieldId}-notes`}
                  rows={2}
                  value={draft.notes}
                  onChange={(e) => change({ ...typed, notes: e.target.value })}
                  placeholder="مثال: کالاهای غرفهٔ نمایشگاه..."
                  disabled={submitting}
                  className="w-full bg-white border border-slate-300 rounded-xl p-3 text-xs outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </>
          )}
          </div>

          {/* Footer Actions */}
          <div className="px-4 sm:px-6 py-4 border-t space-y-3">
            {errorMsg && (
              <div role="alert" className="p-3 max-h-32 overflow-y-auto bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs leading-6 flex items-start gap-2">
                <AlertTriangle size={16} className="shrink-0 mt-1" />
                <span>{errorMsg}</span>
              </div>
            )}
            <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={close}
              disabled={submitting}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-medium transition-colors"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={submitting || loadingInit || readingAll}
              className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors shadow-sm"
            >
              {submitting ? (
                <>
                  <RefreshCw className="animate-spin" size={14} />
                  <span>در حال ثبت انتقال...</span>
                </>
              ) : (
                <>
                  <ArrowLeftRight size={14} />
                  <span>تایید و صدور حواله انتقال</span>
                </>
              )}
            </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
