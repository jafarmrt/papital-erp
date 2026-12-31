import { useId, useRef, useState, type RefObject } from 'react';
import { BadgePercent } from 'lucide-react';
import toast from 'react-hot-toast';
import { useShownRial } from '../../../contexts/RialDisplayContext';
import { useAskBeforeClose, useCloseOfForm } from '../../../hooks/useAskBeforeClose';
import { useSalesCorrection } from '../../../hooks/invoices/useSalesCorrection';
import { SALES_CORRECTION_LABEL, type SalesCorrectionPreview, type SalesCorrectionSheet } from '../../../lib/documents/salesCorrection';
import { backToIssuedPrices, draftOfSalesSheet, salesCorrectionBlock, salesCorrectionInput, type SalesCorrectionDraft } from '../../../lib/documents/salesCorrectionForm';
import { docAmountFormatOf, type InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import { errorMessageOf, formatPersianCode, formatPersianDate, getTodayIsoDate } from '../../../utils';
import { ErrorStateView } from '../../common/ErrorStateView';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { Modal } from '../../common/Modal';
import { PriceCorrectionHistory } from '../correction/PriceCorrectionHistory';
import { SalesCorrectionLines } from './SalesCorrectionLines';
import { SalesCorrectionPreviewCard } from './SalesCorrectionPreviewCard';
import { SalesCorrectionTools } from './SalesCorrectionTools';

interface SalesCorrectionModalProps {
  document: Pick<InvoiceListDocument, 'id' | 'ref_number'>;
  onClose: () => void;
  onRecorded: () => void;
}

/**
 * v12 request 9: «اصلاح قیمت فروش» of a final sales invoice. The user writes the right prices (line by line, by one discount
 * percent or by one factor), sees what the customer owes before and after, and records them; the invoice keeps its number, day
 * and goods.
 */
export function SalesCorrectionModal({ document: doc, onClose, onRecorded }: SalesCorrectionModalProps) {
  const correction = useSalesCorrection(doc.id);
  const busy = correction.record.isPending;
  const { closeRef, close } = useCloseOfForm(onClose);
  return (
    <Modal isOpen onClose={() => { if (!busy) close(); }} closeDisabled={busy} closeOnBackdropClick={false} size="2xl" layerClassName="z-[60]" icon={<BadgePercent size={20} />}
      title={`${SALES_CORRECTION_LABEL} فاکتور ${formatPersianCode(doc.ref_number)}`}>
      {correction.sheet.data
        ? <CorrectionForm key={correction.sheet.data.version} sheet={correction.sheet.data} correction={correction} onClose={onClose} closeRef={closeRef} onRecorded={onRecorded} />
        : correction.sheet.isError
          ? <ErrorStateView compact title="قیمت‌های فاکتور خوانده نشد" description={errorMessageOf(correction.sheet.error) || undefined} onRetry={async () => { await correction.sheet.refetch(); }} />
          : <p className="py-10 text-center text-xs text-slate-500">در حال خواندن قیمت‌های فاکتور...</p>}
    </Modal>
  );
}

interface CorrectionFormProps {
  sheet: SalesCorrectionSheet;
  correction: ReturnType<typeof useSalesCorrection>;
  closeRef: RefObject<(() => void) | null>;
  onClose: () => void;
  onRecorded: () => void;
}

function CorrectionForm({ sheet, correction, onClose, closeRef, onRecorded }: CorrectionFormProps) {
  const fieldId = useId();
  const amounts = docAmountFormatOf(sheet.currency, useShownRial());
  const [draft, setDraft] = useState<SalesCorrectionDraft>(() => draftOfSalesSheet(sheet, getTodayIsoDate()));
  const close = useAskBeforeClose(onClose, draft, { closeRef });
  const [preview, setPreview] = useState<SalesCorrectionPreview | null>(null);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const busy = correction.record.isPending || correction.preview.isPending;

  /** another price or day asks for the preview again; the reason does not */
  const change = (next: SalesCorrectionDraft) => { setDraft(next); setPreview(null); setError(''); };

  const send = async (record: boolean) => {
    if (sending.current) return;
    const block = salesCorrectionBlock(sheet, draft, { record });
    if (block) { setError(block); return; }
    sending.current = true;
    setError('');
    try {
      const input = salesCorrectionInput(sheet, draft);
      if (record) {
        await correction.record.mutateAsync(input);
        toast.success('قیمت فاکتور اصلاح شد');
        onRecorded();
      } else setPreview(await correction.preview.mutateAsync(input));
    } catch (err) {
      setPreview(null);
      setError(errorMessageOf(err) || 'اصلاح قیمت انجام نشد.');
    } finally {
      sending.current = false;
    }
  };

  // a form, so that a typed amount the field refuses stops the send and shows why
  return (
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); void send(preview !== null); }}>
      <p className="text-xs leading-6 text-slate-600">
        قیمت درست را بنویسید. شماره، تاریخ و کالای فاکتور عوض نمی‌شود و انبار دست نمی‌خورد؛ فقط تفاوت قیمت در تاریخ اصلاح به حساب مشتری می‌نشیند.
      </p>
      <SalesCorrectionTools sheet={sheet} draft={draft} disabled={busy} onApply={change} />
      <SalesCorrectionLines sheet={sheet} lines={draft.lines} amounts={amounts} disabled={busy}
        onChange={(id, part) => change({ ...draft, lines: draft.lines.map(l => (l.documentItemId === id ? { ...l, ...part } : l)) })} />
      {sheet.corrections.length > 0 && (
        <button type="button" disabled={busy} onClick={() => change(backToIssuedPrices(sheet, draft))}
          className="text-xs font-bold text-indigo-700 hover:underline cursor-pointer disabled:opacity-50">برگرداندن قیمت‌ها به قیمت اول فاکتور</button>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={`${fieldId}-date`} className="block text-xs font-bold text-slate-700 mb-1">تاریخ اصلاح</label>
          <JalaliDateInput id={`${fieldId}-date`} value={draft.date} disabled={busy} onChange={date => change({ ...draft, date })}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50" />
          <p className="mt-1 text-[11px] text-slate-500">از {formatPersianDate(sheet.earliestDate)} تا امروز.</p>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${fieldId}-reason`} className="block text-xs font-bold text-slate-700 mb-1">دلیل اصلاح <span className="text-rose-500">*</span></label>
          <input id={`${fieldId}-reason`} value={draft.reason} maxLength={500} disabled={busy} placeholder="مثال: تخفیفی که بعد از فروش توافق شد"
            onChange={e => { setDraft({ ...draft, reason: e.target.value }); setError(''); }}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:outline-none focus:border-indigo-400" />
        </div>
      </div>

      {preview && <SalesCorrectionPreviewCard preview={preview} partyName={sheet.partyName} amounts={amounts} />}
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
