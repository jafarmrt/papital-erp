import { Form, Link, redirect, useNavigation } from 'react-router';
import { CheckCircle2 } from 'lucide-react';
import type { Route } from './+types/order';
import type { BuyerOrder } from '@erp/storefront/storefrontOrderContracts';
import { RECEIPT_IMAGE_BYTES_MAX } from '@erp/storefront/storefrontOrderRules';
import { accountCall, crossSite, sameSite, sessionOf, type ApiAnswer } from '../lib/account.server';
import { isOrderNumber, orderKeyOf, paidAtIso } from '../lib/orderKeys.server';
import { purchaseIdOf } from '../lib/saleEvents.server';
import { siteEnv } from '../lib/site.server';
import { faDateTime, faDigits, faNumber, formatPrice, grouped4, recentDays } from '../lib/format';
import { pageMeta } from '../lib/meta';
import { Field, FormError, FormNote, SubmitButton } from '../components/AccountForm';
import { ReceiptImageField } from '../components/ReceiptImageField';
import { CopyButton } from '../components/CopyButton';
import { EndedOrder } from '../components/EndedOrder';
import { amountToCopy, amountUnit, cardToCopy, ibanToCopy } from '../lib/copyText';
import { purchaseEvent, useSaleEvent } from '../components/SaleEvents';
import { useRootData } from '../root';
import { productPath } from '../lib/brand';

/**
 * v11 phase 8.2: one order, as its buyer sees it. The page reads the order with the tracking key this browser kept when
 * it placed the order (`sf_orders`), or, for a signed-in buyer, as one of the account's own orders. Without either it
 * goes to «پیگیری سفارش», where the number and key are typed.
 *
 * - While the order waits for payment it shows where to pay and takes the card-to-card receipt (a plain multipart form;
 *   the photo is optional). An account's own order takes the receipt through the account, so any phone it is signed in
 *   on can send it.
 * - v12 phase 10 (launch pack part 6, site review 2.1): a card has a daily cap, so the buyer may pay in up to three
 *   transfers, card to card or by PAYA or SATNA to the Sheba number, and send a receipt for each; while the waiting ones
 *   leave part of the amount, the page shows what is left and takes the next one.
 * - v12: an order that ended by itself takes the receipt of money already sent for some days more; a cancelled order's
 *   page says what becomes of its money (`EndedOrder.tsx`).
 * - A signed-in buyer looking at a guest order with its key can add it to the account.
 */
type Source = 'account' | 'key';

async function readOrder(request: Request, number: string): Promise<{ order: BuyerOrder; source: Source; key: string } | null> {
  if (sessionOf(request)) {
    const mine = await accountCall<BuyerOrder>(request, 'GET', `/account/orders/${number}`);
    if (mine.data) return { order: mine.data, source: 'account', key: orderKeyOf(request, number) };
    if (mine.status >= 500) throw new Response('در دسترس نیست', { status: 503 });
  }
  const key = orderKeyOf(request, number);
  if (!key) return null;
  const keyed = await accountCall<BuyerOrder>(request, 'GET', `/orders/${number}`, undefined, { orderKey: key });
  if (keyed.status >= 500) throw new Response('در دسترس نیست', { status: 503 });
  return keyed.data ? { order: keyed.data, source: 'key', key } : null;
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const number = params.number;
  if (!isOrderNumber(number)) throw new Response('پیدا نشد', { status: 404 });
  const found = await readOrder(request, number);
  if (!found) throw redirect(`/orders/track?number=${number}`);
  const placed = new URL(request.url).searchParams.get('placed') === '1';
  return {
    ...found,
    signedIn: Boolean(sessionOf(request)),
    placed,
    // v12 phase 10: the purchase's id for the statistics service, only on the page the checkout leads to
    purchaseId: placed ? purchaseIdOf(number) : '',
    // v12: a late receipt may be of a transfer up to a month old, the oldest the ERP takes
    days: recentDays(found.order.status === 'cancelled' ? 30 : 7),
    siteUrl: siteEnv().siteUrl,
  };
}

export const headers = () => ({ 'Cache-Control': 'no-store' });

export function meta({ data, matches }: Route.MetaArgs) {
  return [...pageMeta({ matches, title: `سفارش ${faDigits(data?.order.number ?? '')}`, description: 'وضعیت سفارش پاپیتال', path: '/orders', siteUrl: data?.siteUrl ?? '' }), { name: 'robots', content: 'noindex' }];
}

