import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Phone, ShoppingBag } from 'lucide-react';
import toast from 'react-hot-toast';
import { Modal } from '../common/Modal';
import { useStorefrontOrderActionMutation, useStorefrontOrderQuery } from '../../hooks/queries/useStorefrontQueries';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import type { AdminOrderDetail, AdminReceipt } from '../../lib/storefront/storefrontOrderContracts';
import { RECEIPTS_PENDING_MAX, RECEIPTS_PER_ORDER_MAX, REJECT_REASON_MAX, TRACKING_CODE_MAX } from '../../lib/storefront/storefrontOrderRules';
import { ORDER_STATUS_TONES, RECEIPT_STATUS_TONES } from './storefrontOrderTones';
import { ORDER_BUTTON as button, ORDER_FIELD as field, type RunOrderAction as Run } from './storefrontOrderForm';
import { CancelOrder, LatePayment, ReasonField, ReceiptWarnings, RefundBox, needsReason, waitingReceipts } from './StorefrontOrderMoney';
import { formatPersianCode, formatPersianNumber } from '../../utils/persianNumber';
import { CodeText } from '../common/CodeText';
import { formatPersianDateTime } from '../../utils/dateUtils';
import { errorMessageOf } from '../../utils';

/**
 * v11 phase 8.2a (start plan §5): one site order for a colleague: who and where, what was sold (read from the ERP
 * document), each receipt with «رد رسید» and (launch pack part 6) one «تأیید پرداخت» for the waiting ones by their sum,
 * and the next step (cancel, ship with a tracking code, deliver); 8.2b part 2: an on-account order of a buyer group gets «تأیید سفارش به حساب» instead of receipts.
 * The server decides what is allowed (`actions`) and checks it again; confirming also needs the
 * treasury and finalize keys, which the server checks and explains.
 */
/** v12 phase 11b: a line whose amount is below its count × unit price carries a sale or a share of the code */
const discounted = (line: { unitPrice: string; quantity: number; lineAmount: string }): boolean =>
  /^\d+$/.test(line.unitPrice) && /^\d+$/.test(line.lineAmount) && Number.isInteger(line.quantity)
  && BigInt(line.lineAmount) < BigInt(line.unitPrice) * BigInt(line.quantity);

/** v12 phase 11b: the items before the sales (the order keeps them after the sales and the sale total apart), whole rials */
const saleIncluded = (itemsAmount: string, saleAmount: string): string =>
  (/^\d+$/.test(itemsAmount) && /^\d+$/.test(saleAmount) ? (BigInt(itemsAmount) + BigInt(saleAmount)).toString() : itemsAmount);

