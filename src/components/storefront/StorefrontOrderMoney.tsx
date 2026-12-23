import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import type { AdminOrderDetail, AdminReceipt, AdminRefund } from '../../lib/storefront/storefrontOrderContracts';
import { PAID_BEFORE_ORDER_SLACK_MINUTES, REVIEW_NOTE_MAX, type ReceiptWarning } from '../../lib/storefront/storefrontOrderFollowUp';
import { normalizeReference } from '../../lib/storefront/storefrontOrderRules';
import { formatPersianCode, formatPersianNumber } from '../../utils/persianNumber';
import { formatPersianDateTime } from '../../utils/dateUtils';
import { ORDER_BUTTON as button, ORDER_FIELD as field, type RunOrderAction } from './storefrontOrderForm';

/**
 * v12 (docs/rules/treasury.md «Site Orders: Late Payments, Refunds and Unanswered Receipts»): the parts of a site order's
 * screen about money that is out of step with the order: what to look at before taking a receipt, a payment that came
 * after the order ended, the money owed back to a buyer, and what a cancel asks first. The server decides what is allowed
 * (`actions`) and checks the treasury key.
 */
export const waitingReceipts = (order: AdminOrderDetail): AdminReceipt[] => order.receipts.filter(r => r.status === 'pending');
/** Taking the money of a receipt with a warning needs a written reason */
export const needsReason = (order: AdminOrderDetail): boolean => waitingReceipts(order).some(r => r.warnings.length > 0);

function warningText(warning: ReceiptWarning) {
  if (warning.kind === 'other_order') {
    return (
      <>
        همین شمارهٔ پیگیری در <Link to={`/site-orders?id=${warning.orderId}`} className="font-bold underline">سفارش {formatPersianCode(warning.orderNumber)}</Link> هم آمده است ({warning.statusTitle}).
      </>
    );
  }
  if (warning.kind === 'treasury') return <>همین شمارهٔ پیگیری در خزانه ثبت شده است: دریافت <span dir="ltr">{formatPersianCode(warning.transactionNumber)}</span>.</>;
  return <>زمان واریز بیش از {formatPersianNumber(PAID_BEFORE_ORDER_SLACK_MINUTES)} دقیقه پیش از ثبت این سفارش است.</>;
}

export function ReceiptWarnings({ warnings }: { warnings: readonly ReceiptWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <div role="note" aria-label="هشدار رسید" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">
      <p className="font-black">پیش از پذیرفتن، صورتحساب بانک را ببینید:</p>
      <ul className="list-disc ps-5">
        {warnings.map((w, i) => <li key={i}>{warningText(w)}</li>)}
      </ul>
    </div>
  );
}

export function ReasonField({ value, onChange, label = 'دلیل پذیرفتن رسیدی که هشدار دارد' }: { value: string; onChange: (value: string) => void; label?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-bold">{label}</label>
      <textarea id={id} rows={2} maxLength={REVIEW_NOTE_MAX} value={value} onChange={e => onChange(e.target.value)} className={`${field} mt-1 text-slate-800`}
        placeholder="مثلاً: دو واریز جدا در صورتحساب بانک دیده شد" />
    </div>
  );
}

