import { useId, useRef, useState, type RefObject } from 'react';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import toast from 'react-hot-toast';
import { useShownRial } from '../../../contexts/RialDisplayContext';
import { useSupplierPartyOptions } from '../../../hooks/useEntitySelectors';
import type { usePurchaseCosts } from '../../../hooks/invoices/usePurchaseCosts';
import { PURCHASE_COST_BASES, PURCHASE_COST_BASIS_TITLES, type PurchaseCostPreview, type PurchaseCostSheet } from '../../../lib/documents/purchaseCost';
import { costBlock, costInput, emptyCostDraft, type CostDraft } from '../../../lib/documents/purchaseCostForm';
import { docAmountFormatOf } from '../../../lib/invoices/invoiceListDocuments';
import { TREASURY_CURRENCIES } from '../../../lib/treasury/treasuryCurrency';
import { errorMessageOf, formatCurrencyLabel, formatPersianDate, getTodayIsoDate } from '../../../utils';
import { FinancialAmountInput } from '../../common/FinancialAmountInput';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { ExchangeRateField } from '../../documents/ExchangeRateField';
import { SearchableSelect } from '../../SearchableSelect';
import { PriceCorrectionPreview } from './PriceCorrectionPreview';

interface PurchaseCostFormProps {
  sheet: PurchaseCostSheet;
  costs: ReturnType<typeof usePurchaseCosts>;
  busy: boolean;
  onClose: () => void;
  closeRef: RefObject<(() => void) | null>;
  /** typed in the list under the form, unsaved like the form itself */
  cancelReason: string;
}

const LABEL = 'block text-xs font-bold text-slate-700 mb-1';
const FIELD = 'w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:outline-none focus:border-indigo-400';