export function StorefrontOrderDetail({ id, canManage, onClose }: { id: number; canManage: boolean; onClose: () => void }) {
  const order = useStorefrontOrderQuery(id);
  const act = useStorefrontOrderActionMutation(id);
  const data = order.data;

  const run: Run = (action, done, after) => {
    if (!data) return;
    act.mutate({ action, version: data.version }, {
      onSuccess: () => { toast.success(done); after?.(); },
      onError: (err) => toast.error(errorMessageOf(err)),
    });
  };

  return (
    <Modal isOpen onClose={onClose} size="lg" icon={<ShoppingBag className="h-5 w-5" />}
      title={data ? `سفارش ${formatPersianCode(data.number)}` : 'سفارش سایت'}
      badge={data && <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${ORDER_STATUS_TONES[data.status]}`}>{data.statusTitle}</span>}
      subtitle={data && formatPersianDateTime(data.createdAt)}
      containerClassName="max-h-[94dvh]"
      footer={data && canManage && hasStep(data) ? <OrderSteps order={data} busy={act.isPending} run={run} /> : undefined}>
      {order.isLoading && <p className="text-sm text-slate-500">در حال خواندن…</p>}
      {order.isError && <p className="text-sm text-rose-700">{errorMessageOf(order.error)}</p>}
      {data && <OrderBody order={data} canManage={canManage} busy={act.isPending} run={run} />}
    </Modal>
  );
}

function OrderBody({ order, canManage, busy, run }: { order: AdminOrderDetail; canManage: boolean; busy: boolean; run: Run }) {
  const rial = useRialDisplay();
  return (
    <div className="space-y-4 text-sm">
      {order.payBefore && <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">کالاها تا {formatPersianDateTime(order.payBefore)} برای این سفارش نگه داشته شده‌اند.</p>}
      {order.cancelReasonTitle && <p className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700">{order.cancelReasonTitle}</p>}
      {/* v12: money out of step with the order: a payment after it ended, or the money owed back */}
      {canManage && order.actions.latePayment && <LatePayment order={order} busy={busy} run={run} />}
      {order.refund && <RefundBox refund={order.refund} canAct={canManage && order.actions.refund} busy={busy} run={run} />}
      <BuyerBox order={order} />

      {/* v12 phase 8c (site review 2.5): the buyer, whom the customer is, when someone else receives the order */}
      {(order.orderedBy.name !== order.recipient.name || order.orderedBy.phone !== order.recipient.phone || order.orderedBy.email) && (
        <section aria-label="خریدار" className="space-y-1">
          <h4 className="text-xs font-black text-slate-500">خریدار</h4>
          <p className="font-bold text-slate-800">{order.orderedBy.name}</p>
          <a href={`tel:${order.orderedBy.phone}`} className="inline-flex min-h-11 items-center gap-1.5 font-bold text-sky-700" dir="ltr">
            <Phone className="h-4 w-4" />{formatPersianCode(order.orderedBy.phone)}
          </a>
          {/* v12 phase 8e: an order proven by an email code; its phone was not proven, and the customer goes by the email */}
          {order.orderedBy.email && (
            <p className="text-xs text-slate-600">
              ایمیل تأییدشده: <a href={`mailto:${order.orderedBy.email}`} dir="ltr" className="font-bold text-sky-700">{order.orderedBy.email}</a> (شمارهٔ همراه تأیید نشده است)
            </p>
          )}
        </section>
      )}
      {order.gift && (
        <p className="rounded-xl bg-violet-50 p-3 text-xs leading-6 text-violet-900">
          <span className="font-black">هدیه است:</span> قیمت روی بسته نیاید.{order.gift.message ? ` پیام کارت: ${order.gift.message}` : ''}
        </p>
      )}

      <section aria-label="گیرنده" className="space-y-1">
        <h4 className="text-xs font-black text-slate-500">گیرنده</h4>
        <p className="font-bold text-slate-800">{order.recipient.name}</p>
        <a href={`tel:${order.recipient.phone}`} className="inline-flex min-h-11 items-center gap-1.5 font-bold text-sky-700" dir="ltr">
          <Phone className="h-4 w-4" />{formatPersianCode(order.recipient.phone)}
        </a>
        <p className="text-slate-700">{order.recipient.province}، {order.recipient.city}، {order.recipient.address}</p>
        <p className="text-xs text-slate-500">کد پستی <span dir="ltr"><CodeText value={order.recipient.postalCode} /></span></p>
        {order.note && <p className="rounded-xl bg-amber-50 p-2.5 text-xs text-amber-900">یادداشت خریدار: {order.note}</p>}
      </section>

      <section aria-label="اقلام" className="space-y-2">
        <h4 className="text-xs font-black text-slate-500">اقلام</h4>
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100">
          {order.lines.map(line => (
            <li key={`${line.sku}-${line.slug}`} className="flex items-start justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="font-bold text-slate-800">{line.name}</p>
                <p className="text-xs text-slate-500">
                  <span dir="ltr"><CodeText value={line.sku} /></span> · {formatPersianNumber(line.quantity)} عدد × {rial.number(line.unitPrice)}
                  {/* v12 phase 11b: the line's amount is after its sale or its share of the code (the rows below say which) */}
                  {discounted(line) && ' · با تخفیف'}
                </p>
              </div>
              <span className="shrink-0 font-bold">{rial.number(line.lineAmount)}</span>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 rounded-xl bg-slate-50 p-3">
          {/* v12 phase 11b: the items before the sales, what the sales and the code took off (lines show the proforma's own amounts) */}
          <div className="flex justify-between"><dt className="text-slate-600">جمع کالاها</dt><dd>{rial.number(saleIncluded(order.itemsAmount, order.saleAmount))}</dd></div>
          {order.saleAmount !== '0' && order.saleAmount !== '' && (
            <div className="flex justify-between"><dt className="text-slate-600">تخفیف حراج</dt><dd>− {rial.number(order.saleAmount)}</dd></div>
          )}
          {order.discount && (
            <div className="flex justify-between gap-2"><dt className="text-slate-600">کد تخفیف <span dir="ltr"><CodeText value={order.discount.code} /></span></dt><dd>− {rial.number(order.discount.amount)}</dd></div>
          )}
          <div className="flex justify-between gap-2">
            <dt className="text-slate-600">{order.shipping.title}</dt>
            <dd>{order.shipping.kind === 'on_delivery' ? 'پس‌کرایه' : rial.number(order.shipping.amount)}</dd>
          </div>
          <div className="flex justify-between font-black"><dt>قابل پرداخت ({rial.label})</dt><dd>{rial.number(order.payableAmount)}</dd></div>
        </dl>
        <p className="text-xs text-slate-500">
          سند ERP: {order.documentRef ? <span dir="ltr">{formatPersianCode(order.documentRef)}</span> : `#${formatPersianNumber(order.documentId)}`}
          {order.documentStatus === 'voided' && ' (باطل‌شده)'}
          {order.trackingCode && <> · کد رهگیری ارسال <span dir="ltr"><CodeText value={order.trackingCode} /></span></>}
        </p>
      </section>

      {order.paymentMethod === 'card' && (
        <section aria-label="رسیدهای پرداخت" className="space-y-2">
          <h4 className="text-xs font-black text-slate-500">رسیدهای پرداخت</h4>
          {order.receipts.length === 0 && <p className="text-xs text-slate-500">خریدار هنوز رسیدی نفرستاده است.</p>}
          {order.receipts.map(receipt => (
            <ReceiptCard key={receipt.id} receipt={receipt}
              orderId={order.id} canReview={canManage && receipt.status === 'pending' && order.actions.reject} busy={busy} run={run} />
          ))}
          <PendingSum order={order} canManage={canManage} busy={busy} run={run} />
        </section>
      )}
    </div>
  );
}

/** v11 phase 8.2b part 2: the buyer account and group the order came with, and how it is paid */
function BuyerBox({ order }: { order: AdminOrderDetail }) {
  const rial = useRialDisplay();
  if (!order.buyer && order.paymentMethod === 'card') return null;
  return (
    <section aria-label="خریدار" className="space-y-1 rounded-xl border border-slate-200 p-3 text-xs">
      <p className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-bold text-slate-700">پرداخت: {order.paymentMethodTitle}</span>
        {order.group && <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 font-bold text-indigo-800">گروه خریدار: {order.group.title}</span>}
      </p>
      {order.buyer && <p className="text-slate-700">حساب سایت: {order.buyer.companyName ? `${order.buyer.companyName} (${order.buyer.name})` : order.buyer.name}</p>}
      {order.actions.approveOnAccount && (
        <p className="rounded-lg bg-amber-50 p-2 text-amber-900">
          پیش از تأیید، ماندهٔ حساب طرف حساب را در <Link to="/customers" state={{ editCustomerId: order.customerId }} className="font-bold underline">پروندهٔ طرف حساب</Link> ببینید.
          {order.group && BigInt(order.group.creditLimit || '0') > 0n && <> سقف اعتبار گروه: {rial.number(order.group.creditLimit)} {rial.label}.</>}
        </p>
      )}
    </section>
  );
}

/**
 * v12 phase 10 (launch pack part 6): the receipts still waiting are confirmed together, by their sum, once it equals the
 * payable amount; until then the colleague waits for the buyer's next receipt or rejects a wrong one
 */
function PendingSum({ order, canManage, busy, run }: { order: AdminOrderDetail; canManage: boolean; busy: boolean; run: Run }) {
  const rial = useRialDisplay();
  const [note, setNote] = useState('');
  const waiting = waitingReceipts(order);
  // v12: an ended order's waiting receipts are a late payment, with its own box
  if (waiting.length === 0 || order.status === 'cancelled') return null;
  const reasonNeeded = needsReason(order);
  const over = BigInt(order.pendingAmount) > BigInt(order.payableAmount);
  // the buyer may send no more: three wait already, or the order has had all the receipts it takes
  const capped = waiting.length >= RECEIPTS_PENDING_MAX || order.receipts.length >= RECEIPTS_PER_ORDER_MAX;
  const tone = order.actions.confirm ? 'bg-emerald-50 text-emerald-900' : over ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-900';
  return (
    <div className={`space-y-2 rounded-xl p-3 text-xs leading-6 ${tone}`}>
      <p className="font-bold">
        {waiting.length > 1 ? `جمع ${formatPersianNumber(waiting.length)} رسید در انتظار` : 'رسید در انتظار'}: {rial.number(order.pendingAmount)} از {rial.number(order.payableAmount)} {rial.label}
      </p>
      {!order.actions.confirm && !over && (capped ? (
        <p>هنوز {rial.number(order.remainingAmount)} {rial.label} کم است و خریدار رسید دیگری نمی‌تواند بفرستد. رسید نادرست را رد کنید تا خریدار به جایش بفرستد، یا با خریدار هماهنگ کنید و سفارش را لغو کنید.</p>
      ) : (
        <p>خریدار هنوز {rial.number(order.remainingAmount)} {rial.label} دیگر باید بفرستد (تا سه رسید با هم جمع می‌شوند). تا جمع رسیدها به مبلغ سفارش نرسد پرداخت تأیید نمی‌شود؛ رسید نادرست را رد کنید.</p>
      ))}
      {over && <p>جمع رسیدها از مبلغ قابل پرداخت بیشتر است؛ رسید نادرست را رد کنید یا با خریدار هماهنگ کنید.</p>}
      {canManage && order.actions.confirm && reasonNeeded && <ReasonField value={note} onChange={setNote} />}
      {canManage && order.actions.confirm && (
        <button type="button" disabled={busy || (reasonNeeded && !note.trim())}
          onClick={() => run({ kind: 'confirm', receiptIds: waiting.map(r => r.id), ...(reasonNeeded ? { note } : {}) }, 'پرداخت تأیید شد و فاکتور قطعی شد.')}
          className={`${button} w-full bg-emerald-600 text-white`}>
          {waiting.length > 1 ? `تأیید پرداخت (${formatPersianNumber(waiting.length)} رسید)` : 'تأیید پرداخت'}
        </button>
      )}
    </div>
  );
}

function ReceiptCard({ receipt, orderId, canReview, busy, run }: { receipt: AdminReceipt; orderId: number; canReview: boolean; busy: boolean; run: Run }) {
  const rial = useRialDisplay();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold">{rial.number(receipt.amount)} <span className="text-xs text-slate-500">{rial.label}</span></span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${RECEIPT_STATUS_TONES[receipt.status]}`}>{receipt.statusTitle}</span>
      </div>
      <p className="text-xs text-slate-600">
        {receipt.transferKindTitle} · پیگیری <span dir="ltr">{receipt.reference}</span>
        {receipt.cardLast4 && <> · کارت ****<span dir="ltr">{formatPersianCode(receipt.cardLast4)}</span></>} · {formatPersianDateTime(receipt.paidAt)}
      </p>
      {receipt.hasImage && (
        <a href={`/api/storefront/orders/${orderId}/receipts/${receipt.id}/image`} target="_blank" rel="noopener noreferrer" className="block">
          <img src={`/api/storefront/orders/${orderId}/receipts/${receipt.id}/image`} alt="تصویر رسید" loading="lazy"
            className="max-h-64 w-full rounded-lg border border-slate-100 object-contain" />
        </a>
      )}
      <ReceiptWarnings warnings={receipt.warnings} />
      {receipt.rejectReason && <p className="text-xs text-rose-700">دلیل رد: {receipt.rejectReason}</p>}
      {receipt.reviewedBy && <p className="text-xs text-slate-500">بررسی: {receipt.reviewedBy}{receipt.reviewedAt && ` · ${formatPersianDateTime(receipt.reviewedAt)}`}</p>}
      {receipt.reviewNote && <p className="text-xs text-slate-600">دلیل پذیرفتن با هشدار: {receipt.reviewNote}</p>}
      {canReview && !rejecting && (
        <button type="button" disabled={busy} onClick={() => setRejecting(true)} className={`${button} w-full border border-rose-300 text-rose-700`}>رد این رسید</button>
      )}
      {canReview && rejecting && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run({ kind: 'reject-receipt', receiptId: receipt.id, reason }, 'رسید رد شد؛ خریدار می‌تواند به جایش رسید تازه بفرستد.', () => setRejecting(false)); }}>
          <label className="block text-xs font-bold text-slate-700" htmlFor={`reject-${receipt.id}`}>دلیل رد (خریدار آن را می‌بیند)</label>
          <textarea id={`reject-${receipt.id}`} rows={2} maxLength={REJECT_REASON_MAX} value={reason} onChange={e => setReason(e.target.value)} className={field} />
          <div className="grid grid-cols-2 gap-2">
            <button type="submit" disabled={busy || !reason.trim()} className={`${button} bg-rose-600 text-white`}>رد رسید</button>
            <button type="button" disabled={busy} onClick={() => setRejecting(false)} className={`${button} border border-slate-300 text-slate-700`}>انصراف</button>
          </div>
        </form>
      )}
    </div>
  );
}

