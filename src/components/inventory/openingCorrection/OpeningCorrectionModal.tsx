import { useId, useRef, useState, type RefObject } from 'react';
import { BadgePercent } from 'lucide-react';
import toast from 'react-hot-toast';
import { useShownRial } from '../../../contexts/RialDisplayContext';
import { useOpeningCorrection } from '../../../hooks/inventoryAudit/useOpeningCorrection';
import { useWarehousesQuery } from '../../../hooks/queries/useSettingsQueries';
import { useAskBeforeClose, useCloseOfForm } from '../../../hooks/useAskBeforeClose';
import type { OpeningCorrectionPreview as Preview, OpeningCorrectionSheet } from '../../../lib/documents/openingCorrection';
import { backBefore, draftOfOpening, openingBlock, openingCorrectionInput, type OpeningCorrectionDraft } from '../../../lib/documents/openingCorrectionForm';
import { warehouseLabel } from '../../../lib/inventory/warehouseLabel';
import { errorMessageOf, formatPersianDate, formatPersianNumber } from '../../../utils';
import { ErrorStateView } from '../../common/ErrorStateView';
import { FinancialAmountInput } from '../../common/FinancialAmountInput';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { Modal } from '../../common/Modal';
import { OpeningCorrectionHistory } from './OpeningCorrectionHistory';
import { OpeningCorrectionPreview } from './OpeningCorrectionPreview';

interface OpeningCorrectionModalProps {
  itemId: number;
  onClose: () => void;
}

/**
 * v12: «اصلاح بهای موجودی اولیه» of an item, opened from its Kardex. The user writes the right price of the opening stock, sees
 * what it changes, and records it; the quantity, the opening row and the opening voucher stay as they were entered.
 */
export function OpeningCorrectionModal({ itemId, onClose }: OpeningCorrectionModalProps) {
  const correction = useOpeningCorrection(itemId);
  const { data: sheet, isError, error, refetch } = correction.sheet;
  const busy = correction.record.isPending;
  const { closeRef, close } = useCloseOfForm(onClose);
  return (
    <Modal isOpen onClose={() => { if (!busy) close(); }} closeDisabled={busy} closeOnBackdropClick={false} size="2xl" layerClassName="z-[60]" icon={<BadgePercent size={20} />}
      title={sheet ? `اصلاح بهای موجودی اولیه: ${sheet.itemName}` : 'اصلاح بهای موجودی اولیه'}>
      {sheet
        ? <CorrectionForm key={sheet.version} sheet={sheet} correction={correction} onClose={onClose} closeRef={closeRef} />
        : isError
          ? <ErrorStateView compact title="موجودی اولیه خوانده نشد" description={errorMessageOf(error) || undefined} onRetry={async () => { await refetch(); }} />
          : <p className="py-10 text-center text-xs text-slate-500">در حال خواندن موجودی اولیه...</p>}
    </Modal>
  );
}

interface CorrectionFormProps {
  sheet: OpeningCorrectionSheet;
  correction: ReturnType<typeof useOpeningCorrection>;
  closeRef: RefObject<(() => void) | null>;
  onClose: () => void;
}