interface ActionAnswer { error?: string; field?: string; done?: 'receipt' | 'claim'; claimError?: string }

/** A multipart post a little above the photo limit is refused before it is read */
const POST_BYTES_MAX = Math.ceil(RECEIPT_IMAGE_BYTES_MAX * 1.1) + 64 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** site design piece 8c: the amount the receipt form starts with, as the page writes amounts (the server reads it back: `latin`, no «٬») */
const shownAmount = (toman: string | undefined) => (toman && /^\d{1,15}$/.test(toman) ? faDigits(toman.replace(/\B(?=(\d{3})+(?!\d))/g, '٬')) : toman);
const latin = (value: string) => value.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

async function imageDataUrl(entry: FormDataEntryValue | null): Promise<string | ActionAnswer> {
  if (!entry || typeof entry === 'string' || entry.size === 0) return '';
  if (!IMAGE_TYPES.has(entry.type)) return { error: 'عکس رسید باید JPEG، PNG یا WEBP باشد.', field: 'image' };
  if (entry.size > RECEIPT_IMAGE_BYTES_MAX) return { error: 'عکس رسید بزرگ است؛ تصویر صفحه (اسکرین‌شات) یا عکس کوچک‌تری بفرستید.', field: 'image' };
  return `data:${entry.type};base64,${Buffer.from(await entry.arrayBuffer()).toString('base64')}`;
}

export async function action({ request, params }: Route.ActionArgs): Promise<ActionAnswer | Response> {
  if (!sameSite(request)) return crossSite();
  const number = params.number;
  if (!isOrderNumber(number)) throw new Response('پیدا نشد', { status: 404 });
  if (Number(request.headers.get('content-length') ?? 0) > POST_BYTES_MAX) return { error: 'عکس رسید بزرگ است؛ عکس کوچک‌تری بفرستید.', field: 'image' };
  const found = await readOrder(request, number);
  if (!found) return redirect(`/orders/track?number=${number}`);
  const form = await request.formData();
  const intent = String(form.get('intent') ?? '');

  if (intent === 'claim') {
    if (found.source !== 'key' || !found.key) return { claimError: 'این سفارش در حساب شماست.' };
    const claimed = await accountCall<BuyerOrder>(request, 'POST', '/account/orders/claim', { number, accessKey: found.key });
    return claimed.data ? { done: 'claim' } : { claimError: claimed.error };
  }
  if (intent !== 'receipt') return {};

  const image = await imageDataUrl(form.get('image'));
  if (typeof image !== 'string') return image;
  const toman = latin(String(form.get('amount') ?? '')).replace(/[\s,٬،]/g, '');
  const paidAt = paidAtIso(Number(form.get('day') ?? -1), String(form.get('time') ?? ''));
  if (!paidAt) return { error: 'ساعت واریز را مانند ۱۴:۳۰ بنویسید.', field: 'time' };
  const transferKind = form.get('transferKind') === 'sheba' ? 'sheba' as const : 'card' as const;
  const body = {
    reference: String(form.get('reference') ?? '').slice(0, 80),
    // a card receipt goes as before, so a site updated before its ERP still sends one
    ...(transferKind === 'sheba' ? { transferKind } : {}),
    cardLast4: transferKind === 'card' ? String(form.get('cardLast4') ?? '').slice(0, 20) : '',
    amount: /^\d{1,15}$/.test(toman) ? `${toman}0` : toman.slice(0, 30),
    paidAt,
    ...(image ? { image } : {}),
  };
  const sent: ApiAnswer<BuyerOrder> = found.source === 'account'
    ? await accountCall<BuyerOrder>(request, 'POST', `/account/orders/${number}/receipts`, body)
    : await accountCall<BuyerOrder>(request, 'POST', `/orders/${number}/receipts`, body, { orderKey: found.key });
  return sent.data ? { done: 'receipt' } : { error: sent.error, field: sent.field ?? '' };
}

