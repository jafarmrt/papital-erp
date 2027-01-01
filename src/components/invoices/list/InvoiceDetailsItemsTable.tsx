import { Fragment } from 'react';
import { formatPersianNumber, formatPersianCode } from '../../../utils';
import { addLineNet, addLineQuantity, docAmountFormatOf, type InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import { correctedInvoice, type CorrectedInvoiceLine } from '../../../lib/invoices/correctedInvoice';
import { documentParts, valuedLines } from '../../../lib/documents/itemConversion';
import { useShownRial } from '../../../contexts/RialDisplayContext';
import { recordedLinePercent } from '../../../lib/transactions/discountPercent';
import { knownCount, type ReadState } from '../../../lib/readState';
import { ListStateRow } from '../../common/ListState';
import { CodeText } from '../../common/CodeText';
import { DiscountPercent } from '../../documents/DiscountPercent';
import { EnteredQuantity } from '../../common/UnitChoice';

const IssuedAmount = ({ text }: { text: string }) => <span className="block text-[10px] font-normal text-slate-500">در صدور: {text}</span>;

/** TD-080 (بخش ۳): جدول ریز اقلام سند در مودال جزئیات؛ v11 phase 6.3 (U3): amounts of a rial document in the display unit */
export function InvoiceDetailsItemsTable({ selectedDocDetails, read }: { selectedDocDetails: InvoiceListDocument; read: ReadState }) {
  // v12 request 9: a corrected invoice at its prices now, with the price it was issued with beneath
  const items: CorrectedInvoiceLine[] = correctedInvoice(selectedDocDetails).items ?? [];
  const amounts = docAmountFormatOf(selectedDocDetails.currency, useShownRial());
  const showsAmounts = !selectedDocDetails.amountsHidden;
  const columns = showsAmounts ? 8 : 5;
  return (
    <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
      <div className="bg-slate-100 px-4 py-2 font-bold text-slate-700 text-xs border-b border-slate-200 flex justify-between items-center">
        <span>ریز اقلام و ردیف‌های سند ({knownCount(read, items.length)} قلم)</span>
        <span className="text-[11px] font-mono text-slate-600">
          مجموع تعداد: {knownCount(read, valuedLines(items).reduce(addLineQuantity, 0))} واحد
        </span>
      </div>
      <div className="max-h-60 overflow-y-auto">
        <table className="w-full text-right text-xs">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-[11px] sticky top-0">
            <tr>
              <th className="p-2.5 w-12 text-center">ردیف</th>
              <th className="p-2.5 w-24">کد کالا</th>
              <th className="p-2.5">شرح کالا و مشخصات</th>
              <th className="p-2.5 text-center">تعداد</th>
              <th className="p-2.5 text-center">واحد</th>
              {showsAmounts && <th className="p-2.5 text-left">قیمت واحد ({amounts.label})</th>}
              {showsAmounts && <th className="p-2.5 text-left">تخفیف ({amounts.label})</th>}
              {showsAmounts && <th className="p-2.5 text-left">مبلغ کل ({amounts.label})</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.length === 0 && <ListStateRow colSpan={columns} read={read} failedTitle="ردیف‌های این سند از سرور خوانده نشد" empty="این سند ردیفی ندارد." />}
            {documentParts(items).map(({ title, lines }) => (
              <Fragment key={title ?? 'all'}>
                {title && lines.length > 0 && (
                  <tr className="bg-slate-100"><th colSpan={columns} scope="rowgroup" className="p-2 text-right text-[11px] font-bold text-slate-700">{title}</th></tr>
                )}
                {lines.map((it, idx) => {
                  const qty = Number(it.quantity || 0);
                  const price = Number(it.unit_price || 0);
                  const disc = Number(it.discount || 0);
                  // مبلغ ردیف با FinancialDecimal، همان جمع خالص سند (OBS-R1-53)
                  const total = addLineNet(0, it);

                  return (
                    <tr key={it.id || idx} className="hover:bg-slate-50">
                      <td className="p-2.5 text-center font-mono text-slate-500">{formatPersianNumber(idx + 1)}</td>
                      <td className="p-2.5 font-mono text-[11px] text-slate-700" dir="ltr"><CodeText value={it.code} fallback="-" /></td>
                      <td className="p-2.5 font-bold text-slate-800">{it.name || `کالای کد ${formatPersianCode(it.item_id)}`}</td>
                      <td className="p-2.5 text-center font-mono font-bold text-slate-800">{formatPersianNumber(qty)}<EnteredQuantity line={it} /></td>
                      <td className="p-2.5 text-center text-slate-600">{it.unit || 'عدد'}</td>
                      {showsAmounts && <td className="p-2.5 text-left font-mono font-medium">{amounts.number(price)}{it.issued && it.issued.unit_price !== price && <IssuedAmount text={amounts.number(it.issued.unit_price)} />}</td>}
                      {showsAmounts && <td className="p-2.5 text-left font-mono text-rose-600">{disc > 0 ? amounts.number(disc) : '-'}<DiscountPercent percent={recordedLinePercent(it, selectedDocDetails.currency)} />{it.issued && it.issued.discount !== disc && <IssuedAmount text={amounts.number(it.issued.discount)} />}</td>}
                      {showsAmounts && <td className="p-2.5 text-left font-mono font-black text-slate-900 bg-slate-50/50">{amounts.number(total)}</td>}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
