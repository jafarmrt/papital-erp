import { useId, useRef, useState } from 'react';
import { Undo2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useShownRial } from '../../../contexts/RialDisplayContext';
import { usePurchaseReturn } from '../../../hooks/invoices/usePurchaseReturn';
import { unpricedGoodsText, type PurchaseReturnSheet } from '../../../lib/documents/purchaseReturn';
import { anythingToReturn, draftOfReturn, everythingBack, owedBySupplier, returnAmount, returnBlock, returnBody, whatStays, type PurchaseReturnDraft } from '../../../lib/documents/purchaseReturnForm';
import { docAmountFormatOf, type DocAmountFormat, type InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import { readStateOf } from '../../../lib/readState';
import { errorMessageOf, formatPersianCode, formatPersianDate, getTodayIsoDate } from '../../../utils';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { ReadGate } from '../../common/ListState';
import { Modal } from '../../common/Modal';
import { SupplierReturnLines } from './SupplierReturnLines';

interface SupplierReturnModalProps {
  /** the receipt or purchase the goods came with */
  document: Pick<InvoiceListDocument, 'id' | 'ref_number'>;
  onClose: () => void;
  onRecorded: () => void;
}

/**
 * v12 (full review fixes, package 7): «برگشت به تأمین‌کننده» of a receipt. The user says how much of each goods goes back and
 * from where; the price is that of the receipt. It is recorded as a document of its own («برگشت از خرید»), which is voided
 * like any other when it was a mistake.
 */
export function SupplierReturnModal({ document: doc, onClose, onRecorded }: SupplierReturnModalProps) {
  const supplierReturn = usePurchaseReturn(doc.id);
  const { sheet, record } = supplierReturn;
  const read = readStateOf(sheet);
  return (
    <Modal isOpen onClose={() => { if (!record.isPending) onClose(); }} closeDisabled={record.isPending} closeOnBackdropClick={false} size="2xl" layerClassName="z-[60]" icon={<Undo2 size={20} />}
      title={`برگشت به تأمین‌کننده از سند ${formatPersianCode(doc.ref_number)}`}>
      <ReadGate read={read} failedTitle="کالاهای سند خوانده نشد">
        {sheet.data && (anythingToReturn(sheet.data)
          ? <ReturnForm sheet={sheet.data} record={record} onClose={onClose} onRecorded={onRecorded} />
          : <NothingToReturn sheet={sheet.data} onClose={onClose} />)}
      </ReadGate>
    </Modal>
  );
}

const CLOSE = 'px-4 py-2 text-xs font-bold border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 cursor-pointer disabled:opacity-50';

/** A receipt with nothing left to give back: why, and what went back before */
function NothingToReturn({ sheet, onClose }: { sheet: PurchaseReturnSheet; onClose: () => void }) {
  const amounts = docAmountFormatOf(sheet.currency, useShownRial());
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold leading-6 text-slate-700">از این خرید چیزی برای برگشت به تأمین‌کننده نمانده است.</p>
      {sheet.goods.length > 0 && <SupplierReturnLines sheet={sheet} lines={draftOfReturn(sheet, sheet.date).lines} amounts={amounts} disabled onChange={() => {}} />}
      <UnpricedGoodsNote sheet={sheet} />
      <EarlierReturns sheet={sheet} amounts={amounts} />
      <div className="flex justify-end"><button type="button" onClick={onClose} className={CLOSE}>بستن</button></div>
    </div>
  );
}

function UnpricedGoodsNote({ sheet }: { sheet: PurchaseReturnSheet }) {
  if (sheet.unpriced.length === 0) return null;
  return <ul className="text-xs leading-6 text-slate-600">{sheet.unpriced.map(goods => <li key={goods.itemId}>{unpricedGoodsText(goods)}</li>)}</ul>;
}

function EarlierReturns({ sheet, amounts }: { sheet: PurchaseReturnSheet; amounts: DocAmountFormat }) {
  if (sheet.returns.length === 0) return null;
  return (
    <section className="border-t border-slate-100 pt-3">
      <h4 className="text-xs font-black text-slate-700 mb-1">برگشت‌های قبلی این خرید</h4>
      <ul className="text-xs leading-6 text-slate-600">
        {sheet.returns.map(r => (
          <li key={r.id}>برگشت {formatPersianCode(r.refNumber)} در {formatPersianDate(r.date)}، {amounts.number(r.amount)} {amounts.label}</li>
        ))}
      </ul>
    </section>
  );
}

interface ReturnFormProps {
  sheet: PurchaseReturnSheet;
  record: ReturnType<typeof usePurchaseReturn>['record'];
  onClose: () => void;
  onRecorded: () => void;
}

