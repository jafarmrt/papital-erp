import type { SalesCorrectionPreview } from '../../../lib/documents/salesCorrection';
import type { DocAmountFormat } from '../../../lib/invoices/invoiceListDocuments';

interface SalesCorrectionPreviewCardProps {
  preview: SalesCorrectionPreview;
  partyName: string;
  amounts: DocAmountFormat;
}

/** v12 request 9: what the correction will do, in the words of the user; the server worked it out with the rules of the record itself */
export function SalesCorrectionPreviewCard({ preview, partyName, amounts }: SalesCorrectionPreviewCardProps) {
  const money = (amount: number) => `${amounts.number(Math.abs(amount))} ${amounts.label}`;
  /** a customer who is owed money is no debtor of a minus amount */
  const balance = (amount: number) => (amount < 0 ? `${money(amount)} بستانکار` : amount > 0 ? `${money(amount)} بدهکار` : 'بی‌حساب');
  const who = preview.runningAccount ?? (partyName ? `«${partyName}»` : 'مشتری');
  const { invoiceBefore, invoiceAfter, debtBefore, debtAfter } = preview;
  return (
    <section aria-label="اثر این اصلاح" className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 text-xs leading-6 text-slate-700">
      <h4 className="font-black text-indigo-900 mb-1">این اصلاح چه چیزی را عوض می‌کند</h4>
      <ul className="list-disc pr-5 space-y-0.5">
        <li>مبلغ فاکتور از {money(invoiceBefore)} به <strong>{money(invoiceAfter)}</strong> می‌رسد.</li>
        {debtBefore !== null && debtAfter !== null && (
          <li>حساب {who} الان {balance(debtBefore)} است و بعد از اصلاح <strong>{balance(debtAfter)}</strong> می‌شود.</li>
        )}
        {preview.vatChange !== 0 && <li>مالیات فاکتور <strong>{money(preview.vatChange)}</strong> {preview.vatChange < 0 ? 'کم' : 'زیاد'} می‌شود.</li>}
        {preview.runningAccount && <li>«تسویه از حساب جاری» این فاکتور با مبلغ تازه یکی می‌شود.</li>}
        {preview.onAccount > 0 && <li className="text-amber-900 font-bold">مشتری {money(preview.onAccount)} بیشتر از مبلغ تازه داده است؛ این پول علی‌الحساب او می‌ماند.</li>}
        {preview.keptOnInvoice > 0 && (
          <li className="text-amber-900 font-bold">{money(preview.keptOnInvoice)} اضافه از دریافت سالی است که بسته شده، پس روی همین فاکتور می‌ماند؛ بستانکاری مشتری در حسابش درست است.</li>
        )}
        <li>برای تفاوت، یک سند حسابداری پیش‌نویس ساخته می‌شود. موجودی انبار و بهای کالا عوض نمی‌شود.</li>
      </ul>
    </section>
  );
}