/** A payment that came after the order ended by itself: go on with the order, or take the money to send it back */
export function LatePayment({ order, busy, run }: { order: AdminOrderDetail; busy: boolean; run: RunOrderAction }) {
  const rial = useRialDisplay();
  const [taking, setTaking] = useState(false);
  const [note, setNote] = useState('');
  const reasonNeeded = needsReason(order);
  return (
    <section aria-label="پرداخت دیرهنگام" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs leading-6 text-amber-900">
      <h4 className="text-sm font-black">پرداخت دیرهنگام</h4>
      <p>
        این سفارش خودبه‌خود لغو و کالایش آزاد شده، ولی رسیدی به مبلغ {rial.number(order.pendingAmount)} {rial.label} منتظر بررسی است. اول صورتحساب بانک را ببینید. اگر پول نرسیده، رسید را پایین‌تر رد کنید؛ اگر رسیده، یکی از این دو را بزنید.
      </p>
      {!taking && (
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" disabled={busy} onClick={() => run({ kind: 'revive' }, 'سفارش زنده شد و کالاها دوباره نگه داشته شدند. حالا پرداخت را تأیید کنید.')}
            className={`${button} bg-emerald-600 text-white`}>سفارش را زنده کن</button>
          <button type="button" disabled={busy} onClick={() => setTaking(true)} className={`${button} border border-rose-300 bg-white text-rose-700`}>پول باید برگردد</button>
        </div>
      )}
      {taking && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run({ kind: 'take-late-money', ...(note.trim() ? { note } : {}) }, 'پول در خزانه ثبت شد و برگشت آن در پیگیری ماند.', () => setTaking(false)); }}>
          <p className="font-bold">پول روی حساب خریدار در خزانه ثبت می‌شود و سفارش تا برگشت پول در «پیگیری پول» می‌ماند.</p>
          {reasonNeeded && <ReasonField value={note} onChange={setNote} />}
          <div className="grid grid-cols-2 gap-2">
            <button type="submit" disabled={busy || (reasonNeeded && !note.trim())} className={`${button} bg-rose-600 text-white`}>ثبت پول برای برگشت</button>
            <button type="button" disabled={busy} onClick={() => setTaking(false)} className={`${button} border border-slate-300 bg-white text-slate-700`}>انصراف</button>
          </div>
        </form>
      )}
    </section>
  );
}

const REFUND_TONES: Readonly<Record<AdminRefund['status'], string>> = {
  open: 'border-rose-200 bg-rose-50 text-rose-900', paid: 'border-emerald-200 bg-emerald-50 text-emerald-900', closed: 'border-slate-200 bg-slate-50 text-slate-700',
};

/** The money of a cancelled order owed back to its buyer: paid back with the transfer's reference, or closed with a reason */
export function RefundBox({ refund, canAct, busy, run }: { refund: AdminRefund; canAct: boolean; busy: boolean; run: RunOrderAction }) {
  const rial = useRialDisplay();
  const id = useId();
  const [step, setStep] = useState<'pay' | 'close' | null>(null);
  const [text, setText] = useState('');
  const open = (next: 'pay' | 'close' | null) => { setText(''); setStep(next); };
  const ready = step === 'pay' ? normalizeReference(text) !== null : text.trim() !== '';
  const submit = () => (step === 'pay'
    ? run({ kind: 'refund-paid', reference: text }, 'برگشت پول در خزانه ثبت شد.', () => open(null))
    : run({ kind: 'refund-close', note: text }, 'پیگیری برگشت پول بسته شد.', () => open(null)));
  return (
    <section aria-label="برگشت پول" className={`space-y-2 rounded-xl border p-3 text-xs leading-6 ${REFUND_TONES[refund.status]}`}>
      <h4 className="flex items-center justify-between gap-2 text-sm font-black">
        <span>{refund.statusTitle}</span>
        <span>{rial.number(refund.amount)} <span className="text-xs">{rial.label}</span></span>
      </h4>
      {refund.status === 'open' && (
        <p>پول این سفارش در خزانه روی حساب خریدار است و باید به او برگردد. یادآوری: {formatPersianDateTime(refund.dueAt)}. ثبت: {refund.createdBy}.{refund.treasuryNumber && <> پرداخت پیشین آن (<span dir="ltr">{formatPersianCode(refund.treasuryNumber)}</span>) در خزانه باطل شده است.</>}</p>
      )}
      {refund.status === 'paid' && (
        <p>با پرداخت خزانهٔ <span dir="ltr">{formatPersianCode(refund.treasuryNumber)}</span> · {refund.closedBy}{refund.closedAt && ` · ${formatPersianDateTime(refund.closedAt)}`}</p>
      )}
      {refund.status === 'closed' && <p>دلیل: {refund.note} · {refund.closedBy}{refund.closedAt && ` · ${formatPersianDateTime(refund.closedAt)}`}</p>}
      {canAct && step === null && (
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" disabled={busy} onClick={() => open('pay')} className={`${button} bg-emerald-600 text-white`}>پول برگشت داده شد</button>
          <button type="button" disabled={busy} onClick={() => open('close')} className={`${button} border border-slate-300 bg-white text-slate-700`}>بستن بی برگشت پول</button>
        </div>
      )}
      {canAct && step !== null && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (ready) submit(); }}>
          <label htmlFor={id} className="block font-bold">{step === 'pay' ? 'شمارهٔ پیگیری واریز به خریدار' : 'چرا پول برنمی‌گردد؟'}</label>
          {step === 'pay'
            ? <input id={id} dir="ltr" autoComplete="off" value={text} onChange={e => setText(e.target.value)} className={`${field} text-slate-800`} />
            : <textarea id={id} rows={2} maxLength={REVIEW_NOTE_MAX} value={text} onChange={e => setText(e.target.value)} className={`${field} text-slate-800`} placeholder="مثلاً: خریدار با همین پول سفارش دیگری گرفت" />}
          <p>
            {step === 'pay'
              ? 'همین مبلغ از حساب دریافت سایت، به نام خریدار، در خزانه پرداخت ثبت می‌شود.'
              : 'در خزانه چیزی ثبت نمی‌شود و پول روی حساب خریدار می‌ماند.'}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="submit" disabled={busy || !ready} className={`${button} bg-slate-900 text-white`}>{step === 'pay' ? 'ثبت پرداخت' : 'بستن'}</button>
            <button type="button" disabled={busy} onClick={() => open(null)} className={`${button} border border-slate-300 bg-white text-slate-700`}>انصراف</button>
          </div>
        </form>
      )}
    </section>
  );
}

