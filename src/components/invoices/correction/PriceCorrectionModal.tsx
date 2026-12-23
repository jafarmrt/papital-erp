import { useId, useRef, useState, type RefObject } from 'react';
import { BadgePercent } from 'lucide-react';
import toast from 'react-hot-toast';
import { useShownRial } from '../../../contexts/RialDisplayContext';
import { usePriceCorrection } from '../../../hooks/invoices/usePriceCorrection';
import {
  backToIssued, changedLines, correctionInput, draftOfSheet, earliestCorrectionDay, overpaidAfter, recordBlock, type CorrectionDraft,
} from '../../../lib/documents/priceCorrectionForm';
import type { PurchaseCorrectionPreview, PurchaseCorrectionSheet } from '../../../lib/documents/purchaseCorrection';
import { docAmountFormatOf, type InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import { errorMessageOf, formatPersianCode, formatPersianDate, getTodayIsoDate } from '../../../utils';
import { ErrorStateView } from '../../common/ErrorStateView';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { Modal } from '../../common/Modal';
import { useAskBeforeClose, useCloseOfForm } from '../../../hooks/useAskBeforeClose';
import { PriceCorrectionHistory } from './PriceCorrectionHistory';
import { PriceCorrectionLines } from './PriceCorrectionLines';
import { PriceCorrectionPreview } from './PriceCorrectionPreview';

interface PriceCorrectionModalProps {
  /** the receipt, or a stock count with goods it found without a cost */
  document: Pick<InvoiceListDocument, 'id' | 'ref_number' | 'payableAmount' | 'paidAmount'>;
  isCount?: boolean;
  onClose: () => void;
  onRecorded: () => void;
}

/**
 * v12 (full review fixes, package 7): «اصلاح بهای خرید» of a receipt whose goods are already in stock. The user writes the
 * right prices, sees what they change, and records them; the receipt itself stays as it was issued. The goods a stock count
 * found without a cost get their first cost in the same window.
 */
export function PriceCorrectionModal({ document: doc, isCount = false, onClose, onRecorded }: PriceCorrectionModalProps) {
  const correction = usePriceCorrection(doc.id);
  const busy = correction.record.isPending;
  const { closeRef, close } = useCloseOfForm(onClose);
  return (
    <Modal isOpen onClose={() => { if (!busy) close(); }} closeDisabled={busy} closeOnBackdropClick={false} size="2xl" layerClassName="z-[60]" icon={<BadgePercent size={20} />}
      title={`${isCount ? 'بهای کالای پیداشده در شمارش' : 'اصلاح بهای خرید سند'} ${formatPersianCode(doc.ref_number)}`}>
      {correction.sheet.data
        ? <CorrectionForm key={correction.sheet.data.version} doc={doc} sheet={correction.sheet.data} correction={correction} onClose={onClose} closeRef={closeRef} onRecorded={onRecorded} />
        : correction.sheet.isError
          ? <ErrorStateView compact title="ردیف‌های سند خوانده نشد" description={errorMessageOf(correction.sheet.error) || undefined} onRetry={async () => { await correction.sheet.refetch(); }} />
          : <p className="py-10 text-center text-xs text-slate-500">در حال خواندن ردیف‌های سند...</p>}
    </Modal>
  );
}

interface CorrectionFormProps {
  doc: PriceCorrectionModalProps['document'];
  sheet: PurchaseCorrectionSheet;
  correction: ReturnType<typeof usePriceCorrection>;
  closeRef: RefObject<(() => void) | null>;
  onClose: () => void;
  onRecorded: () => void;
}

function CorrectionForm({ doc, sheet, correction, onClose, closeRef, onRecorded }: CorrectionFormProps) {
  const fieldId = useId();
  const rial = useShownRial();
  const amounts = docAmountFormatOf(sheet.currency, rial);
  const [draft, setDraft] = useState<CorrectionDraft>(() => draftOfSheet(sheet, getTodayIsoDate()));
  const close = useAskBeforeClose(onClose, draft, { closeRef });
  const [preview, setPreview] = useState<PurchaseCorrectionPreview | null>(null);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const changed = changedLines(sheet, draft);
  const earliest = earliestCorrectionDay(sheet, changed);
  const busy = correction.record.isPending || correction.preview.isPending;

  /** another price or day asks for the preview again; the reason does not */
  const change = (next: CorrectionDraft) => { setDraft(next); setPreview(null); setError(''); };

  const send = async (work: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    setError('');
    try {
      await work();
    } catch (err) {
      setPreview(null);
      setError(errorMessageOf(err) || 'اصلاح قیمت انجام نشد.');
    } finally {
      sending.current = false;
    }
  };
  const showPreview = () => send(async () => {
    if (changed.length === 0) setError('هنوز هیچ قیمتی عوض نشده است.');
    else setPreview(await correction.preview.mutateAsync(correctionInput(sheet, draft)));
  });
  const record = () => send(async () => {
    const block = recordBlock(draft, changed);
    if (block) { setError(block); return; }
    await correction.record.mutateAsync(correctionInput(sheet, draft));
    toast.success(sheet.isCount ? 'بهای کالا ثبت شد' : 'قیمت خرید اصلاح شد');
    onRecorded();
  });

  if (sheet.lines.length === 0) {
    return <p className="py-6 text-center text-xs leading-6 text-slate-600">کالاهایی که در این شمارش اضافه آمده‌اند بهای خودشان را داشته‌اند. این‌جا چیزی برای نوشتن نیست.</p>;
  }
  // a form, so that a typed amount the field refuses stops the send and shows why
  return (
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); void (preview ? record() : showPreview()); }}>
      <p className="text-xs leading-6 text-slate-600">
        {sheet.isCount
          ? 'این کالاها در شمارش پیدا شده‌اند و بی‌بها وارد انبار شده‌اند. بهای هر واحد را، حتی تخمینی، بنویسید؛ بعداً هم عوض می‌شود. بهای صفر یعنی بهای جدا ندارند و با میانگین همان کالا حساب می‌شوند.'
          : 'قیمت درست را بنویسید. خود سند عوض نمی‌شود؛ اختلاف قیمت در تاریخ اصلاح به حساب تأمین‌کننده، ارزش انبار و بهای کالایی که رفته می‌نشیند.'}
      </p>
      <PriceCorrectionLines sheet={sheet} lines={draft.lines} amounts={amounts} disabled={busy}
        onChange={(id, part) => change({ ...draft, lines: draft.lines.map(l => (l.documentItemId === id ? { ...l, ...part } : l)) })} />
      {sheet.corrections.length > 0 && (
        <button type="button" disabled={busy} onClick={() => change(backToIssued(sheet, draft))}
          className="text-xs font-bold text-indigo-700 hover:underline cursor-pointer disabled:opacity-50">{sheet.isCount ? 'صفر کردن بهای این کالاها' : 'برگرداندن قیمت‌ها به قیمت خود رسید'}</button>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={`${fieldId}-date`} className="block text-xs font-bold text-slate-700 mb-1">تاریخ اصلاح</label>
          <JalaliDateInput id={`${fieldId}-date`} value={draft.date} disabled={busy} onChange={date => change({ ...draft, date })}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50" />
          {earliest && <p className="mt-1 text-[11px] text-slate-500">از {formatPersianDate(earliest)} به بعد، چون کالا تا آن روز گردش داشته است.</p>}
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${fieldId}-reason`} className="block text-xs font-bold text-slate-700 mb-1">دلیل اصلاح <span className="text-rose-500">*</span></label>
          <input id={`${fieldId}-reason`} value={draft.reason} maxLength={500} disabled={busy} placeholder={sheet.isCount ? 'مثال: برآورد از قیمت بازار' : 'مثال: یک صفر اضافه زده شده بود'}
            onChange={e => { setDraft({ ...draft, reason: e.target.value }); setError(''); }}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:outline-none focus:border-indigo-400" />
        </div>
      </div>

      {preview && <PriceCorrectionPreview preview={preview} partyName={sheet.partyName} overpaid={overpaidAfter(doc, preview.amount)} amounts={amounts} rial={rial} />}
      {error && <p role="alert" className="text-xs font-bold leading-6 text-rose-600">{error}</p>}

      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={close} disabled={busy}
          className="px-4 py-2 text-xs font-bold border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 cursor-pointer disabled:opacity-50">انصراف</button>
        {preview ? (
          <button key="record" type="submit" disabled={busy}
            className="px-4 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl cursor-pointer disabled:opacity-50">
            {correction.record.isPending ? 'در حال ثبت...' : 'ثبت اصلاح'}
          </button>
        ) : (
          <button key="preview" type="submit" disabled={busy}
            className="px-4 py-2 text-xs font-bold bg-slate-800 hover:bg-slate-900 text-white rounded-xl cursor-pointer disabled:opacity-50">
            {correction.preview.isPending ? 'در حال محاسبه...' : 'نشان بده چه می‌شود'}
          </button>
        )}
      </div>
      <PriceCorrectionHistory corrections={sheet.corrections} amounts={amounts} />
    </form>
  );
}