function CorrectionForm({ sheet, correction, onClose, closeRef }: CorrectionFormProps) {
  const fieldId = useId();
  const rial = useShownRial();
  const { data: warehouses = [] } = useWarehousesQuery();
  const [draft, setDraft] = useState<OpeningCorrectionDraft>(() => draftOfOpening(sheet));
  const close = useAskBeforeClose(onClose, draft, { closeRef });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const busy = correction.record.isPending || correction.preview.isPending;

  /** another price or day asks for the preview again; the reason does not */
  const change = (next: OpeningCorrectionDraft) => { setDraft(next); setPreview(null); setError(''); };

  const submit = async () => {
    if (sending.current) return;
    const block = openingBlock(sheet, draft, preview !== null);
    setError(block ?? '');
    if (block) return;
    sending.current = true;
    try {
      const input = openingCorrectionInput(sheet, draft);
      if (preview) {
        await correction.record.mutateAsync(input);
        toast.success('بهای موجودی اولیه اصلاح شد.');
        onClose();
      } else {
        setPreview(await correction.preview.mutateAsync(input));
      }
    } catch (err) {
      setPreview(null);
      setError(errorMessageOf(err) || 'اصلاح بها انجام نشد.');
    } finally {
      sending.current = false;
    }
  };

  return (
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <p className="text-xs leading-6 text-slate-600">
        قیمت درست هر واحد را بنویسید. مقدار موجودی عوض نمی‌شود و سند افتتاحیه همان می‌ماند؛ تفاوت با یک سند حسابداری پیش‌نویس بین کالای مانده و کالای رفته از انبار تقسیم می‌شود.
      </p>
      <ul className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
        {sheet.lines.map(line => {
          const own = draft.lines.find(l => l.transactionId === line.transactionId)?.unitPrice ?? line.unitPrice;
          const id = `opening-price-${line.transactionId}`;
          const place = `${warehouseLabel(line.location, warehouses)}، ${formatPersianDate(line.date)}`;
          return (
            <li key={line.transactionId} className={`grid gap-3 p-3 text-xs sm:grid-cols-[1.4fr_1fr] ${own !== line.unitPrice ? 'bg-amber-50/70' : ''}`}>
              <div className="leading-6">
                <span className="font-bold text-slate-800">{formatPersianNumber(line.quantity)} {sheet.unit}</span>
                <span className="text-slate-500"> در {place}</span>
                <span className="block text-slate-600">
                  الان هر واحد {rial.number(line.unitPrice)} {rial.label}
                  {line.enteredUnitPrice !== line.unitPrice && ` (در آغاز ${rial.number(line.enteredUnitPrice)})`}
                </span>
              </div>
              <div>
                <label htmlFor={id} className="block mb-1 text-[11px] font-bold text-slate-600">قیمت درست هر واحد<span className="sr-only"> در {place}</span></label>
                <FinancialAmountInput id={id} value={own} currency="IRR" variant="compact" disabled={busy}
                  onChange={unitPrice => change({ ...draft, lines: draft.lines.map(l => (l.transactionId === line.transactionId ? { ...l, unitPrice } : l)) })} />
              </div>
            </li>
          );
        })}
      </ul>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={`${fieldId}-date`} className="block text-xs font-bold text-slate-700 mb-1">تاریخ اصلاح</label>
          <JalaliDateInput id={`${fieldId}-date`} value={draft.date} disabled={busy} onChange={date => change({ ...draft, date })}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50" />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${fieldId}-reason`} className="block text-xs font-bold text-slate-700 mb-1">دلیل اصلاح <span className="text-rose-500">*</span></label>
          <input id={`${fieldId}-reason`} value={draft.reason} maxLength={500} disabled={busy} placeholder="مثال: یک صفر اضافه زده شده بود"
            onChange={e => { setDraft({ ...draft, reason: e.target.value }); setError(''); }}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:outline-none focus:border-indigo-400" />
        </div>
        <p className="sm:col-span-3 text-[11px] leading-5 text-slate-500">
          آخرین گردش این کالا {formatPersianDate(sheet.earliestDate)} است و تاریخ اصلاح پیش از آن نمی‌شود.
          {sheet.startDate > sheet.earliestDate && ` حساب‌ها تا پیش از ${formatPersianDate(sheet.startDate)} بسته یا قفل است.`}
          {' '}پس از ثبت، گردشی با تاریخ پیش از روز اصلاح برای این کالا پذیرفته نمی‌شود؛ اگر سابقهٔ انبار هنوز کامل وارد نشده، تاریخ را از {formatPersianDate(sheet.startDate)} جلوتر نبرید.
        </p>
      </div>

      {preview && <OpeningCorrectionPreview preview={preview} unit={sheet.unit} rial={rial} />}
      {error && <p role="alert" className="text-xs font-bold leading-6 text-rose-600">{error}</p>}

      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={close} disabled={busy}
          className="px-4 py-2 text-xs font-bold border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 cursor-pointer disabled:opacity-50">انصراف</button>
        {/* a key of its own: the button that shows the effect must not turn into the one that records under a double click */}
        <button key={preview ? 'record' : 'preview'} type="submit" disabled={busy}
          className={`px-4 py-2 text-xs font-bold text-white rounded-xl cursor-pointer disabled:opacity-50 ${preview ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-slate-800 hover:bg-slate-900'}`}>
          {preview ? (correction.record.isPending ? 'در حال ثبت...' : 'ثبت اصلاح') : (correction.preview.isPending ? 'در حال محاسبه...' : 'نشان بده چه می‌شود')}
        </button>
      </div>
      <OpeningCorrectionHistory sheet={sheet} warehouses={warehouses} rial={rial} disabled={busy} onBack={record => change(backBefore(sheet, draft, record))} />
    </form>
  );
}
