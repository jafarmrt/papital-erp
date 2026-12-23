import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { BuyerOrder } from '@erp/storefront/storefrontOrderContracts';
import { faDigits, formatPrice } from '../lib/format';
import type { SiteShop } from '../lib/shopInfo';
import { whatsappLink } from '../lib/whatsapp';

/**
 * v12: what a cancelled order's page says about its money. An order that ended by itself still takes, for the days set in
 * the ERP, the receipt of a transfer made for it (`canSendReceipt`); a receipt waiting is being looked at; and money that
 * goes back says so, then that it did (`refund`; an older ERP sends none, and nothing is said). The shop's own phone and
 * WhatsApp follow, or the «تماس» page while none is written.
 */
const contactLink = 'inline-flex min-h-11 items-center font-bold text-brand hover:underline';

function moneyText(order: BuyerOrder): ReactNode {
  if (order.refund) {
    return order.refund.returned
      ? <>پول این سفارش، <b>{formatPrice(order.refund.amount)}</b>، به شما برگشت داده شد. اگر آن را در حسابتان نمی‌بینید، با فروشگاه تماس بگیرید.</>
      : <>پول این سفارش، <b>{formatPrice(order.refund.amount)}</b>، به فروشگاه رسیده و به شما برمی‌گردد. شمارهٔ کارت یا شبایی را که پول به آن برگردد به فروشگاه بگویید.</>;
  }
  if (order.receipts.some(r => r.status === 'pending')) {
    return <>رسید شما به فروشگاه رسیده و بررسی می‌شود. اگر کالاها هنوز موجود باشند سفارش دوباره باز و فرستاده می‌شود، وگرنه پولتان برمی‌گردد.</>;
  }
  if (order.canSendReceipt) {
    return <>کالاهای این سفارش آزاد شده‌اند؛ دیگر برای آن پولی واریز نکنید. اگر پول را پیش‌تر واریز کرده‌اید، رسیدش را از همین صفحه بفرستید تا فروشگاه بررسی کند.</>;
  }
  return <>این سفارش لغو شده است. اگر برای آن پولی واریز کرده‌اید یا پرسشی دارید، با فروشگاه تماس بگیرید.</>;
}

export function EndedOrder({ order, contact, whatsapp }: { order: BuyerOrder; contact: SiteShop['contact'] | undefined; whatsapp: string }) {
  const phones = [contact?.phone, contact?.mobile].filter((p): p is string => Boolean(p));
  return (
    <section aria-label="پول این سفارش" data-ended-order className="mt-6 space-y-2 rounded-control border border-border bg-card px-4 py-3 leading-7">
      <p>{moneyText(order)}</p>
      <p className="flex flex-wrap items-center gap-x-5">
        {phones.map(p => <a key={p} href={`tel:${p}`} dir="ltr" className={contactLink}>{faDigits(p)}</a>)}
        {whatsapp ? <a href={whatsappLink(whatsapp, `سلام، دربارهٔ سفارش ${faDigits(order.number)} پرسشی دارم.`)} rel="noopener" className={contactLink}>واتس‌اپ فروشگاه</a> : null}
        {phones.length === 0 && !whatsapp ? <Link to="/contact" className={contactLink}>تماس با فروشگاه</Link> : null}
      </p>
    </section>
  );
}