export default function OrderPage({ loaderData, actionData }: Route.ComponentProps) {
  const { order, source, key, signedIn, placed, days } = loaderData;
  const answer = actionData as ActionAnswer | undefined;
  const busy = useNavigation().state === 'submitting';
  // v12 phase 12e: an order of the buyer's account that arrived offers «نظرتان دربارهٔ این قطعه» beside each item
  const root = useRootData();
  const reviewForms = root?.reviewForms === true && order.status === 'delivered';
  const reviewable = reviewForms && source === 'account';
  // site review fix 2 (owner decision 3): a delivered order read by its key takes reviews once it is in an account
  const reviewHint = reviewForms && source === 'key' && answer?.done !== 'claim';
  const REVIEW_HINT = 'برای نوشتن نظر دربارهٔ این قطعه‌ها، این سفارش را به حساب خود اضافه کنید.';
  const bad = (f: string) => answer?.field === f;
  // site design piece 8a: the server's words for the field it refused, shown under that field
  const why = (f: string) => (answer?.field === f ? answer?.error : undefined);
  const shippingAmount = order.shipping.kind === 'cost' ? order.shipping.amount : '';
  // v12 phase 11b: what the sales took off (an order of an older ERP has none)
  const saleAmount = typeof order.saleAmount === 'string' && /^[1-9]\d{0,19}$/.test(order.saleAmount) && /^\d{1,20}$/.test(order.itemsAmount) ? order.saleAmount : '';
  // a line before its sale and code: the unit price × the count (an amount the ERP sent malformed is shown as it came)
  const grossOf = (line: { unitPrice: string; quantity: number; lineAmount: string }) =>
    (/^\d{1,20}$/.test(line.unitPrice) && Number.isInteger(line.quantity) ? (BigInt(line.unitPrice) * BigInt(line.quantity)).toString() : line.lineAmount);
  // launch pack part 6: part of the amount already has a receipt waiting; the form asks for what is left
  const partly = Boolean(order.pendingAmount) && order.pendingAmount !== '0' && Boolean(order.remainingAmount) && order.remainingAmount !== '0';
  // v12 phase 10: the Sheba choice only when the shop gave a Sheba number, and the only one when it gave no card
  // v12: an ended order names no card any more, so both ways the money may have gone are offered
  const ended = order.status === 'cancelled';
  const sheba = Boolean(order.payment?.iban) || (ended && order.canSendReceipt);
  const cardless = sheba && !ended && !order.payment?.cardNumber;
  // v12 phase 10: «خرید», once for the order in this browser, when the checkout has just placed it
  const sale = placed && loaderData.purchaseId ? purchaseEvent(order, loaderData.purchaseId) : null;
  useSaleEvent(sale, sale ? `order:${order.number}` : '', true);

  return (
    <div className="mx-auto w-full max-w-xl px-4 pt-6 pb-16 lg:pt-10">
      {signedIn ? (
        <nav aria-label="مسیر" className="text-sm text-muted-foreground"><Link to="/account" className="hover:text-foreground">حساب من</Link></nav>
      ) : null}
      {placed ? (
        <p role="status" className="mt-3 flex items-center gap-2 rounded-control border border-brand/40 bg-card px-4 py-3 font-bold text-brand">
          <CheckCircle2 className="size-5" aria-hidden />سفارش شما ثبت شد.
        </p>
      ) : null}
      <h1 className="mt-3 text-2xl font-extrabold lg:text-3xl">سفارش {faDigits(order.number)}</h1>
      <div className="tile-rule mt-4 w-24" aria-hidden />
      <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="text-muted-foreground">وضعیت</dt><dd className="font-bold">{order.statusTitle}</dd>
        <dt className="text-muted-foreground">زمان ثبت</dt><dd>{faDateTime(order.createdAt)}</dd>
        <dt className="text-muted-foreground">پرداخت</dt><dd>{order.paymentMethodTitle}</dd>
        {order.trackingCode ? (<><dt className="text-muted-foreground">کد رهگیری مرسوله</dt><dd dir="ltr" className="text-start font-bold">{faDigits(order.trackingCode)}</dd></>) : null}
        {order.cancelReasonTitle ? (<><dt className="text-muted-foreground">دلیل لغو</dt><dd>{order.cancelReasonTitle}</dd></>) : null}
      </dl>

      {answer?.done === 'receipt' ? (
        <div className="mt-6">
          <FormNote>
            {order.canSendReceipt
              ? ended ? 'رسید شما رسید. اگر واریز دیگری هم برای این سفارش داشته‌اید، رسید آن را هم بفرستید.'
                : `رسید شما رسید. ${formatPrice(order.remainingAmount)} دیگر مانده است؛ پس از واریز آن، رسیدش را هم از همین صفحه بفرستید.`
              : ended ? 'رسید شما رسید و فروشگاه آن را بررسی می‌کند.' : 'رسید شما رسید. پس از تأیید فروشگاه، سفارش آماده و فرستاده می‌شود.'}
          </FormNote>
        </div>
      ) : null}
      {answer?.done === 'claim' ? <div className="mt-6"><FormNote>سفارش به حساب شما افزوده شد.</FormNote></div> : null}
      {order.status === 'awaiting_approval' ? <div className="mt-6"><FormNote>سفارش «به حساب» شما پس از تأیید فروشگاه آماده و فرستاده می‌شود.</FormNote></div> : null}
      {ended ? <EndedOrder order={order} contact={root?.shop.contact} whatsapp={root?.whatsapp ?? ''} /> : null}

      {order.payment ? (
        <section className="mt-8 space-y-4 rounded-surface border border-brand/40 bg-card p-5" aria-labelledby="pay">
          <h2 id="pay" className="text-lg font-extrabold">{cardless ? 'پرداخت با شبا' : sheba ? 'پرداخت کارت‌به‌کارت یا با شبا' : 'پرداخت کارت‌به‌کارت'}</h2>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <p className="text-lg">مبلغ: <span className="font-extrabold">{formatPrice(order.payableAmount)}</span></p>
            {partly ? null : <CopyButton text={amountToCopy(order.payableAmount)} label={`کپی مبلغ به ${amountUnit(order.payableAmount)}`} />}
          </div>
          {partly ? (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <p data-remaining className="font-bold">رسیدهای فرستاده: {formatPrice(order.pendingAmount)}؛ مانده: <span className="text-brand">{formatPrice(order.remainingAmount)}</span></p>
              <CopyButton text={amountToCopy(order.remainingAmount)} label={`کپی مبلغ مانده به ${amountUnit(order.remainingAmount)}`} />
            </div>
          ) : null}
          <p className="text-sm leading-7 text-muted-foreground">
            {sheba && !cardless ? 'اگر سقف روزانهٔ کارتتان کمتر از مبلغ است، با چند کارت یا با پایا و ساتنا به شمارهٔ شبا بپردازید.' : 'اگر سقف روزانه‌تان کمتر از مبلغ است، در چند واریز بپردازید.'}
            {' '}تا سه واریز برای یک سفارش پذیرفته است؛ برای هر واریز رسیدش را جدا بفرستید.
          </p>
          {order.payBefore ? <p className="text-sm leading-7 text-muted-foreground">کالاها تا {faDateTime(order.payBefore)} برای شما کنار گذاشته شده‌اند؛ تا آن زمان پرداخت کنید و رسید را بفرستید.</p> : null}
          <dl className="space-y-3">
            {order.payment.cardNumber ? (
              <div>
                <dt className="text-sm text-muted-foreground">شمارهٔ کارت</dt>
                <dd className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <span dir="ltr" className="min-w-0 select-all text-start text-xl font-extrabold tracking-wide">{grouped4(order.payment.cardNumber)}</span>
                  <CopyButton text={cardToCopy(order.payment.cardNumber)} label="کپی شمارهٔ کارت" />
                </dd>
              </div>
            ) : null}
            {order.payment.iban ? (
              <div>
                <dt className="text-sm text-muted-foreground">شمارهٔ شبا</dt>
                <dd className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <span dir="ltr" className="min-w-0 select-all text-start font-bold break-all">{grouped4(order.payment.iban)}</span>
                  <CopyButton text={ibanToCopy(order.payment.iban)} label="کپی شمارهٔ شبا" />
                </dd>
              </div>
            ) : null}
            {order.payment.cardHolder ? (<div><dt className="text-sm text-muted-foreground">به نام</dt><dd className="font-bold">{order.payment.cardHolder}{order.payment.bankName ? `، ${order.payment.bankName}` : ''}</dd></div>) : null}
          </dl>
        </section>
      ) : null}

      {order.canSendReceipt ? (
        <section className="mt-8" aria-labelledby="receipt">
          <h2 id="receipt" className="text-lg font-extrabold">{ended ? 'رسید پولی که واریز کرده‌اید' : partly ? 'فرستادن رسید واریز بعدی' : 'فرستادن رسید'}</h2>
          {/* a new form for each receipt sent, so the next one starts empty */}
          <Form key={order.receipts.length} method="post" encType="multipart/form-data" className="mt-4 space-y-5" replace preventScrollReset>
            <FormError message={answer?.error} answer={answer} />
            {cardless ? <input type="hidden" name="transferKind" value="sheba" /> : sheba ? (
              <fieldset className="space-y-2">
                <legend className="text-base font-bold">روش واریز</legend>
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-control border border-border bg-card p-3 has-[:checked]:border-brand">
                    <input type="radio" name="transferKind" value="card" defaultChecked className="size-5" />
                    <span className="font-bold">کارت‌به‌کارت</span>
                  </label>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-control border border-border bg-card p-3 has-[:checked]:border-brand">
                    <input type="radio" name="transferKind" value="sheba" className="size-5" />
                    <span className="font-bold">پایا یا ساتنا</span>
                  </label>
                </div>
              </fieldset>
            ) : null}
            <Field label="شمارهٔ پیگیری یا ارجاع" name="reference" autoComplete="off" dir="ltr" maxLength={40} error={why('reference')} hint="همان شماره‌ای که بانک پس از واریز نشان داد" />
            {cardless ? null : (
              <Field label="چهار رقم آخر کارت شما" name="cardLast4" inputMode="numeric" autoComplete="off" dir="ltr" maxLength={8} required={!sheba} error={why('cardLast4')} hint={sheba ? 'فقط برای کارت‌به‌کارت؛ برای پایا و ساتنا خالی بماند' : undefined} />
            )}
            <Field label="مبلغ این واریز (تومان)" name="amount" inputMode="numeric" autoComplete="off" dir="ltr" maxLength={20} defaultValue={shownAmount(order.remainingToman ?? order.payableToman)} error={why('amount')} />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <label htmlFor="field-day" className="block text-base font-bold">روز واریز</label>
                <select id="field-day" name="day" defaultValue="0" aria-invalid={bad('paidAt') || undefined} aria-describedby={bad('paidAt') ? 'field-time-error' : undefined} className={`block min-h-12 w-full rounded-control border bg-card px-3 text-base ${bad('paidAt') ? 'border-destructive' : 'border-muted-foreground'}`}>
                  {days.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </div>
              <Field label="ساعت" name="time" inputMode="numeric" autoComplete="off" dir="ltr" maxLength={5} error={why('time') ?? why('paidAt')} hint="مانند ۱۴:۳۰" />
            </div>
            <ReceiptImageField error={why('image')} />
            <SubmitButton intent="receipt" busy={busy}>فرستادن رسید</SubmitButton>
          </Form>
        </section>
      ) : null}

      <section className="mt-10" aria-labelledby="items">
        <h2 id="items" className="text-lg font-extrabold">کالاها</h2>
        <ul className="mt-3 divide-y divide-border border-y border-border">
          {order.lines.map(line => (
            <li key={line.slug} className="flex justify-between gap-4 py-3">
              <span className="leading-7">
                {line.name} <span className="text-muted-foreground">× {faNumber(line.quantity)}</span>
                {reviewable && line.slug ? (
                  <Link to={`${productPath(line.slug)}#review`} data-review-item={line.slug} className="mt-1 block text-sm font-bold text-brand hover:underline">نظرتان دربارهٔ این قطعه</Link>
                ) : null}
              </span>
              {/* before the sale and the code: each is its own row below (the ERP line carries them as its discount) */}
              <span className="shrink-0 font-bold">{formatPrice(order.discount || saleAmount ? grossOf(line) : line.lineAmount)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-3 space-y-2">
          <div className="flex justify-between"><dt>جمع کالاها</dt><dd>{formatPrice(saleAmount ? (BigInt(order.itemsAmount) + BigInt(saleAmount)).toString() : order.itemsAmount)}</dd></div>
          {saleAmount ? (
            <div className="flex justify-between text-brand" data-sale-amount><dt>تخفیف حراج</dt><dd>− {formatPrice(saleAmount)}</dd></div>
          ) : null}
          {order.discount ? (
            <div className="flex justify-between text-brand"><dt>تخفیف <span dir="ltr">{order.discount.code}</span></dt><dd>− {formatPrice(order.discount.amount)}</dd></div>
          ) : null}
          <div className="flex justify-between"><dt>ارسال: {order.shipping.title}</dt><dd>{shippingAmount ? (shippingAmount === '0' ? 'رایگان' : formatPrice(shippingAmount)) : 'هنگام تحویل'}</dd></div>
          <div className="flex justify-between text-lg font-extrabold"><dt>مبلغ قابل پرداخت</dt><dd>{formatPrice(order.payableAmount)}</dd></div>
        </dl>
      </section>

      {order.receipts.length ? (
        <section className="mt-10" aria-labelledby="receipts">
          <h2 id="receipts" className="text-lg font-extrabold">رسیدهای فرستاده</h2>
          <ul className="mt-3 space-y-3">
            {order.receipts.map(r => (
              <li key={`${r.reference}-${r.createdAt}`} className="rounded-control border border-border bg-card p-4 text-sm leading-7">
                <p className="font-bold">{r.statusTitle}</p>
                <p>{formatPrice(r.amount)}، {r.cardLast4 ? `کارت ...${faDigits(r.cardLast4)}` : r.transferKindTitle}، {faDateTime(r.paidAt)}</p>
                {r.rejectReason ? <p className="text-destructive">{r.rejectReason}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-10 space-y-2 text-sm leading-7" aria-labelledby="ship-to">
        <h2 id="ship-to" className="text-lg font-extrabold">گیرنده</h2>
        <p>{order.recipient.name}، <bdi dir="ltr">{faDigits(order.recipient.phone)}</bdi></p>
        <p>{order.recipient.province}، {order.recipient.city}، {order.recipient.address}</p>
        <p>کد پستی <bdi dir="ltr">{faDigits(order.recipient.postalCode)}</bdi></p>
        {/* v12 phase 8c: the buyer, when someone else receives it, and a gift with its card's message */}
        {order.orderedBy && (order.orderedBy.name !== order.recipient.name || order.orderedBy.phone !== order.recipient.phone) ? (
          <p data-ordered-by>{`خریدار: ${order.orderedBy.name}، `}<bdi dir="ltr">{faDigits(order.orderedBy.phone)}</bdi></p>
        ) : null}
        {order.gift ? <p data-gift className="font-bold">{order.gift.message ? `هدیه است؛ پیام کارت: ${order.gift.message}` : 'هدیه است'}</p> : null}
      </section>

      {(source === 'key' && signedIn && answer?.done !== 'claim') || answer?.claimError ? (
        <Form method="post" className="mt-10 space-y-3" replace preventScrollReset>
          {/* site design piece 8a: the claim's refusal beside its own button, not in the receipt's form (and seen even
              when the page no longer offers the button) */}
          <FormError message={answer?.claimError} answer={answer} />
          {reviewHint ? <p className="leading-7 text-muted-foreground" data-review-hint>{REVIEW_HINT}</p> : null}
          {source === 'key' && signedIn && answer?.done !== 'claim' ? <SubmitButton intent="claim" busy={busy} secondary>افزودن این سفارش به حساب من</SubmitButton> : null}
        </Form>
      ) : reviewHint && !signedIn ? (
        <p className="mt-10 leading-7 text-muted-foreground" data-review-hint>
          {REVIEW_HINT}
          {' '}<Link to={`/account/sign-in?next=${encodeURIComponent(`/orders/${order.number}`)}`} className="font-medium text-brand hover:underline">ورود به حساب</Link>
        </p>
      ) : null}

      {source === 'key' && key ? (
        <details className="mt-10 rounded-control border border-border bg-card p-4 text-sm leading-7">
          <summary className="min-h-11 cursor-pointer py-2 font-bold">پیگیری از گوشی دیگر</summary>
          <p>این سفارش روی همین مرورگر نگه داشته شده است. برای دیدن آن از جای دیگر، شمارهٔ سفارش و این کد را نگه دارید و در «پیگیری سفارش» بنویسید:</p>
          <p dir="ltr" className="mt-2 select-all break-all text-start font-mono">{key}</p>
        </details>
      ) : null}
    </div>
  );
}