/** One more cost of the purchase: what for, to whom, how much; shown before it is recorded */
export function PurchaseCostForm({ sheet, costs, busy: recording, onClose, closeRef, cancelReason }: PurchaseCostFormProps) {
  const fieldId = useId();
  const rial = useShownRial();
  const parties = useSupplierPartyOptions();
  const [draft, setDraft] = useState<CostDraft>(() => emptyCostDraft(getTodayIsoDate()));
  const close = useAskBeforeClose(onClose, { draft, cancelReason }, { closeRef });
  const [shown, setShown] = useState<{ version: number; preview: PurchaseCostPreview } | null>(null);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const busy = recording || costs.preview.isPending;
  // a cost taken back in the meantime makes another version: the draft stays and is previewed again
  const preview = shown?.version === sheet.version ? shown.preview : null;
  const change = (part: Partial<CostDraft>) => { setDraft({ ...draft, ...part }); setShown(null); setError(''); };

  const send = async () => {
    if (sending.current) return;
    const block = costBlock(draft);
    if (block) { setError(block); return; }
    sending.current = true;
    setError('');
    try {
      if (preview) {
        await costs.record.mutateAsync(costInput(sheet, draft));
        toast.success('هزینهٔ خرید ثبت شد');
        change(emptyCostDraft(getTodayIsoDate()));
        await costs.sheet.refetch();
      } else setShown({ version: sheet.version, preview: await costs.preview.mutateAsync(costInput(sheet, draft)) });
    } catch (err) {
      setShown(null);
      setError(errorMessageOf(err) || 'ثبت هزینه انجام نشد.');
    } finally {
      sending.current = false;
    }
  };

  return (
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); void send(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${fieldId}-title`} className={LABEL}>این هزینه برای چه بوده است؟ <span className="text-rose-500">*</span></label>
          <input id={`${fieldId}-title`} value={draft.title} maxLength={120} disabled={busy} placeholder="مثال: کرایهٔ حمل" onChange={e => change({ title: e.target.value })} className={FIELD} />
        </div>
        <div>
          <label htmlFor={`${fieldId}-party`} className={LABEL}>به چه کسی بدهکارید؟ <span className="text-rose-500">*</span></label>
          <SearchableSelect id={`${fieldId}-party`} options={parties.options} serverSearchUrl={parties.serverSearchUrl} mapResultToOption={parties.optionOf} disabled={busy}
            value={draft.partyId === null ? '' : String(draft.partyId)} valueLabel={draft.partyName || undefined} placeholder="جست‌وجو و انتخاب طرف حساب..." maxResults={50} className="w-full"
            onChange={(value, raw) => change({ partyId: value ? Number(value) : null, partyName: parties.nameOf(value, raw) })} />
        </div>
        <div>
          <label htmlFor={`${fieldId}-amount`} className={LABEL}>مبلغ <span className="text-rose-500">*</span></label>
          <FinancialAmountInput id={`${fieldId}-amount`} value={draft.amount || ''} currency={draft.currency} variant="compact" disabled={busy} onChange={amount => change({ amount })} />
          <p className="mt-1 text-[11px] text-slate-500">کل این مبلغ روی بهای کالا می‌نشیند و مالیات آن جدا نمی‌شود.</p>
        </div>
        <div>
          <label htmlFor={`${fieldId}-currency`} className={LABEL}>ارز مبلغ</label>
          <select id={`${fieldId}-currency`} value={draft.currency} disabled={busy} onChange={e => change({ currency: e.target.value, exchangeRate: 0 })} className={FIELD}>
            {TREASURY_CURRENCIES.map(code => <option key={code} value={code}>{formatCurrencyLabel(code)}</option>)}
          </select>
          <ExchangeRateField currency={draft.currency} value={draft.exchangeRate} disabled={busy} onChange={exchangeRate => change({ exchangeRate })} />
        </div>
        <div>
          <label htmlFor={`${fieldId}-date`} className={LABEL}>تاریخ</label>
          <JalaliDateInput id={`${fieldId}-date`} value={draft.date} disabled={busy} onChange={date => change({ date })} className={FIELD} />
          <p className="mt-1 text-[11px] text-slate-500">از {formatPersianDate(sheet.earliestDate)} به بعد، چون کالا تا آن روز گردش داشته است.</p>
        </div>
        <div>
          <label htmlFor={`${fieldId}-note`} className={LABEL}>توضیح</label>
          <input id={`${fieldId}-note`} value={draft.note} maxLength={500} disabled={busy} placeholder="اختیاری، مثل شمارهٔ بارنامه" onChange={e => change({ note: e.target.value })} className={FIELD} />
        </div>
      </div>
      {sheet.pricedLines > 1 && (
        <fieldset className="text-xs text-slate-700">
          <legend className={LABEL}>هزینه چطور روی کالاها پخش شود؟</legend>
          <div className="flex flex-wrap gap-4">
            {PURCHASE_COST_BASES.map(basis => (
              <label key={basis} className="flex items-center gap-1.5 cursor-pointer">
                <input type="radio" name={`${fieldId}-basis`} checked={draft.basis === basis} disabled={busy || (basis === 'quantity' && sheet.commonUnit === null)} onChange={() => change({ basis })} />
                {PURCHASE_COST_BASIS_TITLES[basis]}
              </label>
            ))}
          </div>
          {sheet.commonUnit === null && <p className="mt-1 text-[11px] text-slate-500">واحد ردیف‌های این سند یکی نیست، پس فقط به نسبت مبلغ پخش می‌شود.</p>}
        </fieldset>
      )}

      {preview && <PriceCorrectionPreview preview={preview} title="این هزینه چه چیزی را عوض می‌کند" partyName={draft.partyName} overpaid={0} amounts={docAmountFormatOf(preview.currency, rial)} rial={rial} />}
      {error && <p role="alert" className="text-xs font-bold leading-6 text-rose-600">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={close} disabled={busy}
          className="px-4 py-2 text-xs font-bold border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 cursor-pointer disabled:opacity-50">بستن</button>
        {preview ? (
          // not the button that asked for the preview: a second press of the same key would record before it is read
          <button key="record" type="submit" disabled={busy}
            className="px-4 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl cursor-pointer disabled:opacity-50">
            {costs.record.isPending ? 'در حال ثبت...' : 'ثبت هزینه'}
          </button>
        ) : (
          <button key="preview" type="submit" disabled={busy}
            className="px-4 py-2 text-xs font-bold bg-slate-800 hover:bg-slate-900 text-white rounded-xl cursor-pointer disabled:opacity-50">
            {costs.preview.isPending ? 'در حال محاسبه...' : 'نشان بده چه می‌شود'}
          </button>
        )}
      </div>
    </form>
  );
}
