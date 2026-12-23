import type { DocAmountFormat } from '../../../lib/invoices/invoiceListDocuments';
import type { PurchaseCorrectionPreview } from '../../../lib/documents/purchaseCorrection';
import type { RialDisplay } from '../../../lib/rialDisplay';
import { formatPersianNumber } from '../../../utils';

interface PriceCorrectionPreviewProps {
  preview: PurchaseCorrectionPreview;
  title?: string;
  partyName: string;
  /** paid beyond the corrected amount, in the document's currency */
  overpaid: number;
  amounts: DocAmountFormat;
  rial: RialDisplay;
}

const direction = (amount: number) => (amount < 0 ? 'کم می‌شود' : 'زیاد می‌شود');

/** What the correction, or a cost of the purchase, will do, in the words of the user; the server worked it out with the rules of the record itself */
export function PriceCorrectionPreview({ preview, title = 'این اصلاح چه چیزی را عوض می‌کند', partyName, overpaid, amounts, rial }: PriceCorrectionPreviewProps) {
  const inRials = (amount: number) => `${rial.number(Math.abs(amount))} ${rial.label}`;
  return (
    <section aria-label="اثر این اصلاح" className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 text-xs leading-6 text-slate-700">
      <h4 className="font-black text-indigo-900 mb-1">{title}</h4>
      <ul className="list-disc pr-5 space-y-0.5">
        {preview.amount !== 0
          ? <li>طلب {partyName ? `«${partyName}»` : 'تأمین‌کننده'} <strong>{amounts.number(Math.abs(preview.amount))} {amounts.label}</strong> {direction(preview.amount)}.</li>
          : preview.foundRial === 0 && <li>طلب تأمین‌کننده عوض نمی‌شود.</li>}
        {preview.foundRial !== 0 && <li>اضافهٔ این شمارش در «کسری و اضافات انبار» <strong>{inRials(preview.foundRial)}</strong> {direction(preview.foundRial)}.</li>}
        {overpaid > 0 && <li className="text-amber-900 font-bold">تا امروز {amounts.number(overpaid)} {amounts.label} بیشتر از قیمت درست پرداخته‌اید؛ این مبلغ طلب شما از تأمین‌کننده می‌شود.</li>}
        {preview.stockRial !== 0 && <li>ارزش کالای مانده در انبار <strong>{inRials(preview.stockRial)}</strong> {direction(preview.stockRial)}.</li>}
        {preview.items.filter(i => i.averageBefore !== i.averageAfter).map(i => (
          <li key={i.itemId}>میانگین بهای «{i.itemName}» از {rial.number(i.averageBefore)} به <strong>{rial.number(i.averageAfter)} {rial.label}</strong> می‌رسد ({formatPersianNumber(i.stockQuantity)} {i.unit} در انبار).</li>
        ))}
        {preview.used.map(part => (
          <li key={part.title}>سهم کالای رفته از انبار، در {part.title}: <strong>{inRials(part.amount)}</strong> {direction(part.amount)}.</li>
        ))}
        {preview.donatedRial !== 0 && <li>درآمد کالای اهدایی <strong>{inRials(preview.donatedRial)}</strong> {direction(preview.donatedRial)}.</li>}
      </ul>
    </section>
  );
}