/** «لغو سفارش»: with a receipt still waiting it asks first whether the money arrived; if so the money is owed back */
export function CancelOrder({ order, busy, run, onClose }: { order: AdminOrderDetail; busy: boolean; run: RunOrderAction; onClose: () => void }) {
  const waiting = waitingReceipts(order).length > 0;
  const [arrived, setArrived] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  const reasonNeeded = arrived === true && needsReason(order);
  const ready = !waiting || (arrived !== null && (!reasonNeeded || note.trim() !== ''));
  const cancel = () => run(
    waiting ? { kind: 'cancel', moneyArrived: arrived === true, ...(reasonNeeded ? { note } : {}) } : { kind: 'cancel' },
    arrived === true ? 'سفارش لغو شد و برگشت پول در پیگیری ماند.' : 'سفارش لغو شد.', onClose,
  );
  return (
    <div className="flex w-full flex-col gap-2 rounded-xl bg-rose-50 p-3 text-rose-800 sm:w-auto">
      {waiting && (
        <fieldset className="space-y-1 text-xs">
          <legend className="font-black">پول رسیدِ در انتظار به حساب رسیده است؟</legend>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="money-arrived" checked={arrived === false} onChange={() => setArrived(false)} />نه، نرسیده؛ رسید رد شود</label>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="money-arrived" checked={arrived === true} onChange={() => setArrived(true)} />بله، رسیده و باید به خریدار برگردد</label>
        </fieldset>
      )}
      {/* its own words: the confirm box may be asking for its reason on the same screen */}
      {reasonNeeded && <ReasonField value={note} onChange={setNote} label="رسید هشدار دارد؛ چرا پولش پذیرفته می‌شود؟" />}
      <p className="text-xs font-bold">پیش‌فاکتور باطل و کالاها آزاد می‌شوند. لغو شود؟</p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy || !ready} onClick={cancel} className={`${button} bg-rose-600 text-white`}>بله، لغو شود</button>
        <button type="button" disabled={busy} onClick={onClose} className={`${button} border border-slate-300 text-slate-700`}>نه</button>
      </div>
    </div>
  );
}