const hasStep = ({ actions }: AdminOrderDetail): boolean => actions.fulfil !== null || actions.cancel || actions.approveOnAccount;

function OrderSteps({ order, busy, run }: { order: AdminOrderDetail; busy: boolean; run: Run }) {
  const [tracking, setTracking] = useState(order.trackingCode);
  const [cancelling, setCancelling] = useState(false);
  const next = order.actions.fulfil;
  return (
    <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-end sm:justify-end">
      {order.actions.approveOnAccount && !cancelling && (
        <button type="button" disabled={busy} onClick={() => run({ kind: 'approve-on-account' }, 'سفارش به حساب تأیید شد و فاکتور قطعی شد.')}
          className={`${button} bg-emerald-600 text-white`}>تأیید سفارش به حساب</button>
      )}
      {next === 'shipped' && (
        <form className="flex w-full flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); run({ kind: 'fulfil', status: 'shipped', trackingCode: tracking }, 'سفارش ارسال‌شده ثبت شد.'); }}>
          <label className="w-full text-xs font-bold text-slate-700">
            کد رهگیری مرسوله (اختیاری)
            <input value={tracking} maxLength={TRACKING_CODE_MAX} onChange={e => setTracking(e.target.value)} dir="ltr" className={`${field} mt-1`} />
          </label>
          <button type="submit" disabled={busy} className={`${button} shrink-0 bg-sky-600 text-white`}>ثبت ارسال</button>
        </form>
      )}
      {next === 'delivered' && (
        <button type="button" disabled={busy} onClick={() => run({ kind: 'fulfil', status: 'delivered', trackingCode: order.trackingCode }, 'تحویل سفارش ثبت شد.')}
          className={`${button} bg-violet-600 text-white`}>ثبت تحویل</button>
      )}
      {order.actions.cancel && !cancelling && (
        <button type="button" disabled={busy} onClick={() => setCancelling(true)} className={`${button} border border-rose-300 text-rose-700`}>لغو سفارش</button>
      )}
      {order.actions.cancel && cancelling && <CancelOrder order={order} busy={busy} run={run} onClose={() => setCancelling(false)} />}
    </div>
  );
}