function ReturnForm({ sheet, record, onClose, onRecorded }: ReturnFormProps) {
  const fieldId = useId();
  const amounts = docAmountFormatOf(sheet.currency, useShownRial());
  const [draft, setDraft] = useState<PurchaseReturnDraft>(() => draftOfReturn(sheet, getTodayIsoDate()));
  const [error, setError] = useState('');
  const [stays, setStays] = useState<string[]>([]);
  const sending = useRef(false);
  const busy = record.isPending;
  const amount = returnAmount(sheet, draft);
  const change = (next: PurchaseReturnDraft) => { setDraft(next); setError(''); setStays([]); };
  const takeEverything = () => {
    const next = everythingBack(sheet, draft);
    change(next);
    setStays(whatStays(sheet, next));
  };

  const submit = async () => {
    if (sending.current) return;
    const block = returnBlock(sheet, draft);
    if (block) { setError(block); return; }
    sending.current = true;
    setError('');
    try {
      const { refNumber } = await record.mutateAsync(returnBody(sheet, draft));
      toast.success(refNumber ? `برگشت از خرید با شمارهٔ ${formatPersianCode(refNumber)} ثبت شد` : 'برگشت از خرید ثبت شد');
      onRecorded();
    } catch (err) {
      setError(errorMessageOf(err) || 'برگشت ثبت نشد.');
    } finally {
      sending.current = false;
    }
  };

  return (
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <p className="text-xs leading-6 text-slate-600">
        بنویسید از هر کالا چه مقدار پس می‌رود. کالا از انبار کم می‌شود و بدهی شما به {sheet.partyName || 'تأمین‌کننده'} به اندازهٔ قیمت خرید همین کالاها پایین می‌آید.
      </p>
      <SupplierReturnLines sheet={sheet} lines={draft.lines} amounts={amounts} disabled={busy}
        onChange={(itemId, part) => change({ ...draft, lines: draft.lines.map(l => (l.itemId === itemId ? { ...l, ...part } : l)) })} />
      <button type="button" disabled={busy} onClick={takeEverything}
        className="text-xs font-bold text-indigo-700 hover:underline cursor-pointer disabled:opacity-50">همهٔ آنچه مانده برمی‌گردد</button>
      <div role="status">
        {stays.length > 0 && <ul className="text-xs leading-6 text-amber-900">{stays.map(line => <li key={line}>{line}</li>)}</ul>}
      </div>
      <UnpricedGoodsNote sheet={sheet} />

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={`${fieldId}-date`} className="block text-xs font-bold text-slate-700 mb-1">تاریخ برگشت</label>
          <JalaliDateInput id={`${fieldId}-date`} value={draft.date} disabled={busy} onChange={date => change({ ...draft, date })}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50" />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${fieldId}-notes`} className="block text-xs font-bold text-slate-700 mb-1">توضیح</label>
          <input id={`${fieldId}-notes`} value={draft.notes} maxLength={1000} disabled={busy} placeholder="مثال: رنگ مهره‌ها با سفارش نمی‌خواند"
            onChange={e => change({ ...draft, notes: e.target.value })}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:outline-none focus:border-indigo-400" />
        </div>
      </div>

      {amount > 0 && <ReturnEffect sheet={sheet} amount={amount} amounts={amounts} />}
      {error && <p role="alert" className="text-xs font-bold leading-6 text-rose-600">{error}</p>}

      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className={CLOSE}>انصراف</button>
        <button type="submit" disabled={busy}
          className="px-4 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl cursor-pointer disabled:opacity-50">
          {busy ? 'در حال ثبت...' : 'ثبت برگشت'}
        </button>
      </div>
      <EarlierReturns sheet={sheet} amounts={amounts} />
    </form>
  );
}

/** What the return does to the supplier's account */
function ReturnEffect({ sheet, amount, amounts }: { sheet: PurchaseReturnSheet; amount: number; amounts: DocAmountFormat }) {
  const over = owedBySupplier(sheet, amount);
  return (
    <div className="rounded-2xl border border-indigo-100 bg-indigo-50/60 p-3 text-xs leading-6 text-slate-700">
      <p>از حساب {sheet.partyName || 'تأمین‌کننده'} <b>{amounts.number(amount)} {amounts.label}</b> کم می‌شود.</p>
      {over > 0 && (
        <p className="font-bold text-amber-900">
          از این خرید فقط {amounts.number(Math.max(sheet.payable, 0))} {amounts.label} مانده بود. {amounts.number(over)} {amounts.label} دیگر از حساب کلی این طرف کم می‌شود. اگر پول آن را پس داد، در خزانه یک دریافت از همین طرف حساب ثبت کنید.
        </p>
      )}
    </div>
  );
}
